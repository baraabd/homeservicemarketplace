import { expect, type Page } from '@playwright/test';
import type { IntakeSessionView } from '@homeservicemarketplace/contracts';
import { REAL_API } from './real-api';

/** Complete only the questions projected by the real server. Synthetic fixtures explicitly
 * declare no observed hazards; unknown scope is left for the professional's inspection. */
export async function completeIntakeQuestions(page: Page): Promise<IntakeSessionView> {
  const created = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/me/request-intakes` &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Start guided questions', exact: true }).click();
  const creation = await created;
  expect(creation.status(), await creation.text()).toBe(201);
  let view = (await creation.json()) as IntakeSessionView;
  await page.getByRole('button', { name: 'Show all questions', exact: true }).click();
  for (let attempt = 0; attempt < 30 && !view.evaluation.canPublish; attempt += 1) {
    const id = view.evaluation.missingRequiredIds[0] ?? view.evaluation.invalidAnswerIds[0];
    const question = view.questions.find((item) => item.id === id);
    expect(
      question,
      `a server-projected question must resolve readiness: ${JSON.stringify(view.evaluation)}`,
    ).toBeDefined();
    if (!question) throw new Error('No active question can resolve this fixture');
    const field = page.locator(`fieldset[data-question-id="${question.id}"]`);
    const saved = page.waitForResponse(
      (response) =>
        response.url() === `${REAL_API}/v1/me/request-intakes/${view.id}` &&
        response.request().method() === 'PATCH',
    );
    const noHazard =
      question.group === 'safety'
        ? question.options?.find((option) => option.value === 'none')
        : undefined;
    if (noHazard) {
      await field.getByLabel(noHazard.label.en, { exact: true }).check();
    } else if (question.allowUnknown) {
      await field.getByRole('button', { name: 'I don’t know', exact: true }).click();
    } else if (question.kind === 'single_choice' || question.kind === 'multi_choice') {
      const option = question.options?.find((item) => item.value !== 'unknown');
      if (!option) throw new Error(`Missing fixture option for ${question.id}`);
      await field.getByLabel(option.label.en, { exact: true }).check();
    } else if (question.kind === 'number') {
      await field.getByRole('spinbutton').fill(String(Math.max(1, question.min ?? 1)));
    } else {
      await field.getByRole('textbox').fill('Synthetic fixture scope for an inspection');
    }
    const response = await saved;
    expect(response.status(), await response.text()).toBe(200);
    view = (await response.json()) as IntakeSessionView;
  }
  expect(view.evaluation.canPublish, JSON.stringify(view.evaluation)).toBe(true);
  await expect(page.getByTestId('intake-save-status')).toHaveText('Answers saved');
  await page.getByRole('button', { name: 'Review request description', exact: true }).click();
  await expect(page.getByTestId('intake-review')).toBeVisible();
  const reviewed = page.waitForResponse(
    (response) =>
      response.url() === `${REAL_API}/v1/me/request-intakes/${view.id}/review` &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Confirm description and continue', exact: true }).click();
  const confirmation = await reviewed;
  expect(confirmation.status(), await confirmation.text()).toBe(200);
  return (await confirmation.json()) as IntakeSessionView;
}
