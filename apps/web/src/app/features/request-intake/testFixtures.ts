import type { IntakeCatalogResponse, IntakeSessionView } from '@homeservicemarketplace/contracts';

export const INTAKE_TEST_CATALOG: IntakeCatalogResponse = {
  templates: [
    {
      specialty: 'plumbing',
      version: 'test-v1',
      label: { en: 'Plumbing', ar: 'سباكة' },
      allowedWorkTypes: ['repair', 'install'],
    },
  ],
  workTypeLabels: {
    repair: { en: 'Repair a fault', ar: 'إصلاح عطل' },
    install: { en: 'New installation', ar: 'تركيب جديد' },
    replace: { en: 'Replacement', ar: 'استبدال' },
    maintenance: { en: 'Maintenance', ar: 'صيانة دورية' },
    clean: { en: 'Cleaning', ar: 'تنظيف' },
    inspect: { en: 'Inspection', ar: 'فحص ومعاينة' },
    project: { en: 'Project or full fit-out', ar: 'مشروع أو تجهيز كامل' },
  },
};

export function intakeTestView(overrides: Partial<IntakeSessionView> = {}): IntakeSessionView {
  return {
    id: 'intake-owned',
    revision: 1,
    status: 'DRAFT',
    reviewedRevision: null,
    reviewedAt: null,
    templateVersion: 'test-v1',
    specialty: 'plumbing',
    categoryId: 'cat-plumbing',
    workType: 'repair',
    description: 'Water is dripping beneath the kitchen sink.',
    answers: {},
    questions: [
      {
        id: 'fixture.location',
        group: 'scope',
        kind: 'single_choice',
        required: true,
        allowUnknown: true,
        label: { en: 'Where do you see the leak?', ar: 'أين ترى التسرب؟' },
        options: [
          { value: 'under_sink', label: { en: 'Under the sink', ar: 'أسفل الحوض' } },
          { value: 'wall', label: { en: 'On the wall', ar: 'على الجدار' } },
        ],
      },
    ],
    evaluation: {
      readiness: 'incomplete',
      canPublish: false,
      missingRequiredIds: ['fixture.location'],
      invalidAnswerIds: [],
      unknownQuestionIds: [],
      reasons: [],
      answeredCount: 0,
      totalRequired: 1,
    },
    review: {
      title: { en: 'Repair a kitchen leak', ar: 'إصلاح تسرب المطبخ' },
      summary: {
        en: 'Customer reports a leak beneath the kitchen sink.',
        ar: 'أبلغ العميل عن تسرب أسفل حوض المطبخ.',
      },
      observations: [],
      unknowns: [],
      requiresInspection: false,
      disclaimer: {
        en: 'A professional confirms the fault during the visit.',
        ar: 'يؤكد المهني سبب العطل عند المعاينة.',
      },
    },
    ai: {
      mode: 'guided',
      suggestions: [],
      questionId: null,
      questionText: null,
      reason: 'not_requested',
      message: {
        en: 'Answer the guided questions to describe the work.',
        ar: 'أجب عن الأسئلة الموجهة لوصف العمل.',
      },
    },
    createdAt: '2026-12-06T10:00:00.000Z',
    updatedAt: '2026-12-06T10:00:00.000Z',
    submittedRequestId: null,
    ...overrides,
  };
}
