import type { IntakeQuestion } from '@homeservicemarketplace/contracts';

import { AppConfigService } from '../../config/app-config.service';
import type { AppEnv } from '../../config/env.schema';
import {
  intakeNumericEvidenceSupports,
  redactIntakeDescription,
  RequestIntakeAiService,
  type RequestIntakeAiInput,
} from './request-intake-ai.service';

const questions: IntakeQuestion[] = [
  {
    id: 'asset',
    group: 'scope',
    kind: 'single_choice',
    required: true,
    allowUnknown: true,
    label: { ar: 'ما العنصر المطلوب؟', en: 'Which item needs work?' },
    options: [
      { value: 'sink', label: { ar: 'حوض', en: 'Sink' } },
      { value: 'tap', label: { ar: 'حنفية', en: 'Tap' } },
    ],
  },
  {
    id: 'quantity',
    group: 'scope',
    kind: 'number',
    required: true,
    allowUnknown: true,
    min: 1,
    max: 100,
    label: { ar: 'كم عدد القطع؟', en: 'How many items?' },
  },
  {
    id: 'model',
    group: 'scope',
    kind: 'text',
    required: false,
    allowUnknown: true,
    maxLength: 80,
    label: { ar: 'ما الطراز المكتوب؟', en: 'What model is written on the label?' },
  },
  {
    id: 'hazard',
    group: 'safety',
    kind: 'single_choice',
    required: true,
    allowUnknown: true,
    label: { ar: 'هل لاحظت خطرًا؟', en: 'Have you noticed a hazard?' },
    options: [{ value: 'none', label: { ar: 'لا', en: 'None' } }],
  },
];
const input: RequestIntakeAiInput = {
  description: 'الماء يتسرب من حوض المطبخ، حوض واحد.',
  specialty: 'plumbing',
  workType: 'repair',
  answers: {},
  questions,
  locale: 'ar',
};
function config(overrides: Partial<AppEnv> = {}): AppConfigService {
  const values: Partial<AppEnv> = {
    REQUEST_INTAKE_AI_ENABLED: true,
    OPENAI_API_KEY: 'unit-test-key-not-a-real-credential',
    OPENAI_MODEL: 'configured-test-model',
    REQUEST_INTAKE_AI_TIMEOUT_MS: 8000,
    ...overrides,
  };
  return { get: <K extends keyof AppEnv>(key: K) => values[key] } as unknown as AppConfigService;
}
function success(output: unknown): Response {
  return new Response(
    JSON.stringify({
      status: 'completed',
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: JSON.stringify(output) }],
        },
      ],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}
const valid = {
  suggestions: [{ fieldId: 'asset', value: 'sink', evidence: 'حوض المطبخ' }],
  questionId: 'quantity',
  questionText: null,
};

interface ProviderBody {
  store: boolean;
  instructions: string;
  tools?: unknown;
  input: { content: { text: string }[] }[];
  text: { format: { strict: boolean; schema: { properties: { questionText: { type: string } } } } };
}
interface ProviderContext {
  specialty: string;
  workType: string;
  description: string;
  confirmedAnswers: { fieldId: string; label: string; value: unknown; optionLabels?: string[] }[];
  questions: { id: string; required: boolean }[];
  userId?: unknown;
  address?: unknown;
}

