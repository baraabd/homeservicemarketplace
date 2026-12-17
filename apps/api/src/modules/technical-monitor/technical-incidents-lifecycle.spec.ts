import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sanitizeFailure } from './technical-incident-policy';
import { TechnicalIncidentsService } from './technical-incidents.service';

const failure = {
  source: 'SERVER' as const,
  code: 'DEPENDENCY_UNAVAILABLE',
  route: '/v1/media/presigned-url',
  statusCode: 503,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

describe('technical incident background work lifecycle', () => {
  afterEach(() => jest.restoreAllMocks());

  it('groups scanner outages separately from payment errors and suppresses repeated probes', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(120_000);
    const service = new TechnicalIncidentsService({} as never, {} as never, {} as never);
    const record = jest.spyOn(service, 'record').mockResolvedValue({
      id: 'incident',
      incidentId: 'incident',
      occurrenceId: 'occurrence',
    });
    for (let i = 0; i < 50; i++) service.captureReceiptScannerFailure('DISABLED');
    service.captureReceiptScannerFailure('TIMEOUT');
    service.captureReceiptScannerFailure();
    expect(record).toHaveBeenCalledTimes(3);
    const [disabled, timeout, unavailable] = record.mock.calls.map(
      ([input]) => sanitizeFailure(input)!,
    );
    expect(disabled).toMatchObject({
      route: '/v1/me/annual-plans/payments',
      application: 'PROVIDER',
      code: 'DEPENDENCY_UNAVAILABLE',
      title: expect.stringContaining('الفحص الآلي لإيصالات الباقات'),
      diagnosticCode: 'RECEIPT_SCANNER_DISABLED',
      statusCode: null,
      requestId: null,
      priority: 'HIGH',
    });
    expect(timeout.diagnosticCode).toBe('RECEIPT_SCANNER_TIMEOUT');
    expect(unavailable.diagnosticCode).toBe('RECEIPT_SCANNER_UNAVAILABLE');
    expect(timeout.fingerprint).toBe(disabled.fingerprint);
    expect(unavailable.fingerprint).toBe(disabled.fingerprint);
    expect(timeout.eventKey).not.toBe(disabled.eventKey);
    const input = record.mock.calls[0][0];
    expect(sanitizeFailure({ ...input, source: 'FRONTEND' })?.fingerprint).not.toBe(
      disabled.fingerprint,
    );
    expect(
      sanitizeFailure({ ...input, diagnosticCode: 'MEDIA_STORAGE_UNAVAILABLE' })?.fingerprint,
    ).not.toBe(disabled.fingerprint);
    now.mockReturnValue(420_000);
    service.captureReceiptScannerFailure('DISABLED');
    expect(record).toHaveBeenCalledTimes(4);
    expect(sanitizeFailure(input)?.eventKey).not.toBe(disabled.eventKey);
    await service.onModuleDestroy();
  });

  it('allows the next scanner observation to retry a failed background write', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = new TechnicalIncidentsService({} as never, {} as never, {} as never);
    const record = jest.spyOn(service, 'record').mockRejectedValue(new Error('database offline'));
    expect(service.captureReceiptScannerFailure()).toBeUndefined();
    await new Promise<void>((resolve) => setImmediate(resolve));
    service.captureReceiptScannerFailure();
    expect(record).toHaveBeenCalledTimes(2);
    await service.onModuleDestroy();
  });

  it('keeps the original response nonblocking, drains accepted work on close and rejects new captures', async () => {
    const service = new TechnicalIncidentsService({} as never, {} as never, {} as never);
    const pending = deferred<{ id: string; incidentId: string; occurrenceId: string }>();
    const record = jest.spyOn(service, 'record').mockReturnValue(pending.promise);
    const module = await Test.createTestingModule({
      providers: [{ provide: TechnicalIncidentsService, useValue: service }],
    }).compile();
    await module.init();
    let closed = false;
    expect(service.captureBestEffort(failure)).toBeUndefined();
    expect(record).toHaveBeenCalledTimes(1);
    const closing = module.close().then(() => {
      closed = true;
    });
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closed).toBe(false);
      service.captureBestEffort(failure);
      expect(record).toHaveBeenCalledTimes(1);
    } finally {
      pending.resolve({ id: 'incident', incidentId: 'incident', occurrenceId: 'occurrence' });
      await closing;
    }
    expect(closed).toBe(true);
    service.captureBestEffort(failure);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('settles a failed capture during shutdown without throwing or logging the raw failure', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = new TechnicalIncidentsService({} as never, {} as never, {} as never);
    const pending = deferred<never>();
    jest.spyOn(service, 'record').mockReturnValue(pending.promise);
    const module = await Test.createTestingModule({
      providers: [{ provide: TechnicalIncidentsService, useValue: service }],
    }).compile();
    await module.init();
    service.captureBestEffort(failure);
    const closing = module.close();
    pending.reject(new Error('synthetic-sensitive-driver-detail'));
    await expect(closing).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith({ msg: 'technical.incident.capture_unavailable' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('synthetic-sensitive-driver-detail');
  });

  it('bounds admitted background work and releases capacity only after completion', async () => {
    const service = new TechnicalIncidentsService({} as never, {} as never, {} as never);
    const pending = deferred<{ id: string; incidentId: string; occurrenceId: string }>();
    const record = jest.spyOn(service, 'record').mockReturnValue(pending.promise);
    for (let i = 0; i < 40; i += 1) service.captureBestEffort(failure);
    expect(record).toHaveBeenCalledTimes(32);
    pending.resolve({ id: 'incident', incidentId: 'incident', occurrenceId: 'occurrence' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    service.captureBestEffort(failure);
    expect(record).toHaveBeenCalledTimes(33);
  });
});
