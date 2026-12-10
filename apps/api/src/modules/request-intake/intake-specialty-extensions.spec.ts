import { SERVICE_SPECIALTIES } from '@homeservicemarketplace/contracts';
import { normalizeIntakeAnswer } from './intake-policy';
import { EXTENDED_INTAKE_TEMPLATES } from './intake-specialty-extensions';
import { listIntakeTemplates, resolveIntakeQuestion } from './intake-templates';

describe('complete service inventory and detailed specialty questions', () => {
  it('exposes all 22 agreed specialties plus other services and a general request', () => {
    expect(SERVICE_SPECIALTIES).toHaveLength(24);
    expect(new Set(SERVICE_SPECIALTIES.map((entry) => entry.slug)).size).toBe(24);
    expect(listIntakeTemplates().map((entry) => entry.specialty)).toEqual(
      SERVICE_SPECIALTIES.map((entry) => entry.slug),
    );
    expect(EXTENDED_INTAKE_TEMPLATES).toHaveLength(18);
    expect(SERVICE_SPECIALTIES.map((entry) => entry.labelAr)).toEqual(
      expect.arrayContaining([
        'الطاقة الشمسية',
        'التمديدات الصحية',
        'الكهرباء',
        'النجارة',
        'التنجيد وإصلاح الأثاث',
        'البناء',
        'الإكساء والتعهدات',
        'الأجهزة المنزلية',
        'المدافئ',
        'البرادات والمكيفات',
        'الإلكترونيات والأجهزة الطبية',
        'الأنظمة التقنية والمنزل الذكي',
        'الدهان والديكور والأسقف',
        'الأرضيات',
        'جلي وتلميع البلاط',
        'المصاعد',
        'تنظيف المنازل والمحلات',
        'الحدادة والأعمال المعدنية',
        'الزجاج والبلور',
        'الألمنيوم',
        'الصحون واللاقطات',
        'البستنة وتنسيق الحدائق',
        'خدمات أخرى',
        'طلب عام',
      ]),
    );
  });

  it.each([...EXTENDED_INTAKE_TEMPLATES])(
    '$specialty supplies detailed types tied to each selected object',
    (template) => {
      expect(new Set(template.questions.map((question) => question.id)).size).toBe(
        template.questions.length,
      );
      const asset = template.questions.find((question) => question.id === 'asset')!;
      const details = template.questions.find((question) => question.id === 'assetType')!;
      const knownAssets = asset.options!.filter(
        (entry) => !['unknown', 'other'].includes(entry.value),
      );
      expect(knownAssets.length).toBeGreaterThan(1);
      for (const selected of knownAssets) {
        const question = resolveIntakeQuestion(details, template.allowedWorkTypes[0], {
          asset: selected.value,
        });
        expect(details.optionsByAsset?.[selected.value]?.length).toBeGreaterThan(0);
        expect(question.options).toEqual([
          ...details.optionsByAsset![selected.value],
          expect.objectContaining({ value: 'unknown', exclusive: true }),
        ]);
        expect(new Set(question.options!.map((entry) => entry.value)).size).toBe(
          question.options!.length,
        );
        for (const choice of question.options!) {
          expect(choice.label.ar.trim()).not.toBe('');
          expect(choice.label.en.trim()).not.toBe('');
          expect(normalizeIntakeAnswer(question, choice.value).valid).toBe(true);
        }
      }
    },
  );

  it('shows washing-machine observations and rejects an oven-only fault on that item', () => {
    const template = EXTENDED_INTAKE_TEMPLATES.find(
      (entry) => entry.specialty === 'appliance-repair',
    )!;
    const symptoms = template.questions.find((question) => question.id === 'symptom')!;
    const washing = resolveIntakeQuestion(symptoms, 'repair', { asset: 'washing_machine' });
    const oven = resolveIntakeQuestion(symptoms, 'repair', { asset: 'oven' });
    expect(washing.kind).toBe('multi_choice');
    expect(normalizeIntakeAnswer(washing, ['not_draining', 'not_spinning']).valid).toBe(true);
    expect(normalizeIntakeAnswer(washing, ['uneven_heat']).valid).toBe(false);
    expect(normalizeIntakeAnswer(oven, ['uneven_heat']).valid).toBe(true);
    expect(normalizeIntakeAnswer(washing, ['none', 'not_draining']).valid).toBe(false);
  });

  it('keeps the operation in the selected-object question', () => {
    const template = EXTENDED_INTAKE_TEMPLATES.find((entry) => entry.specialty === 'aluminium')!;
    const asset = template.questions.find((question) => question.id === 'asset')!;
    expect(resolveIntakeQuestion(asset, 'repair', {}).label.ar).toBe('ما الذي تريد إصلاحه؟');
    expect(resolveIntakeQuestion(asset, 'install', {}).label.ar).toBe('ما الذي تريد تركيبه؟');
  });
});
