#!/usr/bin/env python3
"""
Raspberry Pi Heartbeat Monitor
Sends periodic pings to AWS Lambda endpoint
"""

import requests
import time
import logging
import sys
from datetime import datetime

# Configuration
DEVICE_ID = "home-raspberry"
PING_URL = "https://ega9ykvl7c.execute-api.eu-west-1.amazonaws.com/ping"
API_KEY = "alcorsaronerononglidevirompereilcazzo#"
PING_INTERVAL = 60  # seconds

# Logging setup
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)


def send_ping():
    """Send a single ping to the heartbeat monitor."""
    try:
        response = requests.post(
            PING_URL,
            json={"deviceId": DEVICE_ID},
            headers={"x-api-key": API_KEY},
            timeout=10,
            verify=True  # Verify SSL certificates
        )

        if response.status_code == 200:
            data = response.json()
            logger.info(f"✓ Ping sent successfully at {data['lastPingAt']}")
            return True
        else:
            logger.error(f"✗ Ping failed with status {response.status_code}: {response.text}")
            return False

    except requests.exceptions.ConnectionError as e:
        logger.error(f"✗ Connection error: {e}")
        logger.error(f"  Check network connectivity and endpoint URL")
        return False
    except requests.exceptions.Timeout as e:
        logger.error(f"✗ Request timeout: {e}")
        return False
    except requests.exceptions.RequestException as e:
        logger.error(f"✗ Request error: {e}")
        return False
    except Exception as e:
        logger.error(f"✗ Unexpected error: {e}")
        return False


def main():
    """Main heartbeat loop."""
    logger.info(f"Starting heartbeat monitor")
    logger.info(f"  Device ID: {DEVICE_ID}")
    logger.info(f"  Endpoint: {PING_URL}")
    logger.info(f"  Interval: {PING_INTERVAL}s")
    logger.info("")

    fail_count = 0
    max_consecutive_failures = 5

    try:
        while True:
            success = send_ping()

            if success:
                fail_count = 0
            else:
                fail_count += 1
                if fail_count >= max_consecutive_failures:
                    logger.warning(
                        f"⚠️  {fail_count} consecutive failures. Check:"
                        f"\n  - Network connectivity (ping 8.8.8.8)"
                        f"\n  - API endpoint URL: {PING_URL}"
                        f"\n  - API key: {API_KEY[:20]}..."
                        f"\n  - AWS region (should be eu-west-1)"
                    )

            time.sleep(PING_INTERVAL)

    except KeyboardInterrupt:
        logger.info("\n✓ Heartbeat monitor stopped by user")
        sys.exit(0)
    except Exception as e:
        logger.error(f"✗ Fatal error: {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
