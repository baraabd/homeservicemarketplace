import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
