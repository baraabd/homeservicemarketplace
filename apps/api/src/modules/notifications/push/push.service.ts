import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  notificationRoute,
  type PushChannel,
  type PushStatus,
} from '@homeservicemarketplace/contracts';
import type { PushDevice } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../../config/app-config.service';
import { MailEnvelopeCipher } from '../../../infrastructure/mail/mail-envelope.cipher';
import { PushDeviceRepository } from '../../../infrastructure/persistence/notifications/push-device.repository';
import { AppError } from '../../../shared/errors/app-error';
import type {
  AuthenticatedUser,
  AuthTransport,
} from '../../iam/authentication/types/authenticated-user';
import { parseRegistration, parseUpgrade, pushPayload } from './registration';
import { PushTransport } from './push-transport';

const binding = (row: Pick<PushDevice, 'id' | 'userId' | 'familyId'>) =>
  JSON.stringify(['push-v1', row.id, row.userId, row.familyId]);

function requireMobile(user: AuthenticatedUser, transport?: AuthTransport) {
  if (user.clientKind !== 'MOBILE' || transport !== 'header')
    throw new AppError('FORBIDDEN', 'A mobile session is required.', 403);
}

@Injectable()
export class PushService {
  private readonly log = new Logger(PushService.name);
  private readonly cipher?: MailEnvelopeCipher;
  private running = 0;
  private readonly pending: Array<() => Promise<void>> = [];

  constructor(
    private readonly config: AppConfigService,
    private readonly devices: PushDeviceRepository,
    private readonly transport: PushTransport,
  ) {
    const key = config.get('PUSH_ENCRYPTION_KEY');
    if (key) this.cipher = MailEnvelopeCipher.fromBase64(key);
  }

  async status(user: AuthenticatedUser, channel: PushChannel): Promise<PushStatus> {
    const familyId = await this.devices.session(user.id, user.sessionId);
    const available = Boolean(this.cipher && this.transport.available(channel));
    return {
      enabled: await this.devices.registered(user.id, familyId, channel),
      available,
      ...(available && channel === 'web'
        ? { applicationServerKey: this.config.get('PUSH_VAPID_PUBLIC_KEY') }
        : {}),
    };
  }

  async enroll(user: AuthenticatedUser, input: unknown, transport?: AuthTransport) {
    const device = parseRegistration(input);
    if (device.channel !== 'web') requireMobile(user, transport);
    else if (user.clientKind === 'MOBILE')
      throw new AppError('FORBIDDEN', 'Invalid push channel.', 403);
    if (!this.cipher || !this.transport.available(device.channel)) {
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Push notifications unavailable.', 503);
    }
    const familyId = await this.devices.session(user.id, user.sessionId);
    const id = createHash('sha256')
      .update(device.channel + ':' + device.address)
      .digest('hex');
    const row = {
      id,
      userId: user.id,
      familyId,
      channel: device.channel,
      surface: device.surface,
      language: device.language,
    };
    const envelope = this.cipher.seal(binding(row), { to: device.address, vars: device });
    await this.devices.save({ ...row, envelope: Uint8Array.from(envelope) });
  }

  // The unified app replaces com.bamrak.client. A previous professional
  // installation has a different APNs topic and must never be repurposed.
  async upgrade(user: AuthenticatedUser, input: unknown, transport?: AuthTransport) {
    requireMobile(user, transport);
    const channel = parseUpgrade(input);
    if (!this.cipher || !this.transport.available(channel)) return;
    const familyId = await this.devices.session(user.id, user.sessionId);
    const row = await this.devices.customerRegistration(user.id, familyId, channel);
    if (!row) return;
    const sealed = this.cipher.open(binding(row), row.envelope);
    if (!sealed) return;
    const device = parseRegistration(sealed.vars);
    if (device.surface !== 'seeker' || device.channel !== channel || device.address !== sealed.to)
      return;
    const envelope = this.cipher.seal(binding(row), {
      to: device.address,
      vars: { ...device, surface: 'both' },
    });
    await this.devices.upgrade(row, Uint8Array.from(envelope));
  }

  async disable(user: AuthenticatedUser) {
    const familyId = await this.devices.session(user.id, user.sessionId);
    await this.devices.remove(user.id, familyId);
  }

  // Best effort, as for live socket delivery. Keep slow push providers away
  // from chat requests and the transactional outbox. The inbox is durable.
  publish(userId: string, link: string | null, arrival = false) {
    const path = notificationRoute(link);
    if (!this.cipher || !path) return;
    if (this.pending.length >= 256) {
      this.log.warn('Push queue at capacity');
      return;
    }
    this.pending.push(async () => {
      const rows = await this.devices.active(
        userId,
        path.startsWith('/home/') ? 'seeker' : 'provider',
      );
      await Promise.all(rows.map((row) => this.deliver(row, path, arrival)));
    });
    this.drain();
  }

  private drain() {
    if (this.running >= 4) return;
    const run = this.pending.shift();
    if (!run) return;
    this.running++;
    void run()
      .catch(() => this.log.warn('Push lookup failed'))
      .finally(() => {
        this.running--;
        this.drain();
      });
  }

  private async deliver(row: PushDevice, path: string, arrival: boolean) {
    try {
      const device = parseRegistration(this.cipher?.open(binding(row), row.envelope)?.vars);
      if (
        row.surface !== device.surface ||
        row.channel !== device.channel ||
        !this.transport.available(device.channel) ||
        (device.surface !== 'both' &&
          device.surface !== (path.startsWith('/home/') ? 'seeker' : 'provider'))
      )
        return;
      const result = await this.transport.send(
        device,
        pushPayload(path, device.language === 'ar', arrival),
      );
      if (result === 'expired')
        await this.devices.remove(row.userId, row.familyId, row.id, row.updatedAt);
      else if (result !== 'sent') this.log.warn('Push provider unavailable');
    } catch {
      // Provider exceptions may contain credentials, delivery URLs or tokens.
      this.log.warn('Push delivery failed');
    }
  }
}
