import {
  DynamoDBClient,
  PutItemCommand,
} from '@aws-sdk/client-dynamodb';
import { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';

const dynamoDb = new DynamoDBClient({ region: process.env.AWS_REGION });
const tableName = process.env.TABLE_NAME || 'RaspberryHeartbeat';
const apiKey = process.env.API_KEY || '';

interface PingRequest {
  deviceId: string;
}

interface PingResponse {
  ok: boolean;
  deviceId?: string;
  lastPingAt?: string;
  error?: string;
}

export const handler = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2<PingResponse>> => {
  try {
    // Validate API key
    const providedApiKey =
      event.headers['x-api-key'] || event.headers['X-API-Key'];

    if (!providedApiKey || providedApiKey !== apiKey) {
      return {
        statusCode: 401,
        body: JSON.stringify({
          ok: false,
          error: 'Invalid or missing x-api-key header',
        }),
      };
    }

    // Parse request body
    let body: PingRequest;
    try {
      body = event.body ? JSON.parse(event.body) : {};
    } catch {
      return {
        statusCode: 400,
        body: JSON.stringify({
          ok: false,
          error: 'Invalid JSON in request body',
        }),
      };
    }

    const { deviceId } = body;
    if (!deviceId || typeof deviceId !== 'string') {
      return {
        statusCode: 400,
        body: JSON.stringify({
          ok: false,
          error: 'deviceId is required in request body',
        }),
      };
    }

    // Get current timestamp
    const now = new Date();
    const lastPingAt = now.toISOString();
    const lastPingEpoch = now.getTime();

    // Extract source IP and User-Agent
    const ip =
      event.requestContext?.http?.sourceIp || 'unknown';
    const userAgent =
      event.headers['user-agent'] || 'unknown';

    // Update DynamoDB
    await dynamoDb.send(
      new PutItemCommand({
        TableName: tableName,
        Item: {
          deviceId: { S: deviceId },
          lastPingAt: { S: lastPingAt },
          lastPingEpoch: { N: String(lastPingEpoch) },
          ip: { S: ip },
          userAgent: { S: userAgent },
          status: { S: 'online' },
        },
      })
    );

    return {
      statusCode: 200,
      body: JSON.stringify({
        ok: true,
        deviceId,
        lastPingAt,
      }),
    };
  } catch (error) {
    console.error('Error in ping handler:', error);
    return {
      statusCode: 500,
      body: JSON.stringify({
        ok: false,
        error: 'Internal server error',
      }),
    };
  }
};
