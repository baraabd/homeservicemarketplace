import type { IntakeAiResult } from '@homeservicemarketplace/contracts';
import { INTAKE_TEMPLATE_VERSION } from '@homeservicemarketplace/contracts';
import type { Prisma } from '@homeservicemarketplace/database';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { ServiceCategoryRepository } from '../../infrastructure/persistence/services/service-category.repository';
import type { RateLimitStore } from '../../infrastructure/throttle/rate-limit.store';
import type { RequestIntakeAiService } from './request-intake-ai.service';
import { RequestIntakeService } from './request-intake.service';

type Draft = Prisma.RequestIntakeDraftGetPayload<{ include: { snapshot: true } }>;
const guided: IntakeAiResult = {
  mode: 'guided',
  reason: 'not_requested',
  suggestions: [],
  questionId: null,
  questionText: null,
  message: { ar: 'أسئلة الخدمة', en: 'Service questions' },
};
const selected: IntakeAiResult = {
  mode: 'ai',
  suggestions: [],
  questionId: 'quantity',
  questionText: 'How many items?',
  message: { ar: 'السؤال التالي', en: 'Next question' },
};

function draft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'draft-one',
    publicCode: 'D268K4M2P',
    userId: 'owner',
    categoryId: 'plumbing-category',
    specialty: 'plumbing',
    workType: 'install',
    description: '',
    answers: {},
    workItems: [
      { id: 'first', workType: 'install', answers: {} },
      { id: 'second', workType: 'repair', answers: {} },
    ],
    templateVersion: INTAKE_TEMPLATE_VERSION,
    revision: 1,
    status: 'DRAFT',
    reviewedRevision: null,
    reviewedAt: null,
    snapshot: null,
    createdAt: new Date('2026-12-12T00:00:00Z'),
    updatedAt: new Date('2026-12-12T00:00:00Z'),
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Request intake continuous AI orchestration', () => {
  const rows = new Map<string, Draft>();
  const ai = {
    availability: jest.fn(),
    suggest: jest.fn(),
  };
  const limiter = { consume: jest.fn() };
  const findFirst = jest.fn();
  let service: RequestIntakeService;

  const save = (row: Draft) => rows.set(`${row.userId}:${row.id}`, row);
  const assist = (id = 'draft-one', revision = 1, locale: 'ar' | 'en' = 'en', item = 'first') =>
    service.assist('owner', id, revision, locale, item);

  beforeEach(() => {
    rows.clear();
    save(draft());
    ai.availability.mockReset().mockReturnValue({ available: true, result: guided });
    ai.suggest.mockReset().mockResolvedValue(selected);
    limiter.consume.mockReset().mockResolvedValue({ isBlocked: false });
    findFirst
      .mockReset()
      .mockImplementation(async ({ where }: { where: { userId: string; id: string } }) => {
        const row = rows.get(`${where.userId}:${where.id}`);
        return row ? structuredClone(row) : null;
      });
    service = new RequestIntakeService(
      { client: { requestIntakeDraft: { findFirst } } } as unknown as PrismaService,
      {} as ServiceCategoryRepository,
      ai as unknown as RequestIntakeAiService,
      limiter as unknown as RateLimitStore,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('joins simultaneous requests for the same saved item without duplicate provider calls or charges', async () => {
    const entered = deferred<void>();
    const reply = deferred<IntakeAiResult>();
    ai.suggest.mockImplementationOnce(() => {
      entered.resolve();
      return reply.promise;
    });
    const first = assist();
    const second = assist();
    await entered.promise;
    expect(ai.suggest).toHaveBeenCalledTimes(1);
    expect(limiter.consume).toHaveBeenCalledTimes(2);
    reply.resolve(selected);
    expect(await first).toEqual({ revision: 1, result: { ...selected, workItemId: 'first' } });
    expect(await second).toEqual(await first);
    expect(rows.get('owner:draft-one')?.answers).toEqual({});
  });

  it('reuses completed results briefly and returns isolated result objects', async () => {
    const first = await assist();
    first.result.suggestions.push({
      fieldId: 'quantity',
      value: 99,
      evidence: 'changed by caller',
    });
    expect((await assist()).result.suggestions).toEqual([]);
    expect(ai.suggest).toHaveBeenCalledTimes(1);
    expect(limiter.consume).toHaveBeenCalledTimes(2);
    expect(limiter.consume).toHaveBeenCalledWith({
      bucket: 'request-intake:assist:minute',
      identity: 'owner',
      limit: 30,
      windowMs: 60_000,
    });
    expect(limiter.consume).toHaveBeenCalledWith({
      bucket: 'request-intake:assist:hour',
      identity: 'owner',
      limit: 180,
      windowMs: 3_600_000,
    });
  });

  it('isolates cached responses by owner, draft, work item and language', async () => {
    save(draft({ id: 'draft-two' }));
    save(draft({ userId: 'other-owner' }));
    await assist();
    await assist('draft-two');
    await assist('draft-one', 1, 'en', 'second');
    await assist('draft-one', 1, 'ar');
    await service.assist('other-owner', 'draft-one', 1, 'en', 'first');
    expect(ai.suggest).toHaveBeenCalledTimes(5);
    await expect(service.assist('stranger', 'draft-one', 1, 'en', 'first')).rejects.toMatchObject({
      status: 404,
    });
    expect(ai.suggest).toHaveBeenCalledTimes(5);
  });

  it('never serves a cached answer to an old revision and uses confirmed answers for the new revision', async () => {
    await assist();
    save(
      draft({
        revision: 2,
        workItems: [{ id: 'first', workType: 'install', answers: { quantity: 'unknown' } }],
      }),
    );
    await expect(assist()).rejects.toMatchObject({
      status: 409,
      details: { reason: 'INTAKE_REVISION_CONFLICT' },
    });
    await assist('draft-one', 2);
    expect(ai.suggest).toHaveBeenCalledTimes(2);
    expect(ai.suggest.mock.calls[1]?.[0]).toMatchObject({
      description: '',
      workType: 'install',
      answers: { quantity: 'unknown' },
    });
  });

  it.each(['SUBMITTED', 'DISCARDED'] as const)(
    'does not replay assistance after the draft is %s',
    async (status) => {
      await assist();
      save(draft({ status }));
      await expect(assist()).rejects.toMatchObject({
        status: 409,
        details: { reason: 'INTAKE_CLOSED' },
      });
      expect(ai.suggest).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects every joined response when an answer changes during the model request', async () => {
    const entered = deferred<void>();
    const reply = deferred<IntakeAiResult>();
    ai.suggest.mockImplementationOnce(() => {
      entered.resolve();
      return reply.promise;
    });
    const first = assist();
    const second = assist();
    const outcomes = Promise.allSettled([first, second]);
    await entered.promise;
    save(draft({ revision: 2 }));
    reply.resolve(selected);
    for (const result of await outcomes) {
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ status: 409 });
    }
    expect(ai.suggest).toHaveBeenCalledTimes(1);
  });

  it.each(['timeout', 'unavailable', 'invalid_response'] as const)(
    'allows immediate retry after %s without caching failure',
    async (reason) => {
      ai.suggest.mockResolvedValueOnce({ ...guided, reason });
      expect((await assist()).result).toMatchObject({ mode: 'guided', reason });
      expect((await assist()).result.mode).toBe('ai');
      expect(ai.suggest).toHaveBeenCalledTimes(2);
    },
  );

  it('checks current availability before spending budget or reusing an earlier AI result', async () => {
    ai.availability.mockReturnValue({
      available: false,
      result: { ...guided, reason: 'disabled' },
    });
    expect((await assist()).result.reason).toBe('disabled');
    expect(limiter.consume).not.toHaveBeenCalled();
    expect(ai.suggest).not.toHaveBeenCalled();
    ai.availability.mockReturnValue({ available: true, result: guided });
    expect((await assist()).result.mode).toBe('ai');
    ai.availability.mockReturnValue({
      available: false,
      result: { ...guided, reason: 'not_configured' },
    });
    expect((await assist()).result.reason).toBe('not_configured');
    expect(ai.suggest).toHaveBeenCalledTimes(1);
  });

  it('expires completed model responses and obtains a fresh response after two minutes', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await assist();
    now.mockReturnValue(1_120_001);
    await assist();
    expect(ai.suggest).toHaveBeenCalledTimes(2);
  });

  it('rejects user-budget exhaustion without contacting the provider and permits a later retry', async () => {
    limiter.consume.mockResolvedValueOnce({ isBlocked: true });
    await expect(assist()).rejects.toMatchObject({
      status: 429,
      details: { reason: 'INTAKE_AI_RATE_LIMITED' },
    });
    expect(ai.suggest).not.toHaveBeenCalled();
    expect((await assist()).result.mode).toBe('ai');
  });

  it('bounds simultaneous provider work without evicting an in-flight call', async () => {
    const reply = deferred<IntakeAiResult>();
    ai.suggest.mockReturnValue(reply.promise);
    const requests = Array.from({ length: 256 }, (_, i) => {
      const id = `concurrent-${i}`;
      save(draft({ id }));
      return assist(id);
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(ai.suggest).toHaveBeenCalledTimes(256);
    save(draft({ id: 'over-capacity' }));
    await expect(assist('over-capacity')).rejects.toMatchObject({ status: 429 });
    const duplicate = assist('concurrent-0');
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(ai.suggest).toHaveBeenCalledTimes(256);
    reply.resolve(selected);
    await Promise.all([...requests, duplicate]);
    expect((await assist('over-capacity')).result.mode).toBe('ai');
    expect(ai.suggest).toHaveBeenCalledTimes(257);
  });
});
