import { connect, type ClientHttp2Session } from 'node:http2';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { PushChannel, PushRegistration } from '@homeservicemarketplace/contracts';
import { sendNotification } from 'web-push';
import { AppConfigService } from '../../../config/app-config.service';
import type { PushPayload } from './registration';

const TIMEOUT = 8_000;
const OAUTH_URL = 'https://oauth2.googleapis.com/token';
type Result = 'sent' | 'expired' | 'unavailable';

@Injectable()
export class PushTransport implements OnModuleDestroy {
  // Do not share token options, secrets or claims with the IAM JWT module.
  private readonly jwt = new JwtService();
  private firebase?: { value: Promise<string>; expiresAt: number };
  private apple?: { value: string; expiresAt: number };
  private session?: ClientHttp2Session;

  constructor(private readonly config: AppConfigService) {}

  available(channel: PushChannel) {
    const c = this.config;
    switch (channel) {
      case 'web':
        return Boolean(
          c.get('PUSH_VAPID_SUBJECT') &&
          c.get('PUSH_VAPID_PUBLIC_KEY') &&
          c.get('PUSH_VAPID_PRIVATE_KEY'),
        );
      case 'apns':
        return Boolean(
          c.get('PUSH_APNS_TEAM_ID') && c.get('PUSH_APNS_KEY_ID') && c.get('PUSH_APNS_PRIVATE_KEY'),
        );
      case 'fcm':
        return Boolean(
          c.get('PUSH_FCM_PROJECT_ID') &&
          c.get('PUSH_FCM_CLIENT_EMAIL') &&
          c.get('PUSH_FCM_PRIVATE_KEY'),
        );
    }
  }

  send(device: PushRegistration, payload: PushPayload): Promise<Result> {
    switch (device.channel) {
      case 'web':
        return this.web(device, payload);
      case 'apns':
        return this.apns(device, payload);
      case 'fcm':
        return this.fcm(device, payload);
    }
  }

  private async web(device: PushRegistration, payload: PushPayload): Promise<Result> {
    if (!device.auth || !device.p256dh) return 'expired';
    try {
      await sendNotification(
        {
          endpoint: device.address,
          keys: { auth: device.auth, p256dh: device.p256dh },
        },
        JSON.stringify(payload),
        {
          TTL: 300,
          timeout: TIMEOUT,
          vapidDetails: {
            subject: this.config.get('PUSH_VAPID_SUBJECT'),
            publicKey: this.config.get('PUSH_VAPID_PUBLIC_KEY'),
            privateKey: this.config.get('PUSH_VAPID_PRIVATE_KEY'),
          },
        },
      );
      return 'sent';
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      return status === 410 || status === 404 ? 'expired' : 'unavailable';
    }
  }

  private appleToken() {
    if (!this.apple || this.apple.expiresAt <= Date.now()) {
      const value = this.jwt.sign(
        { iss: this.config.get('PUSH_APNS_TEAM_ID') },
        {
          algorithm: 'ES256',
          keyid: this.config.get('PUSH_APNS_KEY_ID'),
          privateKey: this.config.get('PUSH_APNS_PRIVATE_KEY').replace(/\\n/gu, '\n'),
        },
      );
      this.apple = { value, expiresAt: Date.now() + 45 * 60_000 };
    }
    return this.apple.value;
  }

  private async apns(device: PushRegistration, payload: PushPayload): Promise<Result> {
    const authorization = 'bearer ' + this.appleToken();
    if (!this.session || this.session.closed || this.session.destroyed) {
      const session = connect(
        this.config.get('PUSH_APNS_SANDBOX') === 'true'
          ? 'https://api.sandbox.push.apple.com'
          : 'https://api.push.apple.com',
      );
      session.on('error', () => session.destroy());
      session.on('goaway', () => session.close());
      session.setTimeout(60_000, () => session.close());
      this.session = session;
    }
    const stream = this.session.request({
      ':method': 'POST',
      ':path': '/3/device/' + device.address,
      // The recipient path may be professional even on the shared client.
      // Only legacy provider-only enrollments target the old bundle.
      'apns-topic': device.surface === 'provider' ? 'com.bamrak.professional' : 'com.bamrak.client',
      'apns-push-type': 'alert',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 300),
      authorization,
    });
    return new Promise((resolve) => {
      const timer = setTimeout(() => stream.destroy(), TIMEOUT);
      stream.on('error', () => resolve('unavailable'));
      stream.on('close', () => {
        clearTimeout(timer);
        resolve('unavailable');
      });
      stream.on('response', (headers) => {
        const status = headers[':status'];
        resolve(status === 200 ? 'sent' : status === 410 ? 'expired' : 'unavailable');
      });
      stream.resume();
      stream.end(
        JSON.stringify({
          aps: { alert: { title: payload.title, body: payload.body }, sound: 'default' },
          path: payload.path,
        }),
      );
    });
  }

  private async exchangeFirebaseToken() {
    const assertion = this.jwt.sign(
      {
        iss: this.config.get('PUSH_FCM_CLIENT_EMAIL'),
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: OAUTH_URL,
      },
      {
        algorithm: 'RS256',
        expiresIn: 3600,
        privateKey: this.config.get('PUSH_FCM_PRIVATE_KEY').replace(/\\n/gu, '\n'),
      },
    );
    const response = await fetch(OAUTH_URL, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT),
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    const data = (await response.json()) as { access_token?: string };
    if (!response.ok || typeof data.access_token !== 'string')
      throw new Error('Push credentials unavailable');
    return data.access_token;
  }

  private async fcm(device: PushRegistration, payload: PushPayload): Promise<Result> {
    if (!this.firebase || this.firebase.expiresAt <= Date.now()) {
      const value = this.exchangeFirebaseToken().catch((error: unknown) => {
        this.firebase = undefined;
        throw error;
      });
      this.firebase = { value, expiresAt: Date.now() + 50 * 60_000 };
    }
    const token = await this.firebase.value;
    const project = this.config.get('PUSH_FCM_PROJECT_ID');
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${project}/messages:send`,
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT),
        headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify({
          message: {
            token: device.address,
            notification: { title: payload.title, body: payload.body },
            data: { path: payload.path },
            android: { ttl: '300s' },
          },
        }),
      },
    );
    const data = (await response.json()) as { error?: { details?: { errorCode?: string }[] } };
    if (response.ok) return 'sent';
    if (response.status === 401) this.firebase = undefined;
    return data.error?.details?.some((d) => d.errorCode === 'UNREGISTERED')
      ? 'expired'
      : 'unavailable';
  }

  onModuleDestroy() {
    this.session?.destroy();
  }
}
