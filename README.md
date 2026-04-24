# Raspberry Pi Heartbeat Monitor

An AWS CDK infrastructure project for monitoring Raspberry Pi device heartbeat via HTTP pings. Automatically sends email notifications if the device goes offline.

## Architecture

```
Raspberry Pi --[HTTP POST /ping]--> API Gateway
                                        |
                                   Lambda (ping)
                                        |
                                   DynamoDB
                                    /  |  \
                   Lambda (status)    EventBridge (1 min)
                      |                    |
                    API ←-----------  Lambda (checkHeartbeat)
                   GET /status              |
                                           SNS
                                            |
                                        Email Alert
```

## Prerequisites

- AWS Account with appropriate IAM permissions
- AWS CLI configured with credentials
- Node.js 20.x or higher
- AWS CDK v2
- An email address for SNS notifications

## Installation

1. Clone and navigate to the project:
```bash
cd home-monitor
npm install
```

2. Create the API key secret in AWS Secrets Manager:
```bash
aws secretsmanager create-secret \
  --name raspberry-api-key \
  --secret-string '{"api_key":"your-secret-api-key-here"}'
```

Replace `your-secret-api-key-here` with a strong random key (e.g., generate with `openssl rand -hex 32`).

3. Bootstrap CDK (if first time):
```bash
cdk bootstrap
```

## Deployment

1. Deploy the stack:
```bash
npm run cdk:deploy
```

This will:
- Create DynamoDB table `RaspberryHeartbeat`
- Deploy 3 Lambda functions
- Create HTTP API Gateway with 2 endpoints
- Set up EventBridge rule (every 1 minute)
- Create SNS topic for alerts

2. After deployment, CDK outputs will show:
   - `PingEndpoint` - URL for POST /ping
   - `StatusEndpoint` - URL for GET /status
   - `SnsTopicArn` - Topic ARN for email subscriptions

3. Subscribe to email notifications:
```bash
aws sns subscribe \
  --topic-arn <SNS_TOPIC_ARN> \
  --protocol email \
  --notification-endpoint your-email@example.com
```

Then confirm the subscription via email.

## Configuration

Environment variables (via CDK context or environment):

| Variable | Default | Description |
|----------|---------|-------------|
| `DEVICE_ID` | `home-raspberry` | Device identifier |
| `OFFLINE_THRESHOLD_SECONDS` | `180` | Seconds without ping before offline |
| `ALERT_COOLDOWN_SECONDS` | `900` | Min seconds between repeated alerts |
| `API_KEY` | AWS Secrets Manager | API key for ping endpoint |

To override context variables:
```bash
cdk deploy -c deviceId=my-device -c offlineThresholdSeconds=300
```

## API Usage

### POST /ping - Send heartbeat

Requires `x-api-key` header.

**Request:**
```bash
curl -X POST https://<api-id>.execute-api.us-east-1.amazonaws.com/ping \
  -H "x-api-key: your-secret-api-key-here" \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"home-raspberry"}'
```

**Response:**
```json
{
  "ok": true,
  "deviceId": "home-raspberry",
  "lastPingAt": "2024-01-15T10:30:45.123Z"
}
```

**Status codes:**
- `200` - Success
- `400` - Invalid request (missing deviceId or invalid JSON)
- `401` - Invalid/missing API key
- `500` - Server error

### GET /status - Check device status

Accepts `deviceId` query parameter. CORS enabled.

**Request:**
```bash
curl "https://<api-id>.execute-api.us-east-1.amazonaws.com/status?deviceId=home-raspberry"
```

**Response:**
```json
{
  "deviceId": "home-raspberry",
  "status": "online",
  "lastPingAt": "2024-01-15T10:30:45.123Z",
  "lastPingEpoch": 1705319445123,
  "secondsSinceLastPing": 42
}
```

**Status values:**
- `online` - Device has pinged within threshold
- `offline` - Device has NOT pinged within threshold
- `unknown` - No heartbeat data found

**Status codes:**
- `200` - Success
- `400` - Missing deviceId parameter
- `404` - Device never pinged
- `500` - Server error

## Raspberry Pi Setup

### Example: Python script for continuous pings

