import { SNSEvent } from 'aws-lambda';
import https from 'https';

const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';

interface TelegramResponse {
  ok: boolean;
  result?: object;
  description?: string;
}

async function sendTelegramMessage(message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`;

    const data = JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: message,
      parse_mode: 'HTML',
    });

    const options = {
      hostname: 'api.telegram.org',
      path: `/bot${TELEGRAM_TOKEN}/sendMessage`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
    };

    const req = https.request(options, (res) => {
      let body = '';

      res.on('data', (chunk) => {
        body += chunk;
      });

      res.on('end', () => {
        try {
          const response: TelegramResponse = JSON.parse(body);
          if (response.ok) {
            console.log('✓ Telegram message sent successfully');
            resolve();
          } else {
            console.error(`✗ Telegram error: ${response.description}`);
            reject(new Error(response.description || 'Unknown error'));
          }
        } catch (e) {
          console.error('Error parsing Telegram response:', e);
          reject(e);
        }
      });
    });

    req.on('error', (e) => {
      console.error('Request error:', e);
      reject(e);
    });

    req.write(data);
    req.end();
  });
}

export const handler = async (event: SNSEvent): Promise<void> => {
  try {
    console.log('Received SNS event:', JSON.stringify(event, null, 2));

    for (const record of event.Records) {
      const snsMessage = record.Sns.Message;
      const snsSubject = record.Sns.Subject || 'Raspberry Heartbeat Alert';

      const telegramMessage = `<b>${snsSubject}</b>\n\n${snsMessage}\n\n<i>${new Date().toLocaleString()}</i>`;

      console.log('Sending to Telegram:', telegramMessage);
      await sendTelegramMessage(telegramMessage);
    }
  } catch (error) {
    console.error('Error in Telegram notification handler:', error);
    throw error;
  }
};
