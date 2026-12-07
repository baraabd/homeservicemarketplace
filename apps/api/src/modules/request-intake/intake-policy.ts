import {
  INTAKE_WORK_TYPE_LABELS,
  type IntakeAnswers,
  type IntakeAnswerValue,
  type IntakeEvaluation,
  type IntakeEvaluationReason,
  type IntakeLocalizedText,
  type IntakeQuestion,
  type IntakeReview,
  type IntakeSpecialty,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';

import {
  allIntakeQuestionIds,
  getIntakeTemplate,
  publicIntakeQuestion,
  questionApplies,
  type IntakeQuestionRule,
} from './intake-templates';

export { getIntakeTemplate, listIntakeTemplates } from './intake-templates';

export class IntakePolicyError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'IntakePolicyError';
  }
}

export interface IntakePolicyInput {
  specialty: string;
  workType: string;
  description?: unknown;
  answers?: unknown;
}

export interface IntakePolicyResult {
  templateVersion: string;
  specialty: IntakeSpecialty;
  workType: IntakeWorkType;
  description: string;
  answers: IntakeAnswers;
  questions: IntakeQuestion[];
  evaluation: IntakeEvaluation;
  review: IntakeReview;
  invalidatedQuestionIds: string[];
}

export const INTAKE_SAFETY_MESSAGE: IntakeLocalizedText = {
  ar: 'توجد إشارة إلى خطر فوري. ابتعد عن الخطر، ولا تفتح المعدات أو تختبرها. تواصل من مكان آمن مع خدمة الطوارئ المحلية أو الجهة المختصة. الطلب العادي في المنصة لا يضمن استجابة للطوارئ.',
  en: 'An immediate danger has been reported. Move away from danger and do not open or test equipment. From a safe place, contact local emergency services or the responsible specialist service. A regular marketplace request does not guarantee emergency response.',
};

const unknownLabel: IntakeLocalizedText = {
  ar: 'لا أعرف؛ يحتاج تأكيد المهني',
  en: 'Unknown; the professional needs to confirm',
};

function parseAnswers(input: unknown): IntakeAnswers {
  if (input === undefined) return {};
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input))
  ) {
    throw new IntakePolicyError('INVALID_INTAKE_ANSWERS', 'Answers must be a plain object.');
  }
  const entries = Object.entries(input);
  if (entries.length > 64) {
    throw new IntakePolicyError('INVALID_INTAKE_ANSWERS', 'Too many answer fields.');
  }
  const allowedIds = allIntakeQuestionIds();
  const answers: IntakeAnswers = {};
  for (const [id, value] of entries) {
    if (!allowedIds.has(id)) {
      throw new IntakePolicyError('INVALID_INTAKE_ANSWERS', 'Unsupported answer field.', {
        questionId: id,
      });
    }
    if (value === null || value === undefined || value === '') continue;
    if (typeof value === 'string' && value.length <= 2000) {
      if (value.trim()) answers[id] = value.trim();
      continue;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      answers[id] = value;
      continue;
    }
    if (
      Array.isArray(value) &&
      value.length <= 16 &&
      value.every((part) => typeof part === 'string' && part.length <= 120)
    ) {
      if (value.length) answers[id] = value.map((part) => part.trim());
      continue;
    }
    throw new IntakePolicyError('INVALID_INTAKE_ANSWERS', 'Unsupported answer value.', {
      questionId: id,
    });
  }
  return answers;
}

