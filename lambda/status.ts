import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';

const dynamoDb = new DynamoDBClient({ region: process.env.AWS_REGION });
const tableName = process.env.TABLE_NAME || 'RaspberryHeartbeat';
const offlineThresholdSeconds = parseInt(
  process.env.OFFLINE_THRESHOLD_SECONDS || '180',
  10
);

interface StatusResponse {
  deviceId: string;
  status: 'online' | 'offline' | 'unknown';
  lastPingAt?: string;
  lastPingEpoch?: number;
  secondsSinceLastPing?: number;
  error?: string;
}

export const handler = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2<StatusResponse>> => {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  try {
    // Get deviceId from query string
    const deviceId = event.queryStringParameters?.deviceId;

    if (!deviceId || typeof deviceId !== 'string') {
      return {
        statusCode: 400,
        headers: corsHeaders,
        body: JSON.stringify({
          deviceId: 'unknown',
          status: 'unknown',
          error: 'deviceId query parameter is required',
        }),
      };
    }

    // Get item from DynamoDB
    const result = await dynamoDb.send(
      new GetItemCommand({
        TableName: tableName,
        Key: {
          deviceId: { S: deviceId },
        },
      })
    );

    if (!result.Item) {
      return {
        statusCode: 404,
        headers: corsHeaders,
        body: JSON.stringify({
          deviceId,
          status: 'unknown',
          error: 'No heartbeat data found for this device',
        }),
      };
    }

    const lastPingEpoch = parseInt(
      result.Item.lastPingEpoch?.N || '0',
      10
    );
    const lastPingAt = result.Item.lastPingAt?.S || '';
    const now = new Date().getTime();
    const secondsSinceLastPing = Math.floor(
      (now - lastPingEpoch) / 1000
    );

    const status =
      secondsSinceLastPing > offlineThresholdSeconds
        ? 'offline'
        : 'online';

    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({
        deviceId,
        status,
        lastPingAt,
        lastPingEpoch,
        secondsSinceLastPing,
      }),
    };
  } catch (error) {
    console.error('Error in status handler:', error);
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({
        deviceId: 'unknown',
        status: 'unknown',
        error: 'Internal server error',
      }),
    };
  }
};
