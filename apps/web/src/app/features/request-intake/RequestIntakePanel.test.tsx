import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { IntakeAiResult, IntakeSessionView } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider, useLang } from '../../i18n/LanguageContext';
import { RequestIntakePanel } from './RequestIntakePanel';
import { IntakeReviewCard } from './IntakeReviewCard';
import { useRequestIntake } from './useRequestIntake';
import { INTAKE_TEST_CATALOG, intakeTestView } from './testFixtures';

const ROOT = '/v1/me/request-intakes';
const DESCRIPTION = 'Water is dripping beneath the kitchen sink.';
const DESCRIPTION_LABEL = 'What would you like repaired, and what have you noticed?';
const readyEvaluation: IntakeSessionView['evaluation'] = {
  readiness: 'quote',
  canPublish: true,
  missingRequiredIds: [],
  invalidAnswerIds: [],
  unknownQuestionIds: [],
  reasons: [],
  answeredCount: 1,
  totalRequired: 1,
};

function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <LanguageProvider>{children}</LanguageProvider>
    </QueryClientProvider>
  );
}
function Harness({ showPanel = true }: { showPanel?: boolean }) {
  const { toggleLang } = useLang();
  const intake = useRequestIntake({
    categoryId: 'cat-plumbing',
    categorySlug: 'plumbing',
    enabled: true,
    initialDescription: '',
  });
  const [review, setReview] = useState(false);
  return (
    <>
      <button onClick={toggleLang}>Change language</button>
      {showPanel && (
        <RequestIntakePanel
          controller={intake}
          reviewMode={review}
          onEdit={() => setReview(false)}
        />
      )}
      <button disabled={!intake.canReview} onClick={() => setReview(true)}>
        Review scope
      </button>
      {review && <button onClick={() => void intake.review()}>Confirm scope</button>}
      <output data-testid="reviewed">{String(intake.reviewed)}</output>
    </>
  );
}
function renderIntake() {
  return render(<Harness />, { wrapper: Wrapper });
}
function expandDetails(id: 'intake-notes' | 'intake-options') {
  const disclosure = screen.getByTestId<HTMLDetailsElement>(id);
  if (!disclosure.open) fireEvent.click(disclosure.querySelector('summary')!);
  expect(disclosure).toHaveAttribute('open');
}

function requestAssistance() {
  expandDetails('intake-options');
  fireEvent.click(screen.getByRole('button', { name: 'Help me describe this with AI' }));
}

async function start() {
  fireEvent.click(await screen.findByRole('radio', { name: 'Repair a fault' }));
  expandDetails('intake-notes');
  fireEvent.change(screen.getByLabelText(DESCRIPTION_LABEL), { target: { value: DESCRIPTION } });
  const button = screen.getByRole('button', { name: 'Start guided questions' });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
  await screen.findByRole('radio', { name: 'Under the sink' });
}
function aiResult(overrides: Partial<IntakeAiResult> = {}): IntakeAiResult {
  return {
    mode: 'ai',
    suggestions: [],
    questionId: 'fixture.location',
    questionText: 'Where do you see the leak?',
    message: { en: 'Please confirm what you know.', ar: 'أكد ما تعرفه.' },
    ...overrides,
  };
}
function mockScroll() {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scroll,
  });
  return {
    scroll,
    restore: () => {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', descriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    },
  };
}

let mock: MockAdapter;
beforeEach(() => {
  localStorage.clear();
  mock = new MockAdapter(api);
  mock.onGet(`${ROOT}/templates`).reply(200, INTAKE_TEST_CATALOG);
  mock.onGet(ROOT).reply(200, { items: [] });
  mock.onPost(ROOT).reply(201, intakeTestView());
});
afterEach(() => {
  mock.restore();
});

