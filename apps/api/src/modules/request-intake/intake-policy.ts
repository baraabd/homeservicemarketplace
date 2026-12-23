import {
  INTAKE_WORK_TYPE_LABELS,
  INTAKE_MAX_WORK_ITEMS,
  INTAKE_SHARED_QUESTION_IDS,
  type IntakeWorkItemInput,
  type IntakeWorkItemView,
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
  resolveIntakeQuestion,
  questionApplies,
  type IntakeQuestionRule,
} from './intake-templates';

import {
  contextualHazardQuestion,
  descriptionReportsDanger,
  INTAKE_DANGER_VALUES,
} from './intake-safety';

export { getIntakeTemplate, listIntakeTemplates } from './intake-templates';
export { descriptionReportsDanger } from './intake-safety';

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
  workItems?: unknown;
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
  workItems: IntakeWorkItemView[];
}

export const INTAKE_SAFETY_MESSAGE: IntakeLocalizedText = {
  ar: 'توجد إشارة إلى خطر فوري. ابتعد عن الخطر، ولا تفتح المعدات أو تختبرها. تواصل من مكان آمن مع خدمة الطوارئ المحلية أو الجهة المختصة. الطلب العادي في المنصة لا يضمن استجابة للطوارئ.',
  en: 'An immediate danger has been reported. Move away from danger and do not open or test equipment. From a safe place, contact local emergency services or the responsible specialist service. A regular marketplace request does not guarantee emergency response.',
};

const unknownLabel: IntakeLocalizedText = {
  ar: 'لا أعرف؛ يحتاج تأكيد المهني',
  en: 'Unknown; the professional needs to confirm',
};

// Old drafts and clients can still carry a per-item note. Validate and screen it
// for danger like other observations, without offering it as an intake question.
const legacyLocationNote: IntakeQuestionRule = {
  id: 'locationDetails',
  group: 'property',
  kind: 'text',
  required: false,
  allowUnknown: true,
  label: { ar: 'ملاحظة عن مكان العمل', en: 'Work area note' },
  maxLength: 200,
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (
    prototype === null ||
    (Object.getPrototypeOf(prototype) === null &&
      Object.prototype.toString.call(value) === '[object Object]')
  );
}

