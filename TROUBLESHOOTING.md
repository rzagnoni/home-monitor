# Troubleshooting Guide

## Error: "Name or service not known"

**Cause:** The Raspberry Pi cannot resolve the DNS name of the AWS API endpoint.

**Solutions:**

1. **Check internet connectivity:**
   ```bash
   ping 8.8.8.8
   ```
   If this fails, your Raspberry Pi doesn't have internet access. Fix your WiFi/Ethernet connection.

2. **Verify DNS resolution:**
   ```bash
   nslookup ega9ykvl7c.execute-api.eu-west-1.amazonaws.com
   ```
   Should return an IP address. If not, your DNS isn't working.

3. **Try using the IP address directly** (if DNS fails):
   First, get the IP:
   ```bash
   curl -s https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping \
     -H "x-api-key: test" 2>&1 | grep -o '[0-9]\+\.[0-9]\+\.[0-9]\+\.[0-9]\+'
   ```

4. **Check your DNS settings:**
   Edit `/etc/resolv.conf`:
   ```bash
   sudo nano /etc/resolv.conf
   ```
   Ensure it has at least one nameserver:
   ```
   nameserver 8.8.8.8
   nameserver 1.1.1.1
   ```

---

## Error: "Failed to establish a new connection"

**Cause:** Network connectivity issue (firewall, network unreachable, etc.)

**Solutions:**

1. **Test basic connectivity:**
   ```bash
   ping google.com
   ```

2. **Test HTTPS to AWS:**
   ```bash
   curl -v https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping
   ```
   This should connect and return a 401 error (missing API key).

3. **Check firewall rules:**
   Your network may block HTTPS. Try:
   ```bash
   nc -zv ega9ykvl7c.execute-api.eu-west-1.amazonaws.com 443
   ```

4. **Check IP route:**
   ```bash
   ip route show
   traceroute ega9ykvl7c.execute-api.eu-west-1.amazonaws.com
   ```

---

## Error: "Invalid or missing x-api-key header" (HTTP 401)

**Cause:** The API key in your script is wrong or missing.

**Solution:**

1. **Verify the API key matches:**
   From your development machine:
   ```bash
   aws secretsmanager get-secret-value --secret-id raspberry-api-key --query 'SecretString' --output text | jq '.api_key'
   ```

2. **Update your script** with the correct API key:
   ```python
   API_KEY = "alcorsaronerononglidevirompereilcazzo#"  # Use the actual key
   ```

3. **Test with curl:**
   ```bash
   curl -X POST https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping \
     -H "x-api-key: YOUR_API_KEY_HERE" \
     -H "Content-Type: application/json" \
     -d '{"deviceId":"home-raspberry"}'
   ```

---

## Error: "HTTPSConnectionPool... Max retries exceeded"

**Cause:** Multiple failed connection attempts (usually DNS or network issue).

**Solutions:**

1. **Run the connectivity test:**
   ```bash
   chmod +x test-connectivity.sh
   ./test-connectivity.sh
   ```
   This will diagnose the specific issue.

2. **Increase timeout if network is slow:**
   In `heartbeat.py`, change:
   ```python
   timeout=10  # Increase to 30 for slow networks
   ```

3. **Add retry logic:**
   The provided `heartbeat.py` already includes error handling and logging.

---

## Endpoint is in wrong region

**Common mistake:** Using `us-east-1` instead of `eu-west-1`.

**Current endpoints:**
```
Ping:   https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping
Status: https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/status
```

If you deployed to a different region, update:
1. Check your deployed region:
   ```bash
   aws cloudformation list-stacks --query "StackSummaries[?StackName=='RaspberryHeartbeatStack'].StackRegion"
   ```

2. Get the correct endpoints:
   ```bash
   aws cloudformation describe-stacks --stack-name RaspberryHeartbeatStack --query 'Stacks[0].Outputs' | jq .
   ```

3. Update your script with the correct URL.

---

## Device shows offline immediately after first ping

**Cause:** `OFFLINE_THRESHOLD_SECONDS` is too small.

**Solutions:**

1. **Check current threshold:**
   ```bash
   aws lambda get-function-configuration \
     --function-name RaspberryHeartbeatStack-CheckHeartbeatFunction \
     --query 'Environment.Variables.OFFLINE_THRESHOLD_SECONDS'
   ```

2. **Increase threshold** if pings are infrequent:
   ```bash
   cdk deploy -c offlineThresholdSeconds=300
   ```

3. **For testing:** Set it to 10 seconds:
   ```bash
   cdk deploy -c offlineThresholdSeconds=10
   ```

---

## Not receiving email notifications

**Cause:** SNS subscription not confirmed or topic doesn't have subscribers.

**Solutions:**

1. **Check subscriptions:**
   ```bash
   aws sns list-subscriptions-by-topic \
     --topic-arn arn:aws:sns:eu-west-1:583230233382:raspberry-heartbeat-alerts
   ```

2. **Subscribe an email:**
   ```bash
   aws sns subscribe \
     --topic-arn arn:aws:sns:eu-west-1:583230233382:raspberry-heartbeat-alerts \
     --protocol email \
     --notification-endpoint your-email@example.com
   ```
   **Important:** You must confirm the subscription by clicking the link in the confirmation email.

3. **Check if device is actually offline:**
   - Ping manually and wait 3+ minutes
   - Check logs:
     ```bash
     aws logs tail /aws/lambda/RaspberryHeartbeatStack-CheckHeartbeatFunction --follow
     ```

4. **Test SNS directly:**
   ```bash
   aws sns publish \
     --topic-arn arn:aws:sns:eu-west-1:583230233382:raspberry-heartbeat-alerts \
     --message "Test message" \
     --subject "Test"
   ```

---

## Debug logging

**View Lambda logs:**
```bash
# Ping function
aws logs tail /aws/lambda/RaspberryHeartbeatStack-PingFunction --follow

# Status function
aws logs tail /aws/lambda/RaspberryHeartbeatStack-StatusFunction --follow

# Heartbeat checker
aws logs tail /aws/lambda/RaspberryHeartbeatStack-CheckHeartbeatFunction --follow
```

**View DynamoDB data:**
```bash
aws dynamodb scan --table-name RaspberryHeartbeat --output table
```

**View API Gateway metrics:**
```bash
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApiGateway \
  --metric-name Count \
  --dimensions Name=ApiId,Value=ega9ykvl7c \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Sum
```

---

## Performance tuning

**If pings fail during high traffic:**

1. **Increase Lambda timeout:**
   In `lib/heartbeat-stack.ts`:
   ```typescript
   timeout: cdk.Duration.seconds(30),  // Increase from 10
   ```

2. **Switch DynamoDB to provisioned capacity:**
   For high frequency pings (< 1 second):
   ```typescript
   billingMode: dynamodb.BillingMode.PROVISIONED,
   readCapacity: 10,
   writeCapacity: 10,
   ```

3. **Monitor CloudWatch metrics:**
   - Lambda Duration
   - Lambda Errors
   - DynamoDB ConsumedWriteCapacityUnits

---

## Need help?

1. Check `/Users/rzagnoni/dev/home-monitor/test-connectivity.sh` output
2. Review Lambda logs (see above)
3. Run the heartbeat.py in debug mode:
   ```bash
   python3 -u heartbeat.py 2>&1 | tee heartbeat.log
   ```
