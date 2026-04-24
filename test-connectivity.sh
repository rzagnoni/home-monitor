#!/bin/bash

# Raspberry Pi Connectivity Test
# Run this to diagnose connection issues

PING_ENDPOINT="ega9ykvl7c.execute-api.eu-west-1.amazonaws.com"
API_KEY="alcorsaronerononglidevirompereilcazzo#"
PING_URL="https://${PING_ENDPOINT}/ping"
DEVICE_ID="home-raspberry"

echo "🔍 Raspberry Pi Heartbeat Monitor - Connectivity Test"
echo "========================================================="
echo ""

# Test 1: Basic internet connectivity
echo "Test 1: Internet connectivity..."
if ping -c 1 -W 2 8.8.8.8 &> /dev/null; then
    echo "  ✓ Internet is available"
else
    echo "  ✗ No internet connectivity"
    echo "  → Check WiFi/Ethernet connection"
    exit 1
fi

echo ""

# Test 2: DNS resolution
echo "Test 2: DNS resolution..."
if getent hosts $PING_ENDPOINT &> /dev/null; then
    echo "  ✓ DNS resolved: $PING_ENDPOINT"
else
    echo "  ✗ Cannot resolve DNS: $PING_ENDPOINT"
    echo "  → Check DNS settings or AWS endpoint"
    exit 1
fi

echo ""

# Test 3: HTTPS connectivity
echo "Test 3: HTTPS connectivity..."
if timeout 5 bash -c "echo | openssl s_client -connect ${PING_ENDPOINT}:443 -servername ${PING_ENDPOINT}" &> /dev/null; then
    echo "  ✓ HTTPS connection successful"
else
    echo "  ⚠ HTTPS connection test inconclusive (may still work)"
fi

echo ""

# Test 4: API endpoint test
echo "Test 4: API endpoint test..."
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$PING_URL" \
    -H "x-api-key: $API_KEY" \
    -H "Content-Type: application/json" \
    -d "{\"deviceId\":\"$DEVICE_ID\"}" \
    --max-time 10)

HTTP_CODE=$(echo "$RESPONSE" | tail -n1)
BODY=$(echo "$RESPONSE" | head -n-1)

if [ "$HTTP_CODE" = "200" ]; then
    echo "  ✓ API endpoint responded successfully (HTTP 200)"
    echo "    Response: $(echo "$BODY" | jq -c '.')"
elif [ "$HTTP_CODE" = "401" ]; then
    echo "  ✗ API key is invalid (HTTP 401)"
    echo "  → Update API_KEY in the script"
    exit 1
elif [ "$HTTP_CODE" = "000" ]; then
    echo "  ✗ No response from endpoint (connection timeout or refused)"
    echo "  → Check endpoint URL: $PING_URL"
    exit 1
else
    echo "  ✗ Unexpected HTTP response: $HTTP_CODE"
    echo "    Body: $BODY"
    exit 1
fi

echo ""
echo "========================================================="
echo "✅ All tests passed! You can now run ./heartbeat.py"
echo ""