/** Normalize against the server-owned question. AI proposals use the same boundary. */
export function normalizeIntakeAnswer(
  question: IntakeQuestion,
  value: unknown,
): { valid: boolean; value?: IntakeAnswerValue } {
  if (value === null || value === undefined || value === '') return { valid: false };
  if (value === 'unknown') return question.allowUnknown ? { valid: true, value } : { valid: false };
  if (question.kind === 'number') {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      (question.min !== undefined && value < question.min) ||
      (question.max !== undefined && value > question.max) ||
      (question.integer && !Number.isInteger(value))
    )
      return { valid: false };
    return { valid: true, value };
  }
  if (question.kind === 'text') {
    return typeof value === 'string' &&
      value.trim().length > 0 &&
      value.trim().length <= (question.maxLength ?? 500)
      ? { valid: true, value: value.trim() }
      : { valid: false };
  }
  const options = question.options ?? [];
  const validValues = options.map((entry) => entry.value);
  if (question.kind === 'single_choice') {
    return typeof value === 'string' && validValues.includes(value)
      ? { valid: true, value }
      : { valid: false };
  }
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((part) => typeof part === 'string' && validValues.includes(part)) ||
    new Set(value).size !== value.length ||
    (!question.allowUnknown && value.includes('unknown')) ||
    (value.length > 1 && options.some((entry) => entry.exclusive && value.includes(entry.value)))
  )
    return { valid: false };
  return {
    valid: true,
    value: [...value].sort((a, b) => validValues.indexOf(a) - validValues.indexOf(b)),
  };
}

const isUnknown = (value: IntakeAnswerValue | undefined): boolean =>
  value === 'unknown' || (Array.isArray(value) && value.includes('unknown'));
const answerEquals = (
  a: IntakeAnswerValue | undefined,
  b: IntakeAnswerValue | undefined,
): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Conservative screening supplements the explicit checklist; it is not diagnosis. */
export function descriptionReportsDanger(description: string): boolean {
  const normalized = description
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670]/gu, '')
    .toLowerCase();
  const terms =
    /\b(?:smoke|smoking|fire|sparks?|electric shock|gas leak|gas smell)\b|دخان|حريق|شرر|صعق|(?:رائحة|ريحة)\s+(?:ال)?غاز|تسرب\s+(?:ال)?غاز/gu;
  for (const match of normalized.matchAll(terms)) {
    const before = normalized.slice(Math.max(0, match.index - 40), match.index);
    const after = normalized.slice(match.index + match[0].length);
    const equipmentName =
      (/^(?:smoke|fire)$/u.test(match[0]) &&
        /^\s+(?:alarm|detector|extinguisher|sprinkler)\b/u.test(after)) ||
      (/^(?:دخان|حريق)$/u.test(match[0]) &&
        /(?:حساس|كاشف|إنذار|انذار|طفاية|طفايات)\s+(?:ال)?$/u.test(before));
    if (equipmentName) continue;
    const negated =
      /(?:لا(?:\s+(?:يوجد|توجد)(?:\s+(?:أي|اي))?)?|بدون|ليس\s+هناك|ما\s*في|no(?:\s+(?:visible|signs?\s+of))?|without|not)\s*$/u.test(
        before,
      );
    if (!negated) return true;
  }
  return false;
}

function invalidateChangedBranches(
  rules: readonly IntakeQuestionRule[],
  input: IntakePolicyInput,
  answers: IntakeAnswers,
  previous?: IntakePolicyInput,
): string[] {
  if (!previous) return [];
  const oldAnswers = parseAnswers(previous.answers);
  const invalidated = new Set<string>();
  const changed = new Set<string>();
  const oldTemplate = getIntakeTemplate(previous.specialty);
  const allRules = [...(oldTemplate?.questions ?? []), ...rules];
  const clear = (id: string): void => {
    if (Object.hasOwn(answers, id)) {
      delete answers[id];
      invalidated.add(id);
    }
    changed.add(id);
  };
  if (previous.specialty !== input.specialty) {
    for (const rule of allRules) if (rule.group === 'scope') clear(rule.id);
  } else if (previous.workType !== input.workType) {
    for (const rule of allRules) {
      if (
        rule.workTypes &&
        (Object.hasOwn(oldAnswers, rule.id) ||
          !rule.workTypes.includes(input.workType as IntakeWorkType))
      )
        clear(rule.id);
    }
  }
  for (const rule of allRules) {
    if (!answerEquals(oldAnswers[rule.id], answers[rule.id])) changed.add(rule.id);
  }
  let affected = true;
  while (affected) {
    affected = false;
    for (const rule of allRules) {
      // Explicitly changed child answers are fresh confirmations. Carried answers
      // are cleared transitively when their parent scope changed.
      if (!changed.has(rule.id) && rule.dependsOn?.some((parent) => changed.has(parent))) {
        clear(rule.id);
        affected = true;
      }
    }
  }
  return [...invalidated];
}

