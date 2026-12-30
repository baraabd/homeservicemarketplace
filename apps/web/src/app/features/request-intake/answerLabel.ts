import type { IntakeAnswerValue, IntakeQuestion } from '@homeservicemarketplace/contracts';

/** Local preview for suggestions and answers without a formatted review observation. */
export function answerLabel(
  answer: IntakeAnswerValue,
  question: IntakeQuestion,
  lang: 'ar' | 'en',
  unknown: string,
): string {
  if (answer === 'unknown') return unknown;
  const values = Array.isArray(answer) ? answer : [answer];
  const label = values
    .map(
      (value) =>
        question.options?.find((option) => option.value === value)?.label[lang] ??
        String(value ?? ''),
    )
    .join(lang === 'ar' ? '، ' : ', ');
  return label && question.unit ? `${label} ${question.unit[lang]}` : label;
}
