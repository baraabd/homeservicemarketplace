import { setTimeout as wait } from 'node:timers/promises';
import type { InMemoryMailAdapter } from '../../src/infrastructure/mail/in-memory-mail.adapter';
import type { MailMessage } from '../../src/infrastructure/mail/mail.port';

const consumed = new WeakSet<MailMessage>();

/**
 * A successful challenge response only commits the mail intent. Give the
 * actual dispatcher time to deliver it, without resending or reading the DB.
 * A second login by the same actor must wait for a new message.
 */
export async function awaitDeliveredOtp(
  mailbox: InMemoryMailAdapter,
  email: string,
  firstMessage = 0,
): Promise<string> {
  const recipient = email.toLowerCase();
  const deadline = Date.now() + 10_000;
  do {
    const messages = mailbox.outbox;
    for (let index = messages.length - 1; index >= firstMessage; index--) {
      const message = messages[index]!;
      if (message.to.toLowerCase() !== recipient) continue;
      if (consumed.has(message)) break;
      // Only accept the branded OTP line, never a six-digit number from another email.
      const code = /(?:code is|رمزك هو) (\d{6})(?!\d)/u.exec(message.text)?.[1];
      if (!code) continue;
      consumed.add(message);
      return code;
    }
    await wait(25);
  } while (Date.now() < deadline);
  throw new Error('No new OTP reached the synthetic mailbox before the delivery deadline.');
}

/** Loopback callers share the real IP budget. Only a throttled request can
 * safely be retried. Never repeat a rejection, an error or an accepted send. */
export async function withAuthBackoff<T extends { status: number; headers: Headers }>(
  request: () => Promise<T>,
): Promise<T> {
  let response = await request();
  for (let attempt = 1; response.status === 429 && attempt < 3; attempt++) {
    const seconds = Number(response.headers.get('retry-after')) || 60;
    if (seconds < 0 || seconds > 65) break;
    await wait(seconds * 1000);
    response = await request();
  }
  return response;
}