function displayAnswer(question: IntakeQuestion, value: IntakeAnswerValue): IntakeLocalizedText {
  if (isUnknown(value)) return { ...unknownLabel };
  if (question.options) {
    const values = Array.isArray(value) ? value : [value];
    const selected = question.options.filter((entry) => values.includes(entry.value));
    return {
      ar: selected.map((entry) => entry.label.ar).join('، '),
      en: selected.map((entry) => entry.label.en).join(', '),
    };
  }
  return {
    ar: `${String(value)}${question.unit ? ` ${question.unit.ar}` : ''}`,
    en: `${String(value)}${question.unit ? ` ${question.unit.en}` : ''}`,
  };
}

/** Pure server policy: accepts no client readiness, diagnosis, or generated fields. */
export function evaluateIntake(
  input: IntakePolicyInput,
  previous?: IntakePolicyInput,
): IntakePolicyResult {
  const template = getIntakeTemplate(input.specialty);
  if (!template)
    throw new IntakePolicyError('UNSUPPORTED_INTAKE_SPECIALTY', 'Unsupported intake specialty.');
  if (!template.allowedWorkTypes.includes(input.workType as IntakeWorkType)) {
    throw new IntakePolicyError(
      'UNSUPPORTED_INTAKE_WORK_TYPE',
      'Unsupported work type for this specialty.',
    );
  }
  const workType = input.workType as IntakeWorkType;
  if (input.description !== undefined && typeof input.description !== 'string') {
    throw new IntakePolicyError('INVALID_INTAKE_DESCRIPTION', 'Description must be text.');
  }
  const description = (input.description ?? '').trim();
  if (description.length > 2000)
    throw new IntakePolicyError('INVALID_INTAKE_DESCRIPTION', 'Description is too long.');
  const rawAnswers = parseAnswers(input.answers);
  const invalidated = new Set(
    invalidateChangedBranches(template.questions, input, rawAnswers, previous),
  );
  const answers: IntakeAnswers = {};
  const activeRules: IntakeQuestionRule[] = [];
  const invalidAnswerIds: string[] = [];
  for (const rule of template.questions) {
    if (!questionApplies(rule, workType, answers)) {
      if (Object.hasOwn(rawAnswers, rule.id)) invalidated.add(rule.id);
      continue;
    }
    activeRules.push(rule);
    if (rawAnswers[rule.id] === undefined) continue;
    const normalized = normalizeIntakeAnswer(rule, rawAnswers[rule.id]);
    if (normalized.valid && normalized.value !== undefined) answers[rule.id] = normalized.value;
    else invalidAnswerIds.push(rule.id);
  }
  const activeIds = new Set(activeRules.map((rule) => rule.id));
  for (const id of Object.keys(rawAnswers)) if (!activeIds.has(id)) invalidated.add(id);
  const questions = activeRules.map(publicIntakeQuestion);
  const missingRequiredIds = questions
    .filter((question) => question.required && answers[question.id] === undefined)
    .map((question) => question.id);
  const unknownQuestionIds = questions
    .filter((question) => isUnknown(answers[question.id]))
    .map((question) => question.id);
  const reasons: IntakeEvaluationReason[] = [
    ...invalidAnswerIds.map((questionId) => ({
      code: 'INVALID_ANSWER',
      questionId,
      message: {
        ar: 'يرجى اختيار قيمة صالحة لهذا السؤال.',
        en: 'Choose a valid value for this question.',
      },
    })),
    ...[...invalidated].map((questionId) => ({
      code: 'DEPENDENT_ANSWER_RESET',
      questionId,
      message: {
        ar: 'تغير نطاق العمل؛ يرجى تأكيد التفاصيل المرتبطة به.',
        en: 'The scope changed; confirm the related details again.',
      },
    })),
  ];
  const dangerValues = new Set([
    'smoke_or_fire',
    'electric_shock',
    'gas_smell',
    'water_near_power',
    'unstable_structure',
  ]);
  const reportedHazards = Array.isArray(rawAnswers.hazards)
    ? rawAnswers.hazards
    : [rawAnswers.hazards];
  // Invalid mixed selections must never normalize away an explicit danger sign.
  const observedDanger = reportedHazards.some(
    (value) => typeof value === 'string' && dangerValues.has(value),
  );
  const safetyHold =
    observedDanger || descriptionReportsDanger(description) || answers.urgency === 'emergency';
  if (safetyHold) reasons.push({ code: 'IMMEDIATE_DANGER', message: { ...INTAKE_SAFETY_MESSAGE } });
  const inspectionRules = activeRules.filter((rule) => {
    const value = answers[rule.id];
    return (
      (rule.inspectionWhenUnknown && isUnknown(value)) ||
      (typeof value === 'string' &&
        (rule.inspectionValues?.includes(value) || (rule.group === 'scope' && value === 'other')))
    );
  });
  const scopeNeedsInspection =
    workType === 'inspect' ||
    workType === 'project' ||
    inspectionRules.length > 0 ||
    (typeof answers.area === 'number' && answers.area > 500);
  if (scopeNeedsInspection)
    reasons.push({
      code: 'PROFESSIONAL_INSPECTION',
      message: {
        ar: 'يحتاج نطاق العمل أو بعض تفاصيله تأكيد المهني قبل اعتماد التنفيذ أو السعر النهائي.',
        en: 'The scope or some details need professional confirmation before final work or pricing is agreed.',
      },
    });
  const incomplete = missingRequiredIds.length > 0 || invalidAnswerIds.length > 0;
  const evaluation: IntakeEvaluation = {
    readiness: safetyHold
      ? 'safety_hold'
      : incomplete
        ? 'incomplete'
        : scopeNeedsInspection
          ? 'inspection'
          : 'quote',
    canPublish: !incomplete && !safetyHold,
    missingRequiredIds,
    invalidAnswerIds,
    unknownQuestionIds,
    reasons,
    answeredCount: questions.filter(
      (question) => question.required && answers[question.id] !== undefined,
    ).length,
    totalRequired: questions.filter((question) => question.required).length,
    ...(safetyHold ? { safetyMessage: { ...INTAKE_SAFETY_MESSAGE } } : {}),
  };
  const observations = questions
    .filter((question) => answers[question.id] !== undefined)
    .map((question) => ({
      questionId: question.id,
      label: { ...question.label },
      value: displayAnswer(question, answers[question.id]!),
    }));
  const workLabel = INTAKE_WORK_TYPE_LABELS[workType];
  const title = {
    ar: `${workLabel.ar} — ${template.label.ar}`,
    en: `${workLabel.en} — ${template.label.en}`,
  };
  const review: IntakeReview = {
    title,
    summary: {
      ar: [
        title.ar,
        scopeNeedsInspection
          ? 'يلزم تأكيد التفاصيل بمعاينة المهني قبل اعتماد التنفيذ أو السعر.'
          : '',
        ...observations.map((observation) => `${observation.label.ar} ${observation.value.ar}`),
        description ? `وصف العميل: ${description}` : '',
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 2000),
      en: [
        title.en,
        scopeNeedsInspection
          ? 'Professional assessment is needed before final work or pricing is agreed.'
          : '',
        ...observations.map((observation) => `${observation.label.en} ${observation.value.en}`),
        description ? `Customer description: ${description}` : '',
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 2000),
    },
    observations,
    unknowns: questions
      .filter((question) => unknownQuestionIds.includes(question.id))
      .map((question) => ({ ...question.label })),
    requiresInspection: scopeNeedsInspection || safetyHold,
    disclaimer: {
      ar: 'هذا توصيف لما أفاد به العميل، وليس تشخيصًا نهائيًا. يحدد المهني سبب العطل والقطع والقياسات والتكلفة بعد التحقق وموافقة العميل.',
      en: 'This records the customer’s observations, not a final diagnosis. The professional confirms the cause, parts, measurements, and cost with the customer before work.',
    },
  };
  return {
    templateVersion: template.version,
    specialty: template.specialty,
    workType,
    description,
    answers,
    questions,
    evaluation,
    review,
    invalidatedQuestionIds: [...invalidated],
  };
}