```python
#!/usr/bin/env python3
import requests
import time
import os

DEVICE_ID = "home-raspberry"
PING_URL = "https://<api-id>.execute-api.us-east-1.amazonaws.com/ping"
API_KEY = "your-secret-api-key-here"
PING_INTERVAL = 60  # seconds

def send_ping():
    try:
        response = requests.post(
            PING_URL,
            json={"deviceId": DEVICE_ID},
            headers={"x-api-key": API_KEY},
            timeout=10
        )
        if response.status_code == 200:
            print(f"✓ Ping sent at {response.json()['lastPingAt']}")
        else:
            print(f"✗ Ping failed: {response.status_code}")
    except Exception as e:
        print(f"✗ Error: {e}")

if __name__ == "__main__":
    print(f"Starting heartbeat monitor (interval: {PING_INTERVAL}s)")
    while True:
        send_ping()
        time.sleep(PING_INTERVAL)
```

### Example: Bash script with systemd

Create `/usr/local/bin/heartbeat.sh`:
```bash
#!/bin/bash
DEVICE_ID="home-raspberry"
PING_URL="https://<api-id>.execute-api.us-east-1.amazonaws.com/ping"
API_KEY="your-secret-api-key-here"

while true; do
  curl -s -X POST "$PING_URL" \
    -H "x-api-key: $API_KEY" \
    -H "Content-Type: application/json" \
    -d "{\"deviceId\":\"$DEVICE_ID\"}" | jq .
  sleep 60
done
```

Create systemd service at `/etc/systemd/system/heartbeat.service`:
```ini
[Unit]
Description=Raspberry Pi Heartbeat Monitor
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=pi
ExecStart=/usr/local/bin/heartbeat.sh
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

Enable and start:
```bash
sudo chmod +x /usr/local/bin/heartbeat.sh
sudo systemctl daemon-reload
sudo systemctl enable heartbeat
sudo systemctl start heartbeat
sudo systemctl status heartbeat
```

## DynamoDB Schema

Table: `RaspberryHeartbeat`

| Attribute | Type | Description |
|-----------|------|-------------|
| `deviceId` | String (PK) | Device identifier |
| `lastPingAt` | String | ISO 8601 timestamp of last ping |
| `lastPingEpoch` | Number | Epoch milliseconds of last ping |
| `ip` | String | Source IP of last ping |
| `userAgent` | String | User-Agent header from ping |
| `status` | String | `"online"` or `"offline"` |
| `lastAlertEpoch` | Number | Epoch ms of last alert (for cooldown) |

## Cleanup

To delete all resources:
```bash
npm run cdk:destroy
```

Also delete the API key secret:
```bash
aws secretsmanager delete-secret \
  --secret-id raspberry-api-key \
  --force-delete-without-recovery
```

## Monitoring

View Lambda logs:
```bash
aws logs tail /aws/lambda/RaspberryHeartbeatStack-PingFunction --follow
aws logs tail /aws/lambda/RaspberryHeartbeatStack-StatusFunction --follow
aws logs tail /aws/lambda/RaspberryHeartbeatStack-CheckHeartbeatFunction --follow
```

View DynamoDB items:
```bash
aws dynamodb scan --table-name RaspberryHeartbeat
```

View SNS subscriptions:
```bash
aws sns list-subscriptions-by-topic --topic-arn <SNS_TOPIC_ARN>
```

## Troubleshooting

### "Invalid API key" error on /ping
- Verify the API key in AWS Secrets Manager matches the one used in requests
- Check header name is exactly `x-api-key` (case-insensitive)

### No notifications received
- Confirm SNS subscription is confirmed (check email)
- Verify SNS topic has the correct ARN
- Check Lambda logs for SNS publish errors

### Device shows offline immediately
- Check OFFLINE_THRESHOLD_SECONDS value (default 180s = 3 min)
- Verify network connectivity from device
- Check device has correct PING_URL and API_KEY

### DynamoDB capacity exceeded
- Stack uses PAY_PER_REQUEST billing, suitable for low-frequency pings
- For high frequency, consider changing to provisioned capacity

## Development

Compile TypeScript:
```bash
npm run build
```

Synthesize CloudFormation:
```bash
npm run cdk:synth
```

View differences:
```bash
npm run cdk:diff
```

## License

MIT