function parseAnswers(input: unknown): IntakeAnswers {
  if (input === undefined) return {};
  if (!isPlainRecord(input)) {
    throw new IntakePolicyError('INVALID_INTAKE_ANSWERS', 'Answers must be a plain object.');
  }
  const entries = Object.entries(input);
  if (entries.length > 64) {
    throw new IntakePolicyError('INVALID_INTAKE_ANSWERS', 'Too many answer fields.');
  }
  const allowedIds = allIntakeQuestionIds();
  const answers: IntakeAnswers = {};
  for (const [id, value] of entries) {
    if (id === legacyLocationNote.id && value === 'unknown') continue;
    if (id !== legacyLocationNote.id && !allowedIds.has(id)) {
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
      // A union of several fixtures' details can exceed a single item's choices.
      value.length <= (id === 'assetType' || id === 'symptom' ? 64 : 16) &&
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
  // Older drafts used a scalar for assets, places and symptoms. Normalize these
  // observations into the multi-choice contract without dropping saved answers.
  if (question.kind === 'multi_choice' && typeof value === 'string') value = [value];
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
  if (value[0] === 'unknown') return { valid: true, value: 'unknown' };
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
): boolean => {
  if (a === b) return true;
  if (!Array.isArray(a) && !Array.isArray(b)) return false;
  // Existing scalar drafts and reordered checkbox selections describe the
  // same scope. Do not clear their saved descendants on an unrelated edit.
  const left = Array.isArray(a) ? a : [a];
  const right = Array.isArray(b) ? b : [b];
  return left.length === right.length && left.every((part) => right.includes(part));
};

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

/** Publication retains the full confirmed scope and bounded customer narrative. */
function scopeSummary(
  locale: 'ar' | 'en',
  title: IntakeLocalizedText,
  inspection: boolean,
  observations: IntakeReview['observations'],
  description: string,
): string {
  const facts = [
    title[locale],
    ...(inspection
      ? [
          locale === 'ar'
            ? 'يلزم تأكيد التفاصيل بمعاينة المهني قبل اعتماد التنفيذ أو السعر.'
            : 'Professional assessment is needed before final work or pricing is agreed.',
        ]
      : []),
    ...observations.map(
      (observation) => `${observation.label[locale]} ${observation.value[locale]}`,
    ),
  ].join('\n');
  const narrative = description
    ? `${locale === 'ar' ? 'وصف العميل' : 'Customer description'}: ${description}`
    : '';
  return narrative ? `${facts}\n${narrative}` : facts;
}

/** Pure server policy: accepts no client readiness, diagnosis, or generated fields. */
function evaluateSingleIntake(
  input: IntakePolicyInput,
  previous?: IntakePolicyInput,
  sharedHazardRule?: IntakeQuestionRule,
): Omit<IntakePolicyResult, 'workItems'> {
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
  const definitions = Object.hasOwn(rawAnswers, legacyLocationNote.id)
    ? [...template.questions, legacyLocationNote]
    : template.questions;
  for (const definition of definitions) {
    // Safety is selected from validated, active observations after scope evaluation.
    if (definition.id === 'hazards') continue;
    const rule = resolveIntakeQuestion(definition, workType, answers, rawAnswers[definition.id]);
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
  const observationText = [
    description,
    ...activeRules.filter((rule) => rule.kind === 'text').map((rule) => answers[rule.id] ?? ''),
  ].join('\n');
  const hazardDefinition = template.questions.find((rule) => rule.id === 'hazards');
  const hazardRule =
    sharedHazardRule ??
    (hazardDefinition
      ? contextualHazardQuestion(
          hazardDefinition,
          template.specialty,
          workType,
          observationText,
          answers,
          rawAnswers.hazards,
        )
      : null);
  if (hazardRule) {
    activeRules.unshift(hazardRule);
    if (rawAnswers.hazards !== undefined) {
      const normalized = normalizeIntakeAnswer(hazardRule, rawAnswers.hazards);
      if (normalized.valid && normalized.value !== undefined) answers.hazards = normalized.value;
      else invalidAnswerIds.push('hazards');
    }
  }
  const activeIds = new Set(activeRules.map((rule) => rule.id));
  for (const id of Object.keys(rawAnswers)) if (!activeIds.has(id)) invalidated.add(id);
  const questions = activeRules
    .filter((rule) => rule.id !== legacyLocationNote.id)
    .map(publicIntakeQuestion);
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
  const reportedHazards = Array.isArray(rawAnswers.hazards)
    ? rawAnswers.hazards
    : [rawAnswers.hazards];
  // Invalid mixed selections must never normalize away an explicit danger sign.
  const observedDanger = reportedHazards.some(
    (value) => typeof value === 'string' && INTAKE_DANGER_VALUES.has(value),
  );
  const safetyHold =
    observedDanger || descriptionReportsDanger(observationText) || answers.urgency === 'emergency';
  if (safetyHold) reasons.push({ code: 'IMMEDIATE_DANGER', message: { ...INTAKE_SAFETY_MESSAGE } });
  const inspectionRules = activeRules.filter((rule) => {
    const value = answers[rule.id];
    return (
      (rule.inspectionWhenUnknown && isUnknown(value)) ||
      (Array.isArray(value) ? value : [value]).some(
        (part) =>
          typeof part === 'string' &&
          (rule.inspectionValues?.includes(part) || (rule.group === 'scope' && part === 'other')),
      )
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
  const observations = activeRules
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
      ar: scopeSummary('ar', title, scopeNeedsInspection, observations, description),
      en: scopeSummary('en', title, scopeNeedsInspection, observations, description),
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

const sharedQuestionIds = new Set<string>(INTAKE_SHARED_QUESTION_IDS);
export function intakeItemAnswers(answers: IntakeAnswers): IntakeAnswers {
  return Object.fromEntries(Object.entries(answers).filter(([id]) => !sharedQuestionIds.has(id)));
}

/** Full replacement is bounded and identifies every item independently. */
export function parseIntakeWorkItems(value: unknown): IntakeWorkItemInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > INTAKE_MAX_WORK_ITEMS) {
    throw new IntakePolicyError(
      'INVALID_INTAKE_WORK_ITEMS',
      'Provide between one and twelve work items.',
    );
  }
  const ids = new Set<string>();
  const items = value.map((part): IntakeWorkItemInput => {
    if (!isPlainRecord(part)) {
      throw new IntakePolicyError('INVALID_INTAKE_WORK_ITEMS', 'A work item must be an object.');
    }
    const item = part as Record<string, unknown>;
    if (
      !['id', 'workType', 'answers'].every((key) => Object.hasOwn(item, key)) ||
      Object.keys(item).some((key) => !['id', 'workType', 'answers'].includes(key)) ||
      typeof item.id !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(item.id) ||
      ids.has(item.id) ||
      typeof item.workType !== 'string'
    ) {
      throw new IntakePolicyError(
        'INVALID_INTAKE_WORK_ITEMS',
        'A work item has an invalid or repeated identity.',
      );
    }
    ids.add(item.id);
    const answers = parseAnswers(item.answers);
    // Shared danger/property/urgency confirmations cannot be overridden by an item.
    if (Object.keys(answers).some((key) => sharedQuestionIds.has(key))) {
      throw new IntakePolicyError(
        'INVALID_INTAKE_WORK_ITEMS',
        'Shared answers belong to the request.',
      );
    }
    return { id: item.id, workType: item.workType as IntakeWorkType, answers };
  });
  if (JSON.stringify(items).length > 128_000) {
    throw new IntakePolicyError('INVALID_INTAKE_WORK_ITEMS', 'Work item answers are too large.');
  }
  return items;
}

/** Each action, device, location and set of observations stays attached to its item. */
export function evaluateIntake(
  input: IntakePolicyInput,
  previous?: IntakePolicyInput,
): IntakePolicyResult {
  const sharedAnswers = Object.fromEntries(
    Object.entries(parseAnswers(input.answers)).filter(([id]) => sharedQuestionIds.has(id)),
  );
  const items =
    input.workItems === undefined
      ? [
          {
            id: 'primary',
            workType: input.workType as IntakeWorkType,
            answers: intakeItemAnswers(parseAnswers(input.answers)),
          },
        ]
      : parseIntakeWorkItems(input.workItems);
  const oldItems =
    previous?.workItems === undefined
      ? previous
        ? [
            {
              id: 'primary',
              workType: previous.workType as IntakeWorkType,
              answers: intakeItemAnswers(parseAnswers(previous.answers)),
            },
          ]
        : []
      : parseIntakeWorkItems(previous.workItems);
  const previousShared = previous
    ? Object.fromEntries(
        Object.entries(parseAnswers(previous.answers)).filter(([id]) => sharedQuestionIds.has(id)),
      )
    : {};
  const evaluateItem = (item: IntakeWorkItemInput, sharedHazardRule?: IntakeQuestionRule) => {
    const prior = oldItems.find((old) => old.id === item.id);
    return evaluateSingleIntake(
      {
        specialty: input.specialty,
        workType: item.workType,
        description: input.description,
        answers: { ...item.answers, ...sharedAnswers },
      },
      previous && prior
        ? {
            specialty: previous.specialty,
            workType: prior.workType,
            description: previous.description,
            answers: { ...prior.answers, ...previousShared },
          }
        : undefined,
      sharedHazardRule,
    );
  };
  let results = items.map((item) => evaluateItem(item));
  const applicableHazards = results.flatMap((result) =>
    result.questions.filter((question) => question.id === 'hazards'),
  );
  let sharedHazardRule: IntakeQuestionRule | undefined;
  if (results.length > 1 && applicableHazards.length) {
    // A request-level safety confirmation covers every item. The first item may
    // be a safe installation while a later repair is the one requiring it.
    const definition = getIntakeTemplate(input.specialty)!.questions.find(
      (question) => question.id === 'hazards',
    )!;
    const values = new Set(
      applicableHazards.flatMap(
        (question) => question.options?.map((option) => option.value) ?? [],
      ),
    );
    sharedHazardRule = {
      ...definition,
      options: definition.options?.filter((option) => values.has(option.value)),
    };
    results = items.map((item) => evaluateItem(item, sharedHazardRule));
  }
  const confirmedHazards = results[0]!.answers.hazards;
  const nonDangerConfirmation =
    confirmedHazards !== undefined &&
    (Array.isArray(confirmedHazards) ? confirmedHazards : [confirmedHazards]).every(
      (value) => value === 'none' || value === 'unknown',
    );
  if (previous && nonDangerConfirmation) {
    const previousQuestions = evaluateIntake(previous).questions;
    const previousHazards = new Set(
      previousQuestions
        .find((question) => question.id === 'hazards')
        ?.options?.map((option) => option.value) ?? [],
    );
    const hasNewDangerOptions = applicableHazards.some((question) =>
      question.options?.some(
        (option) => INTAKE_DANGER_VALUES.has(option.value) && !previousHazards.has(option.value),
      ),
    );
    if (hasNewDangerOptions) {
      // A negative/unknown answer cannot confirm a danger that was not previously
      // presented. Even an identical answer included in the scope-changing PATCH
      // must be reconfirmed against the new question in a subsequent revision.
      // Affirmative reports are never cleared and keep their publication hold.
      delete sharedAnswers.hazards;
      results = items.map((item) => evaluateItem(item, sharedHazardRule));
      for (const result of results) {
        result.invalidatedQuestionIds = [...new Set([...result.invalidatedQuestionIds, 'hazards'])];
        result.evaluation.reasons.push({
          code: 'DEPENDENT_ANSWER_RESET',
          questionId: 'hazards',
          message: {
            ar: 'تغيرت علامات الخطر المرتبطة بالعمل؛ يرجى تأكيد الملاحظات الحالية.',
            en: 'The relevant danger signs changed; confirm the current observations.',
          },
        });
      }
    }
  }
  const first = results[0]!;
  const workItems: IntakeWorkItemView[] = results.map((result, index) => ({
    id: items[index]!.id,
    workType: result.workType,
    answers: intakeItemAnswers(result.answers),
    questions: result.questions,
    evaluation: result.evaluation,
    review: result.review,
  }));
  const itemReviews = workItems.map((item) => ({
    id: item.id,
    workType: item.workType,
    title: item.review.title,
    summary: item.review.summary,
    observations: item.review.observations.filter(
      (observation) => !sharedQuestionIds.has(observation.questionId),
    ),
    unknowns: item.questions
      .filter(
        (question) =>
          !sharedQuestionIds.has(question.id) &&
          item.evaluation.unknownQuestionIds.includes(question.id),
      )
      .map((question) => ({ ...question.label })),
    requiresInspection: item.review.requiresInspection,
  }));
  if (results.length === 1)
    return { ...first, workItems, review: { ...first.review, workItems: itemReviews } };
  const prefixed = (index: number, id: string): string =>
    sharedQuestionIds.has(id) ? id : `${items[index]!.id}.${id}`;
  const collectIds = (field: 'missingRequiredIds' | 'invalidAnswerIds' | 'unknownQuestionIds') => [
    ...new Set(
      results.flatMap((result, index) => result.evaluation[field].map((id) => prefixed(index, id))),
    ),
  ];
  const safetyHold = results.some((result) => result.evaluation.readiness === 'safety_hold');
  const incomplete = results.some(
    (result) =>
      result.evaluation.missingRequiredIds.length || result.evaluation.invalidAnswerIds.length,
  );
  const inspection = results.some((result) => result.review.requiresInspection);
  const uniqueRequired = results.flatMap((result, index) =>
    result.questions
      .filter(
        (question) => question.required && (!sharedQuestionIds.has(question.id) || index === 0),
      )
      .map((question) => ({
        question,
        answer: result.answers[question.id],
      })),
  );
  const evaluation: IntakeEvaluation = {
    readiness: safetyHold
      ? 'safety_hold'
      : incomplete
        ? 'incomplete'
        : inspection
          ? 'inspection'
          : 'quote',
    canPublish: !incomplete && !safetyHold,
    missingRequiredIds: collectIds('missingRequiredIds'),
    invalidAnswerIds: collectIds('invalidAnswerIds'),
    unknownQuestionIds: collectIds('unknownQuestionIds'),
    reasons: results.flatMap((result, index) =>
      result.evaluation.reasons.map((reason) => ({
        ...reason,
        ...(reason.questionId ? { questionId: prefixed(index, reason.questionId) } : {}),
      })),
    ),
    answeredCount: uniqueRequired.filter(({ answer }) => answer !== undefined).length,
    totalRequired: uniqueRequired.length,
    ...(safetyHold ? { safetyMessage: { ...INTAKE_SAFETY_MESSAGE } } : {}),
  };
  const template = getIntakeTemplate(input.specialty)!;
  const title = {
    ar: `${template.label.ar} — عدد الأعمال: ${items.length}`,
    en: `${template.label.en} — ${items.length} work items`,
  };
  const sharedObservations = first.review.observations.filter((observation) =>
    sharedQuestionIds.has(observation.questionId),
  );
  const observations = [
    ...sharedObservations,
    ...itemReviews.flatMap((item, index) =>
      item.observations.map((observation) => ({
        questionId: `${item.id}.${observation.questionId}`,
        label: {
          ar: `العمل ${index + 1} — ${observation.label.ar}`,
          en: `Item ${index + 1} — ${observation.label.en}`,
        },
        value: observation.value,
      })),
    ),
  ];
  const summaryFor = (locale: 'ar' | 'en'): string =>
    [
      title[locale],
      ...(inspection
        ? [
            locale === 'ar'
              ? 'يلزم تأكيد التفاصيل بمعاينة المهني قبل اعتماد التنفيذ أو السعر.'
              : 'Professional assessment is needed before final work or pricing is agreed.',
          ]
        : []),
      ...sharedObservations.map(
        (observation) => `${observation.label[locale]} ${observation.value[locale]}`,
      ),
      ...itemReviews.map((item, index) =>
        [
          `${locale === 'ar' ? 'العمل' : 'Item'} ${index + 1}: ${item.title[locale]}`,
          ...item.observations.map(
            (observation) => `${observation.label[locale]} ${observation.value[locale]}`,
          ),
        ].join('\n'),
      ),
      ...(first.description
        ? [`${locale === 'ar' ? 'وصف العميل' : 'Customer description'}: ${first.description}`]
        : []),
    ].join('\n');
  return {
    ...first,
    workItems,
    evaluation,
    invalidatedQuestionIds: results.flatMap((result, index) =>
      result.invalidatedQuestionIds.map((id) => prefixed(index, id)),
    ),
    review: {
      ...first.review,
      title,
      summary: { ar: summaryFor('ar'), en: summaryFor('en') },
      observations,
      workItems: itemReviews,
      requiresInspection: inspection,
      unknowns: [
        ...first.questions
          .filter(
            (question) =>
              sharedQuestionIds.has(question.id) &&
              first.evaluation.unknownQuestionIds.includes(question.id),
          )
          .map((question) => ({ ...question.label })),
        ...itemReviews.flatMap((item, index) =>
          item.unknowns.map((label) => ({
            ar: `العمل ${index + 1} — ${label.ar}`,
            en: `Item ${index + 1} — ${label.en}`,
          })),
        ),
      ],
    },
  };
}
