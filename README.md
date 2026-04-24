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

1. Download the script from the project:
```bash
curl -o heartbeat.py https://raw.githubusercontent.com/your-repo/home-monitor/main/heartbeat.py
chmod +x heartbeat.py
```

2. **Update configuration in the script:**
```python
DEVICE_ID = "home-raspberry"
PING_URL = "https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping"
API_KEY = "your-secret-api-key-here"
PING_INTERVAL = 60  # seconds
```

3. **Test connectivity first:**
```bash
curl -o test-connectivity.sh https://raw.githubusercontent.com/your-repo/home-monitor/main/test-connectivity.sh
chmod +x test-connectivity.sh
./test-connectivity.sh
```

This script checks:
- Internet connectivity
- DNS resolution of AWS endpoint
- HTTPS connectivity
- API endpoint authentication

4. **Run the monitor:**
```bash
python3 heartbeat.py
```

Expected output:
```
Starting heartbeat monitor
  Device ID: home-raspberry
  Endpoint: https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping
  Interval: 60s

2026-04-24 10:30:45,123 - INFO - ✓ Ping sent successfully at 2026-04-24T10:30:45.123Z
2026-04-24 10:31:45,456 - INFO - ✓ Ping sent successfully at 2026-04-24T10:31:45.456Z
...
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

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md) for detailed diagnostics.

**Common issues:**

| Error | Cause | Solution |
|-------|-------|----------|
| `Name or service not known` | DNS resolution fails | Check internet, run `test-connectivity.sh` |
| `Max retries exceeded` | Network unreachable | Test with `ping 8.8.8.8` |
| `Invalid or missing x-api-key` | Wrong API key | Update from AWS Secrets Manager |
| `Failed to establish connection` | Firewall blocks HTTPS | Test with `curl` to endpoint |
| Device shows offline immediately | Threshold too small | Increase `OFFLINE_THRESHOLD_SECONDS` |
| No email notifications | SNS not subscribed | Confirm email subscription from inbox |

**Quick fix for Raspberry Pi:**

```bash
# 1. Test connectivity
chmod +x test-connectivity.sh
./test-connectivity.sh

# 2. If test fails, check specific issues:
ping 8.8.8.8                    # Internet connection
nslookup ega9ykvl7c.execute-api.eu-west-1.amazonaws.com  # DNS
curl https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping  # HTTPS

# 3. Run heartbeat with full output
python3 -u heartbeat.py
```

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
