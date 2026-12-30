import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { IntakeQuestion, IntakeWorkItemView } from '@homeservicemarketplace/contracts';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { IntakeReviewCard } from './IntakeReviewCard';
import { intakeTestView } from './testFixtures';

it('lists the acknowledged questions in order, distinguishes skipped and unknown, and retains the exact summary', () => {
  const session = intakeTestView({
    answers: { 'fixture.location': 'under_sink', quantity: 'unknown' },
  });
  session.questions.push(
    {
      id: 'notes',
      group: 'scope',
      kind: 'text',
      label: { en: 'Any details?', ar: 'هل لديك تفاصيل؟' },
      required: false,
      allowUnknown: false,
    },
    {
      id: 'quantity',
      group: 'scope',
      kind: 'number',
      label: { en: 'How many?', ar: 'كم العدد؟' },
      required: true,
      allowUnknown: true,
    },
  );
  const edit = vi.fn();
  render(<IntakeReviewCard session={session} onEditAnswer={edit} />);
  expect(screen.getAllByRole('definition').map((entry) => entry.textContent)).toEqual([
    'Under the sink',
    'Skipped',
    'I don’t know',
  ]);
  fireEvent.click(screen.getByRole('button', { name: /Edit answer.*Any details/ }));
  expect(edit).toHaveBeenCalledWith('notes', undefined);
  fireEvent.click(screen.getByText('Full description'));
  expect(screen.getByText(session.review.summary.en)).toBeVisible();
  expect(screen.getByText(session.description)).toBeVisible();
});

it('shows shared answers once and sends edits to the correct work item in Arabic', () => {
  const session = intakeTestView();
  const question = session.questions[0]!;
  const shared: IntakeQuestion = {
    ...question,
    id: 'urgency',
    group: 'urgency',
    label: { ar: 'متى تحتاج الخدمة؟', en: 'When?' },
  };
  session.questions.push(shared);
  session.review.observations = [
    { questionId: shared.id, label: shared.label, value: { ar: 'غداً', en: 'Tomorrow' } },
  ];
  session.workItems = ['first', 'second'].map(
    (id): IntakeWorkItemView => ({
      id,
      questions: session.questions,
      answers: { [question.id]: id === 'first' ? 'wall' : 'under_sink' },
      workType: session.workType,
      evaluation: session.evaluation,
      review: { ...session.review, observations: [] },
    }),
  );
  session.review.workItems = session.workItems.map(({ id, workType, review }) => ({
    ...review,
    id,
    workType,
  }));
  const edit = vi.fn();
  render(
    <LanguageProvider fallback="ar">
      <IntakeReviewCard session={session} onEditAnswer={edit} />
    </LanguageProvider>,
  );
  expect(screen.getByText('غداً')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /تعديل الإجابة.*متى تحتاج الخدمة/ }));
  expect(edit).toHaveBeenCalledWith('urgency', 'first');
  const second = within(screen.getByTestId('intake-review-item-2'));
  expect(second.getByText('أسفل الحوض')).toBeVisible();
  const editLocation = second.getByTestId('edit-answer-fixture.location');
  expect(editLocation).toHaveAccessibleName(/تعديل الإجابة.*البند.*أين ترى التسرب/);
  fireEvent.click(editLocation);
  expect(edit).toHaveBeenLastCalledWith('fixture.location', 'second');
});

it('keeps the confirmed scope read-only even with an edit callback', () => {
  const session = intakeTestView();
  render(<IntakeReviewCard session={session} compact onEditAnswer={vi.fn()} />);
  expect(screen.getByText(session.review.summary.en)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});

it('prefers server wording and keeps legacy observations visible without dead edit links', () => {
  const session = intakeTestView({ answers: { 'fixture.location': 'wall' } });
  session.review.observations = [
    {
      questionId: 'fixture.location',
      label: session.questions[0]!.label,
      value: { en: 'Wall by the door', ar: 'الجدار بجانب الباب' },
    },
    {
      questionId: 'locationDetails',
      label: { en: 'Saved work area note', ar: 'ملاحظة محفوظة عن مكان العمل' },
      value: { en: 'Second bathroom', ar: 'الحمام الثاني' },
    },
  ];
  render(<IntakeReviewCard session={session} onEditAnswer={vi.fn()} />);
  expect(screen.getByText('Wall by the door')).toBeVisible();
  expect(screen.getByText('Second bathroom')).toBeVisible();
  expect(screen.queryByTestId('edit-answer-locationDetails')).toBeNull();
});
