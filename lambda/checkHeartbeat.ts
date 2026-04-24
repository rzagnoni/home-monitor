import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { ScheduledEvent } from 'aws-lambda';

const dynamoDb = new DynamoDBClient({ region: process.env.AWS_REGION });
const sns = new SNSClient({ region: process.env.AWS_REGION });

const tableName = process.env.TABLE_NAME || 'RaspberryHeartbeat';
const deviceId = process.env.DEVICE_ID || 'home-raspberry';
const offlineThresholdSeconds = parseInt(
  process.env.OFFLINE_THRESHOLD_SECONDS || '180',
  10
);
const alertCooldownSeconds = parseInt(
  process.env.ALERT_COOLDOWN_SECONDS || '900',
  10
);
const snsTopicArn = process.env.SNS_TOPIC_ARN || '';

export const handler = async (event: ScheduledEvent): Promise<void> => {
  console.log(`[START] CheckHeartbeat handler invoked at ${new Date().toISOString()}`);

  try {
    console.log(`Checking heartbeat for device: ${deviceId}`);

    // Get current device status from DynamoDB
    const result = await dynamoDb.send(
      new GetItemCommand({
        TableName: tableName,
        Key: {
          deviceId: { S: deviceId },
        },
      })
    );

    const now = new Date().getTime();
    const item = result.Item;

    if (!item || !item.lastPingEpoch) {
      console.log(`No heartbeat data found for device ${deviceId}`);
      await publishNotification(
        `⚠️ Raspberry Heartbeat Monitor: Device "${deviceId}" has never sent a ping. Please configure and start the device.`
      );
      return;
    }

    const lastPingEpoch = parseInt(item.lastPingEpoch.N || '0', 10);
    const timeSinceLastPing = (now - lastPingEpoch) / 1000;
    const lastAlertEpoch = item.lastAlertEpoch
      ? parseInt(item.lastAlertEpoch.N, 10)
      : null;
    const currentStatus = item.status?.S || 'online';

    console.log(
      `Last ping: ${timeSinceLastPing}s ago, status: ${currentStatus}, hasAlertEpoch: ${!!lastAlertEpoch}`
    );

    // Check if device is offline
    if (timeSinceLastPing > offlineThresholdSeconds) {
      console.log(
        `Device ${deviceId} is offline (${timeSinceLastPing}s since last ping)`
      );

      // Check cooldown to avoid spam
      if (
        lastAlertEpoch &&
        now - lastAlertEpoch < alertCooldownSeconds * 1000
      ) {
        const timeSinceLastAlert = Math.floor((now - lastAlertEpoch) / 1000);
        const remainingCooldown = Math.ceil(
          (alertCooldownSeconds * 1000 - (now - lastAlertEpoch)) / 1000
        );
        console.log(
          `Alert cooldown active. Last alert ${timeSinceLastAlert}s ago. Next alert in ${remainingCooldown}s.`
        );
        return;
      }

      // Send alert and update lastAlertEpoch
      const message =
        `⚠️ Raspberry Heartbeat Monitor\n\n` +
        `Device: ${deviceId}\n` +
        `Status: OFFLINE\n` +
        `Last ping: ${Math.floor(timeSinceLastPing)} seconds ago\n` +
        `Threshold: ${offlineThresholdSeconds} seconds\n` +
        `Time: ${new Date().toISOString()}`;

      await publishNotification(message);

      // Update lastAlertEpoch in DynamoDB
      try {
        console.log(`Updating DynamoDB with lastAlertEpoch=${now}`);
        await dynamoDb.send(
          new UpdateItemCommand({
            TableName: tableName,
            Key: {
              deviceId: { S: deviceId },
            },
            UpdateExpression: 'SET lastAlertEpoch = :alertEpoch, #status = :status',
            ExpressionAttributeNames: {
              '#status': 'status',
            },
            ExpressionAttributeValues: {
              ':alertEpoch': { N: String(now) },
              ':status': { S: 'offline' },
            },
          })
        );
        console.log('DynamoDB update successful');
      } catch (error) {
        console.error('Failed to update DynamoDB:', error);
        throw error;
      }
    } else if (currentStatus === 'offline' && timeSinceLastPing <= offlineThresholdSeconds) {
      // Device was offline (status=offline in DB) and is now back online
      console.log(`✅ Device ${deviceId} is BACK ONLINE! Sending notification...`);

      const message =
        `✅ Raspberry Heartbeat Monitor\n\n` +
        `Device: ${deviceId}\n` +
        `Status: BACK ONLINE\n` +
        `Time: ${new Date().toISOString()}`;

      await publishNotification(message);
      console.log('Back online notification sent');

      // Update status to online and reset lastAlertEpoch
      try {
        await dynamoDb.send(
          new UpdateItemCommand({
            TableName: tableName,
            Key: {
              deviceId: { S: deviceId },
            },
            UpdateExpression: 'SET #status = :status REMOVE lastAlertEpoch',
            ExpressionAttributeNames: {
              '#status': 'status',
            },
            ExpressionAttributeValues: {
              ':status': { S: 'online' },
            },
          })
        );
        console.log('Status updated to online');
      } catch (error) {
        console.error('Failed to update status:', error);
      }
    } else {
      console.log(`Device ${deviceId} is online and healthy`);
    }
  } catch (error) {
    console.error('Error in checkHeartbeat handler:', error);
    throw error;
  }
};

async function publishNotification(message: string): Promise<void> {
  try {
    await sns.send(
      new PublishCommand({
        TopicArn: snsTopicArn,
        Subject: 'Raspberry Heartbeat Alert',
        Message: message,
      })
    );
    console.log('Notification published to SNS');
  } catch (error) {
    console.error('Failed to publish SNS notification:', error);
    throw error;
  }
}
