import type { AppConfigService } from '../../../config/app-config.service';
import { OpenAiSpecialtyEvaluator } from './specialty-evaluator';
import { canFitSpecialty, specialtyDecision } from './specialty-policy';

const approved = { slug: 'joinery', labelAr: 'النجارة', labelEn: 'Joinery', parentId: 'wood' };
const requested = { slug: 'cabinetry', labelAr: 'الخزائن', labelEn: 'Cabinetry', parentId: 'wood' };
const evidence = { approved: [approved], requested };
const approval = { safe: true, related: true, confidence: 0.91, rationale: 'The same trade.' };

describe('Specialty routing', () => {
  it('reserves one slot on a swap and accepts unlimited workshop specialties', () => {
    expect(canFitSpecialty(['a'], 'b', null, 1)).toBe(false);
    expect(canFitSpecialty(['a'], 'b', 'a', 1)).toBe(true);
    expect(canFitSpecialty(['a'], 'b', 'missing', 3)).toBe(false);
    expect(canFitSpecialty(['a', 'b', 'c'], 'd', null, null)).toBe(true);
    expect(canFitSpecialty(['a', 'b', 'c'], 'd', null, 3)).toBe(false);
  });
  it('requires a valid family, a clear policy and a safe positive result at the configured threshold', () => {
    expect(specialtyDecision(evidence, approval, 0.91, true)).toBe('approved_auto_ai');
    expect(specialtyDecision(evidence, approval, 0.92, true)).toBe('pending_admin_low_priority');
    expect(specialtyDecision(evidence, approval, 0.9, false)).toBe('pending_admin_low_priority');
    expect(specialtyDecision({ approved: [], requested }, approval, 0.9, true)).toBe(
      'pending_admin_low_priority',
    );
    expect(
      specialtyDecision(
        { ...evidence, requested: { ...requested, parentId: 'electrical' } },
        approval,
        0.9,
        true,
      ),
    ).toBe('pending_admin_low_priority');
    for (const result of [null, { ...approval, safe: false }, { ...approval, related: false }]) {
      expect(specialtyDecision(evidence, result, 0.9, true)).toBe('pending_admin_low_priority');
    }
  });
});

describe('AI specialty evaluator', () => {
  const values: Record<string, unknown> = {
    OPENAI_API_KEY: 'isolated-test-key',
    OPENAI_MODEL: 'test-model',
    SPECIALTY_AI_ENABLED: true,
    SPECIALTY_AI_TIMEOUT_MS: 1000,
  };
  const ai = new OpenAiSpecialtyEvaluator({
    get: (key: string) => values[key],
  } as AppConfigService);
  afterEach(() => {
    jest.restoreAllMocks();
  });
  const response = (data: unknown) =>
    Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
    });
  it('sends only catalog labels and slugs and uses validated structured output', async () => {
    const call = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(approval));
    expect(await ai.evaluate(evidence)).toEqual(approval);
    const request = JSON.parse(String(call.mock.calls[0][1]?.body));
    expect(request.store).toBe(false);
    expect(request.text.format.strict).toBe(true);
    expect(JSON.parse(request.input)).toEqual({
      approved: [{ slug: 'joinery', labelEn: 'Joinery', labelAr: 'النجارة' }],
      requested: { slug: 'cabinetry', labelEn: 'Cabinetry', labelAr: 'الخزائن' },
    });
  });
  it('fails closed on malformed replies, refusals, transport errors or missing settings', async () => {
    const call = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(response({ ...approval, confidence: 1.1 }))
      .mockResolvedValueOnce(response({ ...approval, unexpected: true }))
      .mockResolvedValueOnce(Response.json({ status: 'incomplete', output: [] }))
      .mockRejectedValueOnce(new Error('timeout'));
    for (let i = 0; i < 4; i++) expect(await ai.evaluate(evidence)).toBeNull();
    const disabled = new OpenAiSpecialtyEvaluator({
      get: () => undefined,
    } as unknown as AppConfigService);
    expect(await disabled.evaluate(evidence)).toBeNull();
    expect(call).toHaveBeenCalledTimes(4);
  });
});
