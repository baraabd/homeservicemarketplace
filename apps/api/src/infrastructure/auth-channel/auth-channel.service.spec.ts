import type { PrismaTx } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../config/app-config.service';
import type { PlatformSettingRepository } from '../persistence/settings/platform-setting.repository';
import { AuthChannelService } from './auth-channel.service';
import type { WhatsAppAuthAdapter } from './whatsapp-auth.adapter';

function harness(value?: unknown, configured = false, primaryId?: string) {
  const settings = {
    findByKey: jest.fn().mockResolvedValue(value === undefined ? null : { value }),
  };
  const whatsapp = { isConfigured: jest.fn(() => configured) };
  const service = new AuthChannelService(
    settings as unknown as PlatformSettingRepository,
    whatsapp as unknown as WhatsAppAuthAdapter,
    {
      get: (key: string) => (key === 'PRIMARY_ADMIN_USER_ID' ? primaryId : undefined),
    } as AppConfigService,
  );
  return { settings, whatsapp, service };
}

describe('server-owned OTP channel', () => {
  it.each([false, true])(
    'preserves both methods by default with provider availability (%s)',
    async (configured) => {
      await expect(harness(undefined, configured).service.getPublicConfig()).resolves.toEqual({
        loginMode: 'both',
        otpChannel: configured ? 'whatsapp' : 'email',
        whatsappAvailable: configured,
      });
    },
  );

  it('starts dual mode on email only when WhatsApp is unavailable', async () => {
    await expect(harness().service.getChannel()).resolves.toBe('email');
    await expect(harness(undefined, true).service.getChannel()).resolves.toBe('whatsapp');
  });

  it.each([false, true])(
    'preserves an explicit email preference with WhatsApp availability %s',
    async (configured) => {
      const { service } = harness('email', configured);
      await expect(service.getPublicConfig()).resolves.toEqual({
        loginMode: 'email',
        otpChannel: 'email',
        whatsappAvailable: configured,
      });
      await expect(service.getChannel()).resolves.toBe('email');
    },
  );

  it('keeps a valid WhatsApp preference readable during provider outage for email recovery and rollback', async () => {
    const { service } = harness('whatsapp', false);
    await expect(service.getPublicConfig()).resolves.toEqual({
      loginMode: 'whatsapp',
      otpChannel: 'whatsapp',
      whatsappAvailable: false,
    });
    // A readable policy never authorizes an unavailable delivery transport.
    await expect(service.getChannel()).rejects.toMatchObject({ status: 503 });
  });

  it.each([
    ['whatsapp', 'whatsapp', true],
    ['whatsapp', 'email', false],
    ['email', 'email', true],
    ['email', 'whatsapp', false],
    ['both', 'email', true],
    ['both', 'whatsapp', true],
  ] as const)(
    'checks %s policy for %s before issuance or proof',
    async (mode, channel, allowed) => {
      const { service, settings } = harness(mode, true);
      const tx = { $executeRaw: jest.fn() };
      const attempt = service.assertAllowed(channel, tx as unknown as PrismaTx);
      if (allowed) await expect(attempt).resolves.toBeUndefined();
      else
        await expect(attempt).rejects.toMatchObject({
          status: 409,
          response: { code: 'AUTH_CHANNEL_CHANGED' },
        });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      expect(settings.findByKey).toHaveBeenCalledWith('auth.otpChannel', tx);
    },
  );

  it('still rejects an invalid persisted channel instead of guessing a fallback', async () => {
    await expect(harness('sms', true).service.getPublicConfig()).rejects.toMatchObject({
      status: 503,
    });
  });

  it('re-reads policy on each request so a switch applies without restart', async () => {
    const h = harness('email', true);
    expect(await h.service.getChannel()).toBe('email');
    h.settings.findByKey.mockResolvedValue({ value: 'whatsapp' });
    expect(await h.service.getChannel()).toBe('whatsapp');
  });

  it.each(['invalid', 'whatsapp'])('fails closed for unavailable policy %s', async (value) => {
    await expect(harness(value).service.getChannel()).rejects.toMatchObject({ status: 503 });
  });

  it.each(['whatsapp', 'email', 'both'])(
    'refuses a second administrator changing the global channel to %s',
    async (channel) => {
      const { service, whatsapp } = harness('email', true, 'primary');
      const tx = { $queryRaw: jest.fn() };
      await expect(
        service.assertSelectable(channel, 'secondary', tx as unknown as PrismaTx),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
      expect(whatsapp.isConfigured).not.toHaveBeenCalled();
    },
  );

  it('blocks activation before the primary administrator has a verified WhatsApp identity', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'admin' }),
        findUnique: jest.fn().mockResolvedValue({
          status: 'ACTIVE',
          isActive: true,
          deletedAt: null,
          phoneNumber: '+966500000001',
          phoneVerifiedAt: null,
        }),
      },
    };
    await expect(
      harness('email', true, 'admin').service.assertSelectable(
        'whatsapp',
        'admin',
        tx as unknown as PrismaTx,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it.each([undefined, 'admin'])(
    'checks the verified contact under lock with primary ID %s',
    async (primaryId) => {
      const tx = {
        $queryRaw: jest.fn(),
        user: {
          findFirst: jest.fn().mockResolvedValue({ id: 'admin' }),
          findUnique: jest.fn().mockResolvedValue({
            status: 'ACTIVE',
            isActive: true,
            deletedAt: null,
            phoneNumber: '+966500000001',
            phoneVerifiedAt: new Date(),
          }),
        },
      };
      await expect(
        harness('email', true, primaryId).service.assertSelectable(
          'whatsapp',
          'admin',
          tx as unknown as PrismaTx,
        ),
      ).resolves.toBeUndefined();
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'admin' } }),
      );
    },
  );

  it('blocks email rollback for an operator without a verified email', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      user: {
        findUnique: jest.fn().mockResolvedValue({
          status: 'ACTIVE',
          isActive: true,
          deletedAt: null,
          email: null,
          emailVerifiedAt: null,
        }),
      },
    };
    await expect(
      harness('whatsapp', true).service.assertSelectable(
        'email',
        'admin',
        tx as unknown as PrismaTx,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});
