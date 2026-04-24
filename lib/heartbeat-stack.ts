import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigateway from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigatewayIntegrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sns_subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { CorsHttpMethod } from 'aws-cdk-lib/aws-apigatewayv2';
import { Construct } from 'constructs';
import * as path from 'path';

export class HeartbeatStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const apiKey = cdk.SecretValue.secretsManager('raspberry-api-key', {
      jsonField: 'api_key',
    }).toString();

    const deviceId =
      this.node.tryGetContext('deviceId') || 'home-raspberry';
    const offlineThresholdSeconds =
      this.node.tryGetContext('offlineThresholdSeconds') || 180;
    const alertCooldownSeconds =
      this.node.tryGetContext('alertCooldownSeconds') || 900;

    // DynamoDB Table
    const table = new dynamodb.Table(this, 'RaspberryHeartbeatTable', {
      tableName: 'RaspberryHeartbeat',
      partitionKey: { name: 'deviceId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // SNS Topic for notifications
    const snsTopic = new sns.Topic(this, 'HeartbeatAlertTopic', {
      displayName: 'Raspberry Heartbeat Alerts',
      topicName: 'raspberry-heartbeat-alerts',
    });

    // Lambda: POST /ping
    const pingFunction = new lambda.NodejsFunction(this, 'PingFunction', {
      entry: path.join(__dirname, '../lambda/ping.ts'),
      handler: 'handler',
      runtime: Runtime.NODEJS_20_X,
      timeout: cdk.Duration.seconds(10),
      environment: {
        TABLE_NAME: table.tableName,
        API_KEY: apiKey,
      },
    });

    table.grantWriteData(pingFunction);

    // Lambda: GET /status
    const statusFunction = new lambda.NodejsFunction(
      this,
      'StatusFunction',
      {
        entry: path.join(__dirname, '../lambda/status.ts'),
        handler: 'handler',
        runtime: Runtime.NODEJS_20_X,
        timeout: cdk.Duration.seconds(10),
        environment: {
          TABLE_NAME: table.tableName,
          OFFLINE_THRESHOLD_SECONDS: String(offlineThresholdSeconds),
        },
      }
    );

    table.grantReadData(statusFunction);

    // Lambda: checkHeartbeat (scheduled)
    const checkHeartbeatFunction = new lambda.NodejsFunction(
      this,
      'CheckHeartbeatFunction',
      {
        entry: path.join(__dirname, '../lambda/checkHeartbeat.ts'),
        handler: 'handler',
        runtime: Runtime.NODEJS_20_X,
        timeout: cdk.Duration.seconds(30),
        environment: {
          TABLE_NAME: table.tableName,
          DEVICE_ID: deviceId,
          OFFLINE_THRESHOLD_SECONDS: String(offlineThresholdSeconds),
          ALERT_COOLDOWN_SECONDS: String(alertCooldownSeconds),
          SNS_TOPIC_ARN: snsTopic.topicArn,
        },
      }
    );

    table.grantReadWriteData(checkHeartbeatFunction);
    snsTopic.grantPublish(checkHeartbeatFunction);

    // Lambda: Telegram notification
    const telegramToken =
      this.node.tryGetContext('telegramToken') ||
      process.env.TELEGRAM_TOKEN ||
      '';
    const telegramChatId =
      this.node.tryGetContext('telegramChatId') ||
      process.env.TELEGRAM_CHAT_ID ||
      '';

    const telegramFunction = new lambda.NodejsFunction(
      this,
      'TelegramFunction',
      {
        entry: path.join(__dirname, '../lambda/telegramNotify.ts'),
        handler: 'handler',
        runtime: Runtime.NODEJS_20_X,
        timeout: cdk.Duration.seconds(10),
        environment: {
          TELEGRAM_TOKEN: telegramToken,
          TELEGRAM_CHAT_ID: telegramChatId,
        },
      }
    );

    snsTopic.addSubscription(
      new cdk.aws_sns_subscriptions.LambdaSubscription(telegramFunction)
    );

    // HTTP API Gateway
    const httpApi = new apigateway.HttpApi(this, 'HeartbeatApi', {
      corsPreflight: {
        allowHeaders: ['Content-Type', 'X-API-Key'],
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST],
        allowOrigins: ['*'],
      },
    });

    // Route: POST /ping
    httpApi.addRoutes({
      path: '/ping',
      methods: [apigateway.HttpMethod.POST],
      integration: new apigatewayIntegrations.HttpLambdaIntegration(
        'PingIntegration',
        pingFunction
      ),
    });

    // Route: GET /status
    httpApi.addRoutes({
      path: '/status',
      methods: [apigateway.HttpMethod.GET],
      integration: new apigatewayIntegrations.HttpLambdaIntegration(
        'StatusIntegration',
        statusFunction
      ),
    });

    // EventBridge Rule: every 1 minute
    const rule = new events.Rule(this, 'HeartbeatCheckRule', {
      schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
      description: 'Check raspberry heartbeat every minute',
    });

    rule.addTarget(
      new targets.LambdaFunction(checkHeartbeatFunction, {
        maxEventAge: cdk.Duration.minutes(2),
        retryAttempts: 1,
      })
    );

    // CDK Outputs
    new cdk.CfnOutput(this, 'PingEndpoint', {
      value: `${httpApi.url}ping`,
      description: 'POST endpoint for ping (requires x-api-key header)',
      exportName: 'RaspberryPingEndpoint',
    });

    new cdk.CfnOutput(this, 'StatusEndpoint', {
      value: `${httpApi.url}status`,
      description: 'GET endpoint for status (requires deviceId query param)',
      exportName: 'RaspberryStatusEndpoint',
    });

    new cdk.CfnOutput(this, 'SnsTopicArn', {
      value: snsTopic.topicArn,
      description: 'SNS Topic ARN for subscriptions',
      exportName: 'RaspberrySnsTopicArn',
    });

    new cdk.CfnOutput(this, 'TelegramNotificationStatus', {
      value: telegramToken && telegramChatId ? 'Configured' : 'Not configured',
      description: 'Telegram notifications status',
    });
  }
}