describe('RequestIntakePanel — server-owned scope and draft persistence', () => {
  function guidedFixture() {
    const base = intakeTestView();
    base.ai.reason = 'disabled';
    base.questions.push({
      id: 'quantity',
      group: 'scope',
      kind: 'number',
      required: true,
      allowUnknown: true,
      label: { en: 'How many items?', ar: 'كم قطعة؟' },
    });
    mock.onPost(ROOT).reply(201, base);
    return base;
  }

  it('uses the newly saved branch and advances only once, without waiting for an assistant', async () => {
    const base = guidedFixture();
    let accept!: (response: [number, IntakeSessionView]) => void;
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve;
        }),
    );
    renderIntake();
    await start();
    const sink = screen.getByRole('radio', { name: 'Under the sink' });
    expect(sink).toHaveAccessibleDescription(/continue automatically/);
    fireEvent.click(sink);
    fireEvent.click(sink);
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(sink).toBeChecked();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    await act(async () =>
      accept([
        200,
        {
          ...base,
          revision: 2,
          answers: { 'fixture.location': 'under_sink' },
          questions: [
            base.questions[0],
            {
              id: 'fixture.pipe',
              group: 'scope',
              kind: 'text',
              required: true,
              allowUnknown: true,
              label: { en: 'Which pipe?', ar: 'أي أنبوب؟' },
            },
            base.questions[1],
          ],
        },
      ]),
    );
    expect(await screen.findByLabelText('Which pipe?')).toBeVisible();
    const position = screen.getByRole('region', { name: 'Question 2 of 3' });
    expect(position).toHaveFocus();
    expect(position).toHaveAccessibleDescription(/Which pipe/);
    expect(screen.queryByRole('spinbutton')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Previous question' }));
    const retained = screen.getByRole('radio', { name: 'Under the sink' });
    expect(retained).toBeChecked();
    fireEvent.click(retained);
    expect(await screen.findByLabelText('Which pipe?')).toBeVisible();
    expect(mock.history.patch).toHaveLength(1);
    expect(mock.history.post.filter((call) => call.url?.endsWith('/assist'))).toHaveLength(0);
  });

  it('keeps the all-questions editor stable and advances on a deliberate single unknown', async () => {
    const base = guidedFixture();
    mock.onPatch(`${ROOT}/intake-owned`).reply((config) => {
      const body = JSON.parse(config.data as string);
      return [200, { ...base, revision: body.expectedRevision + 1, answers: body.answers }];
    });
    renderIntake();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Show all questions' }));
    fireEvent.click(screen.getByRole('radio', { name: 'On the wall' }));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(screen.getByRole('radio', { name: 'On the wall' })).toBeChecked();
    expect(screen.getByRole('spinbutton')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Show one question at a time' }));
    expect(screen.queryByRole('spinbutton')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear answer' }));
    expect(screen.queryByRole('spinbutton')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'I don’t know' }));
    expect(await screen.findByRole('spinbutton')).toBeVisible();
    expect(JSON.parse(mock.history.patch.at(-1)!.data as string)).toMatchObject({
      answers: { 'fixture.location': 'unknown' },
    });
  });

  it('cancels a pending advance if the customer switches to the full editor during save', async () => {
    const base = guidedFixture();
    let accept!: (response: [number, IntakeSessionView]) => void;
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve;
        }),
    );
    renderIntake();
    await start();
    fireEvent.click(screen.getByRole('radio', { name: 'Under the sink' }));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Show all questions' }));
    await act(async () =>
      accept([200, { ...base, revision: 2, answers: { 'fixture.location': 'under_sink' } }]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show one question at a time' }));
    expect(screen.getByRole('radio', { name: 'Under the sink' })).toBeChecked();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('keeps a legacy note removable without rendering an extra question', async () => {
    const base = guidedFixture();
    mock.onPost(ROOT).reply(201, { ...base, answers: { locationDetails: 'Second bathroom' } });
    mock.onPatch(`${ROOT}/intake-owned`).reply(200, { ...base, revision: 2 });
    renderIntake();
    await start();
    expandDetails('intake-options');
    expect(screen.getByText('Second bathroom')).toBeVisible();
    expect(screen.getByText('Question 1 of 2')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Remove note' }));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data as string).answers).toEqual({
      locationDetails: null,
    });
    expect(screen.queryByText('Second bathroom')).toBeNull();
  });

  it('does not request another question after the panel closes while its answer is saving', async () => {
    const base = intakeTestView();
    base.ai.reason = 'not_configured';
    base.questions.push({
      id: 'fixture.duration',
      group: 'scope',
      kind: 'number',
      required: true,
      allowUnknown: true,
      label: { en: 'How many days?', ar: 'كم يومًا؟' },
      min: 1,
      max: 365,
    });
    mock.onPost(ROOT).reply(201, base);
    let acknowledge!: (response: [number, IntakeSessionView]) => void;
    mock.onPatch(`${ROOT}/intake-owned`).reply(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    mock.onPost(`${ROOT}/intake-owned/assist`).reply(200, {
      revision: 2,
      result: aiResult({ questionId: 'fixture.duration' }),
    });
    const view = renderIntake();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'I don’t know' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next question' }));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    // Keep the draft controller alive, as when a parent switches its visible step.
    view.rerender(<Harness showPanel={false} />);
    await act(async () =>
      acknowledge([200, { ...base, revision: 2, answers: { 'fixture.location': 'unknown' } }]),
    );
    expect(mock.history.post.filter((call) => call.url?.endsWith('/assist'))).toHaveLength(0);
  });

  it('prioritizes a relevant unanswered safety question before automatic ordinary assistance', async () => {
    const base = intakeTestView();
    base.questions.push({
      id: 'hazards',
      group: 'safety',
      kind: 'multi_choice',
      required: true,
      allowUnknown: true,
      label: { en: 'Have you noticed sparks?', ar: 'هل لاحظت شررًا؟' },
      options: [
        {
          value: 'none',
          label: { en: 'No signs noticed', ar: 'لم ألاحظ علامات خطر' },
          exclusive: true,
        },
        { value: 'electric_shock', label: { en: 'Sparks', ar: 'شرر' } },
      ],
    });
    mock.onPost(ROOT).reply(201, base);
    mock
      .onPatch(`${ROOT}/intake-owned`)
      .reply(200, { ...base, revision: 2, answers: { hazards: ['none'] } });
    mock.onPost(`${ROOT}/intake-owned/assist`).reply(200, { revision: 2, result: aiResult() });
    renderIntake();
    fireEvent.click(await screen.findByRole('radio', { name: 'Repair a fault' }));
    const begin = screen.getByRole('button', { name: 'Start guided questions' });
    await waitFor(() => expect(begin).not.toBeDisabled());
    fireEvent.click(begin);
    expect(await screen.findByRole('checkbox', { name: 'No signs noticed' })).toBeVisible();
    expect(screen.queryByRole('radio', { name: 'Under the sink' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Next question' })).toBeDisabled();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(mock.history.post.filter((call) => call.url?.endsWith('/assist'))).toHaveLength(0);
    const safetyChoice = screen.getByRole('checkbox', { name: 'No signs noticed' });
    safetyChoice.focus();
    fireEvent.click(safetyChoice);
    expect(safetyChoice).toHaveFocus();
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    const next = screen.getByRole('button', { name: 'Next question' });
    await waitFor(() => expect(next).not.toBeDisabled());
    fireEvent.click(next);
    expect(await screen.findByRole('radio', { name: 'Under the sink' })).toBeVisible();
    expect(
      JSON.parse(mock.history.post.find((call) => call.url?.endsWith('/assist'))!.data as string),
    ).toMatchObject({ expectedRevision: 2 });
  });

  it('continues to unanswered fields when AI chooses the last catalog question first', async () => {
    const base = intakeTestView();
    base.questions.push({
      id: 'fixture.duration',
      group: 'scope',
      kind: 'number',
      required: true,
      allowUnknown: true,
      label: { en: 'How many days?', ar: 'كم يومًا؟' },
      min: 1,
      max: 365,
    });
    mock.onPost(ROOT).reply(201, base);
    mock
      .onPatch(`${ROOT}/intake-owned`)
      .reply(200, { ...base, revision: 2, answers: { 'fixture.duration': 'unknown' } });
    mock.onPost(`${ROOT}/intake-owned/assist`).reply((config) => {
      const { expectedRevision } = JSON.parse(config.data as string);
      return [
        200,
        {
          revision: expectedRevision,
          result: aiResult({
            questionId: expectedRevision === 1 ? 'fixture.duration' : 'fixture.location',
          }),
        },
      ];
    });
    renderIntake();
    await start();
    expect(await screen.findByRole('spinbutton', { name: 'How many days?' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'I don’t know' }));
    const next = screen.getByRole('button', { name: 'Next question' });
    expect(next).not.toBeDisabled();
    fireEvent.click(next);
    expect(await screen.findByRole('radio', { name: 'Under the sink' })).toBeVisible();
    expect(JSON.parse(mock.history.patch[0].data as string)).toMatchObject({
      answers: { 'fixture.duration': 'unknown' },
    });
  });

  it('waits for dependent questions before allowing Next after changing a symptom', async () => {
    const base = intakeTestView({ answers: { asset: 'fan', symptom: ['no_power'] } });
    base.questions = [
      {
        id: 'symptom',
        group: 'scope',
        kind: 'multi_choice',
        label: { en: 'What do you notice?', ar: 'ماذا تلاحظ؟' },
        required: true,
        allowUnknown: true,
        options: [
          { value: 'no_power', label: { en: 'Does not run', ar: 'لا يعمل' } },
          { value: 'other', label: { en: 'Another symptom', ar: 'عرض آخر' } },
        ],
      },
      {
        id: 'quantity',
        group: 'scope',
        kind: 'number',
        label: { en: 'How many fans?', ar: 'كم مروحة؟' },
        required: true,
        allowUnknown: true,
        min: 1,
        max: 100,
      },
    ];
    const asItemView = (source: IntakeSessionView): IntakeSessionView => ({
      ...source,
      workItems: [
        {
          id: 'primary',
          workType: source.workType,
          answers: source.answers,
          questions: source.questions,
          evaluation: source.evaluation,
          review: source.review,
        },
      ],
    });
    mock.onPost(ROOT).reply(201, asItemView(base));
    let acknowledge!: (response: [number, IntakeSessionView]) => void;
    mock.onPatch(`${ROOT}/intake-owned`).reply(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    renderIntake();
    fireEvent.click(await screen.findByRole('radio', { name: 'Repair a fault' }));
    const startButton = screen.getByRole('button', { name: 'Start guided questions' });
    await waitFor(() => expect(startButton).not.toBeDisabled());
    fireEvent.click(startButton);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Another symptom' }));
    expect(screen.getByRole('button', { name: 'Next question' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Another symptom' })).toBeChecked();
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    await act(async () =>
      acknowledge([
        200,
        asItemView({
          ...base,
          revision: 2,
          answers: { asset: 'fan', symptom: ['no_power', 'other'] },
          questions: [
            base.questions[0],
            {
              id: 'symptomDetails',
              group: 'scope',
              kind: 'text',
              label: { en: 'Describe the other symptom', ar: 'صف العرض الآخر' },
              required: true,
              allowUnknown: true,
              maxLength: 200,
            },
            base.questions[1],
          ],
        }),
      ]),
    );
    const next = screen.getByRole('button', { name: 'Next question' });
    await waitFor(() => expect(next).not.toBeDisabled());
    fireEvent.click(next);
    expect(
      await screen.findByRole('textbox', { name: 'Describe the other symptom' }),
    ).toBeVisible();
  });

  it('creates a draft only after the customer explicitly selects a work type', async () => {
    renderIntake();
    const repair = await screen.findByRole('radio', { name: 'Repair a fault' });
    const install = screen.getByRole('radio', { name: 'New installation' });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(repair).not.toBeChecked();
    expect(install).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Start guided questions' })).toBeDisabled();
    fireEvent.click(install);
    expect(install).toBeChecked();
    expect(repair).not.toBeChecked();
    expect(screen.getByTestId('intake-notes')).not.toHaveAttribute('open');
    expect(mock.history.post).toHaveLength(0);
    await start();
    expect(screen.getByTestId('intake-options')).not.toHaveAttribute('open');
    expect(JSON.parse(mock.history.post[0].data as string)).toEqual({
      categoryId: 'cat-plumbing',
      workType: 'repair',
      description: DESCRIPTION,
      answers: {},
    });
    expect(screen.getByRole('button', { name: 'Review scope' })).toBeDisabled();
  });

  it('marks saved only after acknowledgement and serializes edits against acknowledged revisions', async () => {
    let acknowledgeFirst!: (response: [number, IntakeSessionView]) => void;
    let acknowledgeSecond!: (response: [number, IntakeSessionView]) => void;
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
      () =>
        new Promise((resolve) => {
          acknowledgeFirst = resolve;
        }),
    );
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
      () =>
        new Promise((resolve) => {
          acknowledgeSecond = resolve;
        }),
    );
    renderIntake();
    await start();
    fireEvent.click(screen.getByRole('radio', { name: 'Under the sink' }));
    expect(screen.getByTestId('intake-save-status')).not.toHaveTextContent('Answers saved');
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expandDetails('intake-options');
    fireEvent.change(screen.getByLabelText(DESCRIPTION_LABEL), {
      target: { value: 'A newer description kept while saving.' },
    });
    await act(async () => {
      acknowledgeFirst([
        200,
        intakeTestView({
          revision: 2,
          answers: { 'fixture.location': 'under_sink' },
          evaluation: readyEvaluation,
        }),
      ]);
    });
    await waitFor(() => expect(mock.history.patch).toHaveLength(2));
    expect(JSON.parse(mock.history.patch[1].data as string)).toMatchObject({
      expectedRevision: 2,
      description: 'A newer description kept while saving.',
    });
    expect(screen.getByLabelText(DESCRIPTION_LABEL)).toHaveValue(
      'A newer description kept while saving.',
    );
    expect(screen.getByTestId('intake-save-status')).not.toHaveTextContent('Answers saved');
    await act(async () => {
      acknowledgeSecond([
        200,
        intakeTestView({
          revision: 3,
          description: 'A newer description kept while saving.',
          answers: { 'fixture.location': 'under_sink' },
          evaluation: readyEvaluation,
        }),
      ]);
    });
    await waitFor(() =>
      expect(screen.getByTestId('intake-save-status')).toHaveTextContent('Answers saved'),
    );
    expect(screen.getByRole('button', { name: 'Review scope' })).not.toBeDisabled();
  });

  it('honors a server safety hold even when every required answer is present', async () => {
    mock.onPatch(`${ROOT}/intake-owned`).reply(
      200,
      intakeTestView({
        revision: 2,
        answers: { 'fixture.location': 'under_sink' },
        evaluation: {
          ...readyEvaluation,
          readiness: 'safety_hold',
          canPublish: false,
          safetyMessage: {
            en: 'Leave the affected area and contact local emergency help.',
            ar: 'ابتعد عن المكان واتصل بالطوارئ المحلية.',
          },
        },
      }),
    );
    renderIntake();
    await start();
    fireEvent.click(screen.getByRole('radio', { name: 'Under the sink' }));
    await screen.findByText('Leave the affected area and contact local emergency help.');
    expect(screen.getByRole('button', { name: 'Review scope' })).toBeDisabled();
  });

  it('persists an explicit unknown and uses server inspection readiness', async () => {
    mock.onPatch(`${ROOT}/intake-owned`).reply(
      200,
      intakeTestView({
        revision: 2,
        answers: { 'fixture.location': 'unknown' },
        evaluation: {
          ...readyEvaluation,
          readiness: 'inspection',
          unknownQuestionIds: ['fixture.location'],
        },
      }),
    );
    renderIntake();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'I don’t know' }));
    await screen.findByText('This request needs an inspection before a final quote.');
    expect(JSON.parse(mock.history.patch[0].data as string)).toMatchObject({
      answers: { 'fixture.location': 'unknown' },
      expectedRevision: 1,
    });
    expect(screen.getByRole('button', { name: 'Review scope' })).not.toBeDisabled();
  });

  it('never applies an AI proposal until the customer explicitly confirms it', async () => {
    mock.onPost(`${ROOT}/intake-owned/assist`).reply(200, {
      revision: 1,
      result: aiResult({
        suggestions: [
          {
            fieldId: 'fixture.location',
            value: 'under_sink',
            evidence: 'beneath the kitchen sink',
          },
        ],
      }),
    });
    mock.onPatch(`${ROOT}/intake-owned`).reply(
      200,
      intakeTestView({
        revision: 2,
        answers: { 'fixture.location': 'under_sink' },
        evaluation: readyEvaluation,
      }),
    );
    renderIntake();
    await start();
    requestAssistance();
    const confirm = await screen.findByRole('button', { name: 'Confirm this answer' });
    expect(screen.getByRole('radio', { name: 'Under the sink' })).not.toBeChecked();
    expect(mock.history.patch).toHaveLength(0);
    fireEvent.click(confirm);
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data as string)).toMatchObject({
      answers: { 'fixture.location': 'under_sink' },
    });
  });

  it('shows honest guided mode when AI is not configured', async () => {
    mock.onPost(`${ROOT}/intake-owned/assist`).reply(200, {
      revision: 1,
      result: {
        ...intakeTestView().ai,
        reason: 'not_configured',
        message: {
          en: 'AI is not configured. Continue with guided questions.',
          ar: 'الذكاء الاصطناعي غير مهيأ. تابع بالأسئلة الموجهة.',
        },
      },
    });
    renderIntake();
    await start();
    requestAssistance();
    await screen.findByText(/AI is not configured/);
    expect(screen.queryByText('AI assisted suggestions:')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm this answer' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Under the sink' })).not.toBeDisabled();
  });

  it('lists saved drafts without silently resuming or replacing the current form', async () => {
    mock.onGet(ROOT).reply(200, { items: [intakeTestView()] });
    mock
      .onGet(`${ROOT}/intake-owned`)
      .reply(200, intakeTestView({ revision: 4, answers: { 'fixture.location': 'wall' } }));
    renderIntake();
    const resume = await screen.findByRole('button', { name: 'Resume draft' });
    expect(screen.queryByRole('radio', { name: 'On the wall' })).toBeNull();
    expect(mock.history.post).toHaveLength(0);
    expect(mock.history.get.some((item) => item.url === `${ROOT}/intake-owned`)).toBe(false);
    fireEvent.click(resume);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'On the wall' })).toBeChecked());
    expandDetails('intake-options');
    expect(screen.getByLabelText(DESCRIPTION_LABEL)).toHaveValue(DESCRIPTION);
  });

  it('preserves local edits on conflict until an explicit load-latest action', async () => {
    mock.onPatch(`${ROOT}/intake-owned`).reply(409, {
      error: {
        code: 'CONFLICT',
        details: { reason: 'INTAKE_REVISION_CONFLICT', currentRevision: 8 },
      },
    });
    mock
      .onGet(`${ROOT}/intake-owned`)
      .reply(
        200,
        intakeTestView({ revision: 8, description: 'Description saved by the other session.' }),
      );
    renderIntake();
    await start();
    expandDetails('intake-options');
    fireEvent.change(screen.getByLabelText(DESCRIPTION_LABEL), {
      target: { value: 'My unsaved local edit.' },
    });
    const reload = await screen.findByRole('button', {
      name: 'Load latest version (replaces unsaved edits)',
    });
    expect(screen.getByLabelText(DESCRIPTION_LABEL)).toHaveValue('My unsaved local edit.');
    expect(screen.getByRole('button', { name: 'Review scope' })).toBeDisabled();
    fireEvent.click(reload);
    await waitFor(() =>
      expect(screen.getByLabelText(DESCRIPTION_LABEL)).toHaveValue(
        'Description saved by the other session.',
      ),
    );
    expect(screen.getByTestId('intake-save-status')).toHaveTextContent('Answers saved');
  });

  it('keeps entered data and the pending save when switching Arabic and English', async () => {
    mock.onPatch(`${ROOT}/intake-owned`).reply(
      200,
      intakeTestView({
        revision: 2,
        answers: { 'fixture.location': 'under_sink' },
        evaluation: readyEvaluation,
      }),
    );
    renderIntake();
    await start();
    fireEvent.click(screen.getByRole('radio', { name: 'Under the sink' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change language' }));
    expandDetails('intake-options');
    expect(screen.getByTestId('request-intake')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByLabelText('ما الذي تريد إصلاحه؟ وما الأعراض التي لاحظتها؟')).toHaveValue(
      DESCRIPTION,
    );
    expect(screen.getByRole('radio', { name: 'أسفل الحوض' })).toBeChecked();
    await waitFor(() =>
      expect(screen.getByTestId('intake-save-status')).toHaveTextContent('تم حفظ الإجابات'),
    );
  });

  it('blocks progression when the server catalog fails rather than falling back to an unstructured request', async () => {
    mock.onGet(`${ROOT}/templates`).reply(503, {});
    renderIntake();
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Review scope' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Start guided questions' })).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('retries a failed save with the same acknowledged revision and retains the answer', async () => {
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(503, {});
    mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
      200,
      intakeTestView({
        revision: 2,
        answers: { 'fixture.location': 'under_sink' },
        evaluation: readyEvaluation,
      }),
    );
    renderIntake();
    await start();
    fireEvent.click(screen.getByRole('radio', { name: 'Under the sink' }));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('radio', { name: 'Under the sink' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Review scope' })).toBeDisabled();
    fireEvent.click(retry);
    await waitFor(() =>
      expect(screen.getByTestId('intake-save-status')).toHaveTextContent('Answers saved'),
    );
    expect(
      mock.history.patch.map((item) => JSON.parse(item.data as string).expectedRevision),
    ).toEqual([1, 1]);
  });

  it('keeps saved answers usable when AI assistance fails', async () => {
    mock.onPost(`${ROOT}/intake-owned/assist`).reply(503, {});
    renderIntake();
    await start();
    requestAssistance();
    await screen.findByText(/The AI assistant could not be reached/);
    expect(screen.getByRole('radio', { name: 'Under the sink' })).not.toBeDisabled();
    expect(screen.getByTestId('intake-save-status')).toHaveTextContent('Answers saved');
    expect(mock.history.patch).toHaveLength(0);
  });

  it('navigates to the server-approved question selected by AI without inventing fields', async () => {
    const view = intakeTestView();
    view.questions.push({
      id: 'fixture.duration',
      group: 'scope',
      kind: 'single_choice',
      label: { en: 'When did it start?', ar: 'متى بدأ؟' },
      required: false,
      allowUnknown: true,
      options: [{ value: 'today', label: { en: 'Today', ar: 'اليوم' } }],
    });
    mock.onPost(ROOT).reply(201, view);
    mock.onPost(`${ROOT}/intake-owned/assist`).reply(200, {
      revision: 1,
      result: aiResult({ questionId: 'fixture.duration', questionText: 'When did it start?' }),
    });
    renderIntake();
    await start();
    expect(screen.queryByRole('radio', { name: 'Today' })).toBeNull();
    requestAssistance();
    await screen.findByRole('radio', { name: 'Today' });
    expect(screen.queryByRole('radio', { name: 'Under the sink' })).toBeNull();
  });

  it.each(['before', 'after'] as const)(
    'uses the current template language when the user switches %s an English AI response',
    async (when) => {
      let acknowledge!: (response: [number, { revision: number; result: IntakeAiResult }]) => void;
      mock.onPost(`${ROOT}/intake-owned/assist`).reply(
        () =>
          new Promise((resolve) => {
            acknowledge = resolve;
          }),
      );
      renderIntake();
      await start();
      requestAssistance();
      await waitFor(() =>
        expect(mock.history.post.filter((item) => item.url?.endsWith('/assist'))).toHaveLength(1),
      );
      if (when === 'before')
        fireEvent.click(screen.getByRole('button', { name: 'Change language' }));
      await act(async () => {
        acknowledge([200, { revision: 1, result: aiResult() }]);
      });
      if (when === 'after')
        fireEvent.click(screen.getByRole('button', { name: 'Change language' }));
      await screen.findByRole('group', { name: /أين ترى التسرب؟/ });
      expect(screen.getByRole('radio', { name: 'أسفل الحوض' })).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: /Where do you see the leak/ })).toBeNull();
      expect(screen.getByLabelText('ما الذي تريد إصلاحه؟ وما الأعراض التي لاحظتها؟')).toHaveValue(
        DESCRIPTION,
      );
    },
  );

  it('steps integer quantities within the active template limits without prefilling an answer', async () => {
    const view = guidedFixture();
    view.questions = [{ ...view.questions[1], integer: true, min: 2, max: 3 }];
    mock.onPost(ROOT).reply(201, view);
    renderIntake();
    fireEvent.click(await screen.findByRole('radio', { name: 'Repair a fault' }));
    const begin = screen.getByRole('button', { name: 'Start guided questions' });
    await waitFor(() => expect(begin).toBeEnabled());
    fireEvent.click(begin);
    const input = await screen.findByRole('spinbutton');
    const plus = screen.getByRole('button', { name: 'Increase quantity' });
    const minus = screen.getByRole('button', { name: 'Decrease quantity' });
    expect(input).toHaveValue(null);
    expect(minus).toBeDisabled();
    fireEvent.click(plus);
    expect(input).toHaveValue(2);
    expect(minus).toBeDisabled();
    fireEvent.click(plus);
    expect(input).toHaveValue(3);
    expect(plus).toBeDisabled();
    fireEvent.click(minus);
    expect(input).toHaveValue(2);
    fireEvent.click(screen.getByRole('button', { name: 'Clear answer' }));
    expect(input).toHaveValue(null);
  });

  it('goes directly to the chosen answer and keeps other answers through another review', async () => {
    const ready = guidedFixture();
    ready.answers = { 'fixture.location': 'under_sink', quantity: 3 };
    ready.evaluation = { ...readyEvaluation, answeredCount: 2, totalRequired: 2 };
    mock.onPost(ROOT).reply(201, ready);
    mock.onPatch(`${ROOT}/intake-owned`).reply(200, {
      ...ready,
      revision: 2,
      answers: { ...ready.answers, quantity: 4 },
    });
    renderIntake();
    await start();
    const review = screen.getByRole('button', { name: 'Review scope' });
    fireEvent.click(review);
    fireEvent.click(await screen.findByTestId('edit-answer-quantity'));
    const quantity = await screen.findByRole('spinbutton', { name: 'How many items?' });
    expect(quantity).toHaveValue(3);
    expect(screen.queryByTestId('intake-review')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Under the sink' })).toBeNull();
    fireEvent.change(quantity, { target: { value: '4' } });
    expect(review).toBeDisabled();
    await waitFor(() => expect(review).toBeEnabled());
    expect(mock.history.patch).toHaveLength(1);
    expect(JSON.parse(mock.history.patch[0].data as string)).toEqual({
      expectedRevision: 1,
      answers: { quantity: 4 },
    });
    fireEvent.click(review);
    fireEvent.click(await screen.findByTestId('edit-answer-fixture.location'));
    expect(await screen.findByRole('radio', { name: 'Under the sink' })).toBeChecked();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(mock.history.post.some((call) => call.url?.endsWith('/review'))).toBe(false);
  });

  it('opens the full review at its heading so the customer sees what they are approving', async () => {
    const { scroll, restore } = mockScroll();
    try {
      mock.onPost(ROOT).reply(201, intakeTestView({ evaluation: readyEvaluation }));
      renderIntake();
      await start();
      fireEvent.click(screen.getByRole('button', { name: 'Review scope' }));
      const heading = await screen.findByRole('heading', {
        name: 'Check the description professionals will receive',
      });
      expect(heading).toHaveFocus();
      expect(scroll).toHaveBeenLastCalledWith({
        block: 'start',
        inline: 'nearest',
        behavior: 'auto',
      });
      expect(scroll.mock.contexts.at(-1)).toBe(heading);
    } finally {
      restore();
    }
  });

  it('does not steal focus when the compact confirmed description mounts', () => {
    function CompactHarness() {
      const [show, setShow] = useState(false);
      return (
        <>
          <button onClick={() => setShow(true)}>Show confirmed</button>
          {show && <IntakeReviewCard session={intakeTestView()} compact />}
        </>
      );
    }
    render(<CompactHarness />, { wrapper: Wrapper });
    const trigger = screen.getByRole('button', { name: 'Show confirmed' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('heading', { name: 'Confirmed work description' })).toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('focuses and scrolls a new safety hold once without disrupting subsequent answers', async () => {
    const { scroll, restore } = mockScroll();
    try {
      const evaluation = {
        ...readyEvaluation,
        readiness: 'safety_hold' as const,
        canPublish: false,
        safetyMessage: {
          en: 'Stop and seek local emergency help.',
          ar: 'توقف واطلب مساعدة الطوارئ المحلية.',
        },
      };
      mock.onPatch(`${ROOT}/intake-owned`).replyOnce(
        200,
        intakeTestView({
          revision: 2,
          evaluation,
          answers: { 'fixture.location': 'under_sink' },
        }),
      );
      mock
        .onPatch(`${ROOT}/intake-owned`)
        .replyOnce(
          200,
          intakeTestView({ revision: 3, evaluation, answers: { 'fixture.location': 'wall' } }),
        );
      renderIntake();
      await start();
      fireEvent.click(screen.getByRole('radio', { name: 'Under the sink' }));
      const alert = await screen.findByTestId('intake-safety-alert');
      // The DOM can appear before React runs the focus effect.
      await waitFor(() => expect(alert).toHaveFocus());
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts[0]).toBe(alert);
      const next = screen.getByRole('radio', { name: 'On the wall' });
      next.focus();
      fireEvent.click(next);
      await waitFor(() => expect(mock.history.patch).toHaveLength(2));
      await waitFor(() =>
        expect(screen.getByTestId('intake-save-status')).toHaveTextContent('Answers saved'),
      );
      expect(next).toHaveFocus();
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  });

  it('focuses and scrolls conflict recovery once without re-focusing when language changes', async () => {
    const { scroll, restore } = mockScroll();
    try {
      mock.onPatch(`${ROOT}/intake-owned`).reply(409, { error: { code: 'CONFLICT' } });
      renderIntake();
      await start();
      fireEvent.click(screen.getByRole('radio', { name: 'Under the sink' }));
      const alert = await screen.findByTestId('intake-error-alert');
      await waitFor(() => expect(alert).toHaveFocus());
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts[0]).toBe(alert);
      expect(
        screen.getByRole('button', { name: 'Load latest version (replaces unsaved edits)' }),
      ).toBeInTheDocument();
      const toggle = screen.getByRole('button', { name: 'Change language' });
      toggle.focus();
      fireEvent.click(toggle);
      expect(toggle).toHaveFocus();
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  });
});
