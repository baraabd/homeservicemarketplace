import { expect, type Page } from '@playwright/test';
import type { IntakeSessionView, IntakeWorkType } from '@homeservicemarketplace/contracts';
import { intakeCopy } from '../src/app/features/request-intake/copy';

type MediaFile = { name: string; mimeType: string; buffer: Buffer };

export async function chooseWorkType(page: Page, workType: IntakeWorkType) {
  await page.locator(`#intake-work-type input[type="radio"][value="${workType}"]`).check();
}

export async function openIntakeSection(page: Page, section: 'intake-notes' | 'intake-options') {
  const details = page.getByTestId(section);
  await expect(details).toBeVisible();
  if (!(await details.evaluate((node: HTMLDetailsElement) => node.open))) {
    await details.locator('summary').first().click();
  }
}

export async function completeMediaStep(page: Page, files: MediaFile[] = []) {
  const next = page.getByTestId('job-wizard-next-location');
  await expect(next).toBeVisible();
  await expect(page.getByTestId('request-intake')).toHaveCount(0);
  await expect(page.getByTestId('job-wizard-locate-me')).toHaveCount(0);
  if (files.length) {
    await page.getByTestId('job-wizard-media-input').setInputFiles(files);
    for (const file of files)
      await expect(page.getByAltText(file.name, { exact: true })).toBeVisible();
  }
  await next.click();
  await expect(page.getByTestId('job-wizard-locate-me')).toBeVisible();
}

/** Complete only the questions projected by the real server. Synthetic fixtures explicitly
 * declare no observed hazards; unknown scope is left for the professional's inspection. */
export async function completeIntakeQuestions(
  page: Page,
  locale: 'en' | 'ar' = 'en',
  files: MediaFile[] = [],
): Promise<IntakeSessionView> {
  const copy = intakeCopy[locale];
  const created = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v1/me/request-intakes' &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: copy.intakeStart, exact: true }).click();
  const creation = await created;
  expect(creation.status(), await creation.text()).toBe(201);
  let view = (await creation.json()) as IntakeSessionView;
  await page.getByRole('button', { name: copy.intakeShowAll, exact: true }).click();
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
        new URL(response.url()).pathname === `/v1/me/request-intakes/${view.id}` &&
        response.request().method() === 'PATCH',
    );
    const noHazard =
      question.group === 'safety'
        ? question.options?.find((option) => option.value === 'none')
        : undefined;
    if (noHazard) {
      await field.getByLabel(noHazard.label[locale], { exact: true }).check();
    } else if (question.allowUnknown) {
      await field.getByRole('button', { name: copy.intakeUnknown, exact: true }).click();
    } else if (question.kind === 'single_choice' || question.kind === 'multi_choice') {
      const option = question.options?.find((item) => item.value !== 'unknown');
      if (!option) throw new Error(`Missing fixture option for ${question.id}`);
      await field.getByLabel(option.label[locale], { exact: true }).check();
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
  await expect(page.getByTestId('intake-save-status')).toHaveText(copy.intakeSaved);
  await page.getByRole('button', { name: copy.intakeReview, exact: true }).click();
  await expect(page.getByTestId('intake-review')).toBeVisible();
  const reviewed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/v1/me/request-intakes/${view.id}/review` &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: copy.intakeReviewConfirm, exact: true }).click();
  const confirmation = await reviewed;
  expect(confirmation.status(), await confirmation.text()).toBe(200);
  await completeMediaStep(page, files);
  return (await confirmation.json()) as IntakeSessionView;
}
