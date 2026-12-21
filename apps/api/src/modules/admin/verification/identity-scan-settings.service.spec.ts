import { IDENTITY_SCAN_MODE_KEY as key } from '../../provider/verification/media/identity-scan-mode';
import { settingEntry } from '../settings/setting-registry';
import { IdentityScanSettingsService } from './identity-scan-settings.service';

function fixture(value: unknown = 'CLAMAV') {
  const tx = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    userRole: { findFirst: jest.fn().mockResolvedValue({ roleId: 'admin' }) },
    platformSetting: { findUnique: jest.fn().mockResolvedValue(value === null ? null : { value }) },
  };
  const scanner = {
    scannerId: 'clamav',
    isRealScanner: true,
    scan: jest.fn().mockResolvedValue({ state: 'CLEAN', scannerId: 'clamav' }),
  };
  const config: Record<string, unknown> = {
    EVIDENCE_SCAN_WORKER_ENABLED: true,
    EVIDENCE_SCANNER_DRIVER: 'clamav',
  };
  const run = jest.fn(async (work: (client: typeof tx) => Promise<void>) => work(tx));
  const upsert = jest.fn();
  const append = jest.fn();
  const record = jest.fn();
  const service = new IdentityScanSettingsService(
    { client: tx } as never,
    { run } as never,
    { upsert } as never,
    { append } as never,
    { record } as never,
    { get: (name: string) => config[name] } as never,
    scanner,
  );
  return { service, scanner, config, tx, run, upsert, append, record };
}

describe('identity scanning policy', () => {
  it('is outside the generic keyed and bulk settings write registry', () => {
    expect(() => settingEntry(key)).toThrow('Unknown setting.');
  });

  it.each([null, 'manual', true, { mode: 'MANUAL' }])(
    'does not enable manual access with an absent or malformed policy %j',
    async (value) => {
      const { service, scanner } = fixture(value);
      expect(await service.read()).toEqual({ mode: 'CLAMAV', configured: true, ready: null });
      expect(scanner.scan).not.toHaveBeenCalled();
    },
  );

  it('requires an explicit choice and records the mode, actor and history in one transaction', async () => {
    const { service, config, scanner, tx, upsert, append, record } = fixture(null);
    config.EVIDENCE_SCAN_WORKER_ENABLED = false;
    expect(await service.read(true)).toEqual({ mode: 'CLAMAV', configured: false, ready: false });
    expect(await service.update('admin', 'MANUAL')).toEqual({
      mode: 'MANUAL',
      configured: false,
      ready: null,
    });
    expect(scanner.scan).not.toHaveBeenCalled();
    expect(tx.$executeRaw).toHaveBeenCalledWith(expect.anything(), 'platform_setting:' + key);
    expect(upsert).toHaveBeenCalledWith({ key, value: 'MANUAL', updatedBy: 'admin' }, tx);
    expect(append).toHaveBeenCalledWith(
      { key, previousValue: 'CLAMAV', newValue: 'MANUAL', changedBy: 'admin' },
      tx,
    );
    expect(record).toHaveBeenCalledWith(
      {
        type: 'ADMIN_SETTING_UPDATED',
        adminUserId: 'admin',
        metadata: {
          key,
          previousValue: 'CLAMAV',
          newValue: 'MANUAL',
          changed: true,
          source: 'identity',
        },
      },
      tx,
    );
  });

  it('rechecks authority under lock, including for a repeated selection', async () => {
    const { service, tx, upsert, append } = fixture('MANUAL');
    tx.userRole.findFirst.mockResolvedValue(null);
    await expect(service.update('former-admin', 'MANUAL')).rejects.toMatchObject({ status: 403 });
    expect(JSON.stringify(tx.userRole.findFirst.mock.calls)).toContain(
      'verification:policy:manage',
    );
    expect(upsert).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('does not duplicate history when retrying, and still audits the request', async () => {
    const { service, upsert, append, record } = fixture('MANUAL');
    await service.update('admin', 'MANUAL');
    expect(upsert).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('fails the mutation if the audit cannot be persisted', async () => {
    const { service, record } = fixture();
    record.mockRejectedValue(new Error('audit unavailable'));
    await expect(service.update('admin', 'MANUAL')).rejects.toThrow('audit unavailable');
  });

  it('tests a fixed synthetic sample without changing mode, then rechecks before writing', async () => {
    const { service, scanner, run, upsert } = fixture('MANUAL');
    expect(await service.read(true)).toEqual({ mode: 'MANUAL', configured: true, ready: true });
    expect(upsert).not.toHaveBeenCalled();
    expect(await service.update('admin', 'CLAMAV')).toEqual({
      mode: 'CLAMAV',
      configured: true,
      ready: true,
    });
    expect(scanner.scan).toHaveBeenCalledTimes(2);
    expect(scanner.scan).toHaveBeenCalledWith({
      bytes: Buffer.from('HSM scanner readiness check'),
      signal: expect.any(AbortSignal),
      assetId: 'identity-scan-readiness',
    });
    expect(scanner.scan.mock.invocationCallOrder[1]).toBeLessThan(run.mock.invocationCallOrder[0]);
  });

  it('refuses the deterministic test adapter even if it reports itself as real', async () => {
    const { service, scanner } = fixture('MANUAL');
    scanner.scannerId = 'deterministic-test';
    await expect(service.update('admin', 'CLAMAV')).rejects.toMatchObject({ status: 503 });
    expect(scanner.scan).not.toHaveBeenCalled();
  });

  it.each([
    { state: 'INFECTED', scannerId: 'clamav' },
    { state: 'CLEAN', scannerId: 'different' },
    { state: 'UNAVAILABLE' },
    { state: 'FAILED' },
  ])('does not switch to ClamAV on %j', async (verdict) => {
    const { service, scanner, run } = fixture('MANUAL');
    scanner.scan.mockResolvedValue(verdict);
    await expect(service.update('admin', 'CLAMAV')).rejects.toMatchObject({ status: 503 });
    expect(run).not.toHaveBeenCalled();
  });

  it('does not expose private connection errors or trust a stale positive test', async () => {
    const { service, scanner, upsert } = fixture('MANUAL');
    expect((await service.read(true)).ready).toBe(true);
    scanner.scan.mockRejectedValue(new Error('sensitive endpoint information'));
    await expect(service.update('admin', 'CLAMAV')).rejects.toMatchObject({
      status: 503,
      message: 'ClamAV is not ready.',
    });
    expect(await service.read(true)).toEqual({ mode: 'MANUAL', configured: true, ready: false });
    expect(upsert).not.toHaveBeenCalled();
  });
});