describe('RequestIntakeAiService', () => {
  let fetchMock: jest.SpyInstance<ReturnType<typeof fetch>, Parameters<typeof fetch>>;
  const body = (): ProviderBody =>
    JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as ProviderBody;
  const context = (): ProviderContext =>
    JSON.parse(body().input[0]!.content[0]!.text) as ProviderContext;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each<{ overrides: Partial<AppEnv>; reason: string }>([
    { overrides: { REQUEST_INTAKE_AI_ENABLED: false }, reason: 'disabled' },
    { overrides: { OPENAI_API_KEY: undefined }, reason: 'not_configured' },
    { overrides: { OPENAI_MODEL: undefined }, reason: 'not_configured' },
  ])('falls back without network access when $reason', async ({ overrides, reason }) => {
    const service = new RequestIntakeAiService(config(overrides));
    expect(service.availability().available).toBe(false);
    expect(await service.suggest(input)).toMatchObject({ mode: 'guided', reason, suggestions: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not claim a model ran merely because a provider is configured', () => {
    expect(new RequestIntakeAiService(config()).availability()).toMatchObject({
      available: true,
      result: { mode: 'guided', reason: 'not_requested' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['', ' ', 'x'])(
    'starts AI question selection from service and work type without a minimum description: %j',
    async (description) => {
      fetchMock.mockResolvedValue(
        success({ suggestions: [], questionId: 'asset', questionText: null }),
      );
      const supplied = { ...input, description, workType: 'install' as const };
      const result = await new RequestIntakeAiService(config()).suggest(supplied);
      expect(result).toMatchObject({
        mode: 'ai',
        suggestions: [],
        questionId: 'asset',
        questionText: questions[0]!.label.ar,
      });
      expect(context()).toMatchObject({
        description,
        specialty: 'plumbing',
        workType: 'install',
        confirmedAnswers: [],
      });
      expect(context().questions).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'asset', required: true })]),
      );
      expect(body().instructions).toContain('Do not invent\nan existing fault for an installation');
      expect(supplied.answers).toEqual({});
    },
  );

  it('continues selecting questions after a confirmed unknown even with no free text', async () => {
    fetchMock.mockResolvedValue(
      success({ suggestions: [], questionId: 'quantity', questionText: null }),
    );
    const result = await new RequestIntakeAiService(config()).suggest({
      ...input,
      description: '',
      answers: { asset: 'unknown' },
    });
    expect(result).toMatchObject({ mode: 'ai', questionId: 'quantity', suggestions: [] });
    expect(context().confirmedAnswers).toContainEqual({
      fieldId: 'asset',
      label: questions[0]!.label.ar,
      value: 'unknown',
    });
    expect(context().questions.map((question) => question.id)).not.toContain('asset');
  });

  it('rejects proposed answers without description evidence instead of inferring from service choice', async () => {
    fetchMock.mockResolvedValue(success(valid));
    expect(
      await new RequestIntakeAiService(config()).suggest({ ...input, description: '' }),
    ).toMatchObject({ mode: 'guided', reason: 'invalid_response', suggestions: [] });
  });

  it('rejects an empty model reply while unanswered questions remain', async () => {
    fetchMock.mockResolvedValue(success({ suggestions: [], questionId: null, questionText: null }));
    expect(await new RequestIntakeAiService(config()).suggest(input)).toMatchObject({
      mode: 'guided',
      reason: 'invalid_response',
    });
  });

  it('returns unverified quoted proposals without writing confirmed answers or generating question wording', async () => {
    fetchMock.mockResolvedValue(success(valid));
    const supplied = { ...input, answers: { model: 'known' } };
    const result = await new RequestIntakeAiService(config()).suggest(supplied);
    expect(result).toMatchObject({
      mode: 'ai',
      suggestions: valid.suggestions,
      questionId: 'quantity',
      questionText: questions[1]!.label.ar,
    });
    expect(result.message.en).toContain('only after you approve');
    expect(supplied.answers).toEqual({ model: 'known' });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.openai.com/v1/responses');
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe('error');
    expect(body().store).toBe(false);
    expect(body().text.format.strict).toBe(true);
    expect(body().text.format.schema.properties.questionText.type).toBe('null');
    expect(body().tools).toBeUndefined();
    expect(context().questions.map((question) => question.id)).toEqual(['asset', 'quantity']);
    expect(context().confirmedAnswers).toEqual([
      { fieldId: 'model', label: questions[2]!.label.ar, value: 'known' },
    ]);
    expect(context().userId).toBeUndefined();
    expect(context().address).toBeUndefined();
  });

  it('redacts contact and links while preserving ordinary short quantities in either numeral system', async () => {
    fetchMock.mockResolvedValue(
      success({ suggestions: [], questionId: 'asset', questionText: null }),
    );
    await new RequestIntakeAiService(config()).suggest({
      ...input,
      description:
        '2 items, 25 metres. private@example.com +46700123456 https://example.com/private',
    });
    expect(context().description).toBe('2 items, 25 metres. [contact] [contact] [link]');
    expect(redactIntakeDescription('اتصل +٤٦٧٠٠١٢٣٤٥٦ أو +۴۶۷۰۰۱۲۳۴۵۶')).toBe(
      'اتصل [contact] أو [contact]',
    );
    expect(redactIntakeDescription('عدد ٢ ومساحة ٢٥')).toBe('عدد ٢ ومساحة ٢٥');
  });

  it.each([
    {
      name: 'foreign field',
      output: {
        ...valid,
        suggestions: [{ fieldId: 'ownerId', value: 'sink', evidence: 'حوض المطبخ' }],
      },
    },
    {
      name: 'unknown option value',
      output: {
        ...valid,
        suggestions: [{ fieldId: 'asset', value: 'invented', evidence: 'حوض المطبخ' }],
      },
    },
    {
      name: 'invented evidence',
      output: {
        ...valid,
        suggestions: [
          { fieldId: 'asset', value: 'sink', evidence: 'words not supplied by the customer' },
        ],
      },
    },
    {
      name: 'safety inference',
      output: {
        ...valid,
        suggestions: [{ fieldId: 'hazard', value: 'none', evidence: 'حوض المطبخ' }],
      },
    },
    {
      name: 'out-of-range quantity',
      output: {
        ...valid,
        suggestions: [{ fieldId: 'quantity', value: 500, evidence: 'واحد' }],
        questionId: 'asset',
      },
    },
    {
      name: 'unsupported numeric literal',
      output: {
        ...valid,
        suggestions: [{ fieldId: 'quantity', value: 99, evidence: 'واحد' }],
        questionId: 'asset',
      },
    },
    {
      name: 'invented free text',
      output: {
        ...valid,
        suggestions: [{ fieldId: 'model', value: 'invented model', evidence: 'حوض' }],
      },
    },
    {
      name: 'duplicate proposal',
      output: { ...valid, suggestions: [valid.suggestions[0], valid.suggestions[0]] },
    },
    { name: 'safety question', output: { ...valid, questionId: 'hazard' } },
    { name: 'question also proposed as an answer', output: { ...valid, questionId: 'asset' } },
    {
      name: 'orphaned free question',
      output: { suggestions: [], questionId: null, questionText: 'Invented question' },
    },
    { name: 'unexpected property', output: { ...valid, arbitraryCode: 'execute this' } },
  ])('rejects $name without exposing raw output', async ({ output }) => {
    fetchMock.mockResolvedValue(success(output));
    const result = await new RequestIntakeAiService(config()).suggest(input);
    expect(result).toMatchObject({
      mode: 'guided',
      reason: 'invalid_response',
      suggestions: [],
      questionId: null,
      questionText: null,
    });
  });

  it('never overwrites an explicitly confirmed unknown value', async () => {
    fetchMock.mockResolvedValue(success(valid));
    const result = await new RequestIntakeAiService(config()).suggest({
      ...input,
      answers: { asset: 'unknown' },
    });
    expect(result).toMatchObject({ mode: 'guided', reason: 'invalid_response', suggestions: [] });
  });

  it('sends only validated active nonsafety confirmations, preserving unknown and redacting text contact', async () => {
    fetchMock.mockResolvedValue(
      success({ suggestions: [], questionId: 'quantity', questionText: null }),
    );
    await new RequestIntakeAiService(config()).suggest({
      ...input,
      answers: {
        asset: 'unknown',
        model: 'private@example.com +٤٦٧٠٠١٢٣٤٥٦',
        quantity: -99,
        hazard: 'none',
        hiddenQuestion: 'must not be sent',
      },
    });
    expect(context().confirmedAnswers).toEqual([
      { fieldId: 'asset', label: questions[0]!.label.ar, value: 'unknown' },
      { fieldId: 'model', label: questions[2]!.label.ar, value: '[contact] [contact]' },
    ]);
    expect(context().questions.map((question) => question.id)).toEqual(['quantity']);
    expect(body().input[0]!.content[0]!.text).not.toMatch(
      /private@example|٤٦٧٠٠١٢٣٤٥٦|hiddenQuestion|must not be sent|"hazard"/u,
    );
  });

  it('always supplies the approved question label in the requested language', async () => {
    fetchMock.mockResolvedValue(success(valid));
    const result = await new RequestIntakeAiService(config()).suggest({ ...input, locale: 'en' });
    expect(result.mode).toBe('ai');
    expect(result.questionText).toBe(questions[1]!.label.en);
  });

  it.each([
    'هل يمكنك تشغيل الجهاز للتأكد؟',
    'Can you energise the appliance before answering?',
    'هل توجد رائحة غاز؟',
    'How much are you willing to pay?',
    'كم عدد الأحواض التي تحتاج الخدمة؟',
  ])(
    'never displays provider-authored wording, including paraphrases and unsafe synonyms: %s',
    async (questionText) => {
      fetchMock.mockResolvedValue(success({ ...valid, questionText }));
      const result = await new RequestIntakeAiService(config()).suggest(input);
      expect(result).toMatchObject({
        mode: 'guided',
        reason: 'invalid_response',
        questionText: null,
      });
      expect(JSON.stringify(result)).not.toContain(questionText);
    },
  );

  it.each([
    [1, 'حوض واحد'],
    [2, 'عدد القطع ٢'],
    [2, 'عدد القطع ۲'],
    [3, '3 sinks'],
    [2, 'two sinks'],
    [25.5, 'مساحة ٢٥٫٥ متر'],
  ] as const)('accepts the explicit supported numeric evidence %s / %s', (value, evidence) => {
    expect(intakeNumericEvidenceSupports(value, evidence)).toBe(true);
  });

  it.each([
    [99, 'حوض واحد'],
    [1, 'حوض'],
    [1, 'twenty one items'],
    [10, 'أحد عشر عنصرًا'],
    [1, 'one and one'],
    [1, '-1'],
    [2, '2 rooms and 25 metres'],
    [2, '2-3 sinks'],
    [1000, '1,000 units'],
    [12, 'Model AC-12'],
    [1, 'one and a half'],
  ] as const)('rejects mismatched or ambiguous numeric evidence %s / %s', (value, evidence) => {
    expect(intakeNumericEvidenceSupports(value, evidence)).toBe(false);
  });

  it('permits a supported numeric proposal without accepting or writing it', async () => {
    fetchMock.mockResolvedValue(
      success({
        suggestions: [{ fieldId: 'quantity', value: 1, evidence: 'حوض واحد' }],
        questionId: 'asset',
        questionText: null,
      }),
    );
    const supplied = { ...input, answers: {} };
    const result = await new RequestIntakeAiService(config()).suggest(supplied);
    expect(result).toMatchObject({
      mode: 'ai',
      suggestions: [{ fieldId: 'quantity', value: 1, evidence: 'حوض واحد' }],
    });
    expect(supplied.answers).toEqual({});
  });

  it.each(['incomplete', 'failed', 'in_progress'])(
    'rejects a provider envelope that is %s',
    async (status) => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ status, output: [] }), { status: 200 }),
      );
      expect(await new RequestIntakeAiService(config()).suggest(input)).toMatchObject({
        mode: 'guided',
        reason: 'invalid_response',
      });
    },
  );

  it('does not expose refusal contents as user-facing advice or diagnostic errors', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'completed',
          output: [{ content: [{ type: 'refusal', refusal: 'private provider detail' }] }],
        }),
        { status: 200 },
      ),
    );
    const result = await new RequestIntakeAiService(config()).suggest(input);
    expect(result).toMatchObject({ mode: 'guided', reason: 'invalid_response' });
    expect(JSON.stringify(result)).not.toContain('private provider detail');
  });

  it('bounds the response body before parsing provider output', async () => {
    fetchMock.mockResolvedValue(new Response('x'.repeat(129 * 1024), { status: 200 }));
    expect(await new RequestIntakeAiService(config()).suggest(input)).toMatchObject({
      mode: 'guided',
      reason: 'invalid_response',
    });
  });

  it('uses the guided fallback for HTTP failures without returning the raw body', async () => {
    fetchMock.mockResolvedValue(
      new Response('private rate-limit provider detail', { status: 429 }),
    );
    const result = await new RequestIntakeAiService(config()).suggest(input);
    expect(result).toMatchObject({ mode: 'guided', reason: 'unavailable' });
    expect(JSON.stringify(result)).not.toContain('private rate-limit provider detail');
  });

  it.each([401, 403])(
    'reports provider setup refusal %s without exposing credentials',
    async (status) => {
      fetchMock.mockResolvedValue(new Response('secret provider configuration', { status }));
      const result = await new RequestIntakeAiService(config()).suggest(input);
      expect(result).toMatchObject({ mode: 'guided', reason: 'not_configured' });
      expect(result.message.en).toContain('service team');
      expect(JSON.stringify(result)).not.toMatch(/secret|unit-test-key|OPENAI/u);
    },
  );

  it('distinguishes disabled service from incomplete setup with actionable messages', () => {
    const disabled = new RequestIntakeAiService(
      config({ REQUEST_INTAKE_AI_ENABLED: false }),
    ).availability().result;
    const unconfigured = new RequestIntakeAiService(
      config({ OPENAI_API_KEY: undefined }),
    ).availability().result;
    expect(disabled.message.en).toContain('disabled');
    expect(unconfigured.message.en).toContain('setting up');
    expect(disabled.message).not.toEqual(unconfigured.message);
  });

  it('aborts at the configured timeout and retains a usable guided experience', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        }),
    );
    const pending = new RequestIntakeAiService(config()).suggest(input);
    await jest.advanceTimersByTimeAsync(8000);
    expect(await pending).toMatchObject({ mode: 'guided', reason: 'timeout', suggestions: [] });
  });

  it('does not contact the provider when all eligible questions are answered', async () => {
    const result = await new RequestIntakeAiService(config()).suggest({
      ...input,
      answers: { asset: 'sink', quantity: 1, model: 'unknown' },
    });
    expect(result).toMatchObject({ mode: 'guided', reason: 'not_requested' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
