import {
  INTAKE_SPECIALTIES,
  type IntakeAnswers,
  type IntakeWorkItemInput,
} from '@homeservicemarketplace/contracts';
import {
  evaluateIntake,
  getIntakeTemplate,
  IntakePolicyError,
  type IntakePolicyInput,
} from '@homeservicemarketplace/contracts/intake';

const shared: IntakeAnswers = { hazards: ['none'], propertyType: 'apartment', urgency: 'regular' };
const fan: IntakeWorkItemInput = {
  id: 'fan-bedroom',
  workType: 'repair',
  answers: {
    asset: 'fan',
    assetType: 'ceiling',
    quantity: 1,
    workArea: ['bedroom'],
    locationDetails: 'Main bedroom',
    symptom: ['no_power', 'noise'],
    symptomSince: 'days',
    symptomFrequency: 'constant',
    faultExtent: 'one_item',
    materialsProvider: 'provider',
  },
};
const lights: IntakeWorkItemInput = {
  id: 'lights-living',
  workType: 'install',
  answers: {
    asset: 'lighting',
    assetType: 'spotlights',
    quantity: 4,
    workArea: ['living_room', 'entrance'],
    existingConnections: 'ready',
    installationSite: 'prepared_location',
    materialsProvider: 'customer',
  },
};
const scope = (items: IntakeWorkItemInput[] = [fan, lights]): IntakePolicyInput => ({
  specialty: 'electrical',
  workType: 'repair',
  answers: shared,
  description: 'Repair the bedroom fan and install four lights.',
  workItems: structuredClone(items),
});

describe('independently scoped work items', () => {
  it('keeps repair fan and install lights associated with their quantities, places and observations', () => {
    const result = evaluateIntake(scope());
    expect(result.evaluation.readiness).toBe('quote');
    expect(result.evaluation.canPublish).toBe(true);
    expect(result.workItems).toHaveLength(2);
    expect(result.workItems[0]!.answers).toMatchObject({
      asset: ['fan'],
      quantity: 1,
      workArea: ['bedroom'],
      symptom: ['no_power', 'noise'],
    });
    expect(result.workItems[1]!.answers).toMatchObject({
      asset: ['lighting'],
      quantity: 4,
      workArea: ['living_room', 'entrance'],
    });
    expect(result.workItems[1]!.answers.symptom).toBeUndefined();
    expect(
      result.review.workItems![0]!.observations.find(
        (observation) => observation.questionId === 'quantity',
      )!.value.en,
    ).toBe('1');
    expect(
      result.review.workItems![1]!.observations.find(
        (observation) => observation.questionId === 'quantity',
      )!.value.en,
    ).toBe('4');
    expect(result.review.summary.en).toContain('Item 1: Repair a fault');
    expect(result.review.summary.en).toContain('Item 2: New installation');
    expect(result.review.summary.en).toContain('Bedroom');
    expect(result.review.summary.en).toContain('Living room');
    expect(result.review.summary.en).toContain('Spotlight'.toLowerCase());
  });

  it('preserves a saved location note without asking for it again or counting it in progress', () => {
    const resumed = evaluateIntake(scope(), scope());
    const fresh = structuredClone(fan);
    delete fresh.answers.locationDetails;
    const current = evaluateIntake(scope([fresh, lights]));
    expect(resumed.questions).toEqual(current.questions);
    expect(resumed.evaluation).toEqual(current.evaluation);
    for (const item of resumed.workItems) {
      expect(item.questions.some(({ id }) => id === 'locationDetails')).toBe(false);
      expect(item.questions.some(({ id }) => id === 'workArea')).toBe(true);
    }
    expect(resumed.review.summary.en).toContain('Main bedroom');
    expect(resumed.review.summary.ar).not.toContain('حدد الغرفة أو الموضع');
    expect(current.review.summary.en).not.toContain('Work area note');
  });

  it('drops empty legacy location answers and enforces the original limit on saved notes', () => {
    const previous = structuredClone(fan);
    previous.answers.locationDetails = 'unknown';
    expect(evaluateIntake(scope([previous])).answers.locationDetails).toBeUndefined();
    previous.answers.locationDetails = 'a'.repeat(201);
    expect(evaluateIntake(scope([previous])).evaluation.invalidAnswerIds).toContain(
      'locationDetails',
    );
  });

  it('uses the action wording and device-specific symptoms without unrelated light questions for a fan', () => {
    const result = evaluateIntake(scope());
    const repaired = result.workItems[0]!;
    const installed = result.workItems[1]!;
    expect(repaired.questions.find((q) => q.id === 'asset')!.label.ar).toBe('ما الذي تريد إصلاحه؟');
    expect(installed.questions.find((q) => q.id === 'asset')!.label.ar).toBe(
      'ما الذي تريد تركيبه؟',
    );
    expect(
      repaired.questions.find((q) => q.id === 'symptom')!.options!.map((option) => option.value),
    ).toContain('slow');
    expect(
      repaired.questions.find((q) => q.id === 'symptom')!.options!.map((option) => option.value),
    ).not.toContain('flickering');
    expect(installed.questions.some((q) => q.id === 'symptom')).toBe(false);
    expect(repaired.questions.find((q) => q.id === 'workArea')!.kind).toBe('multi_choice');
  });

  it('requires the detailed asset type and rejects an observation belonging to another device', () => {
    const item = structuredClone(fan);
    delete item.answers.assetType;
    item.answers.symptom = ['flickering'];
    const result = evaluateIntake(scope([item]));
    expect(result.evaluation.canPublish).toBe(false);
    expect(result.evaluation.missingRequiredIds).toContain('assetType');
    expect(result.evaluation.invalidAnswerIds).toContain('symptom');
  });

  it('changing one action clears its obsolete answers and retains the other work item', () => {
    const previous = scope();
    const updatedItems = structuredClone(previous.workItems) as IntakeWorkItemInput[];
    updatedItems[0]!.workType = 'install';
    const result = evaluateIntake({ ...previous, workItems: updatedItems }, previous);
    expect(result.workItems[0]!.answers.symptom).toBeUndefined();
    expect(result.workItems[0]!.answers.faultExtent).toBeUndefined();
    expect(result.workItems[0]!.evaluation.missingRequiredIds).toContain('existingConnections');
    expect(result.workItems[1]!.answers).toEqual(evaluateIntake(previous).workItems[1]!.answers);
    expect(result.evaluation.missingRequiredIds).toContain('fan-bedroom.existingConnections');
  });

  it('preserves every structured fact in the professional description for long multi-item scopes', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      ...structuredClone(lights),
      id: `lights-${i}`,
      answers: { ...lights.answers, locationDetails: `Place ${i + 1} ${'a'.repeat(150)}` },
    }));
    const result = evaluateIntake(scope(items));
    expect(result.evaluation.canPublish).toBe(true);
    expect(result.review.summary.en.length).toBeGreaterThan(2000);
    expect(result.review.summary.en).toContain('Item 12:');
    expect(result.review.summary.en).toContain('Place 12');
    expect(result.review.workItems).toHaveLength(12);
  });

  it('cannot hide a danger report in an item note or override shared danger with an item answer', () => {
    const unsafe = structuredClone(fan);
    unsafe.answers.locationDetails = 'Smoke and sparks near the ceiling fan';
    expect(evaluateIntake(scope([unsafe, lights])).evaluation.readiness).toBe('safety_hold');
    expect(() =>
      evaluateIntake(scope([{ ...fan, answers: { ...fan.answers, hazards: ['none'] } }])),
    ).toThrow(IntakePolicyError);
    expect(
      evaluateIntake({ ...scope(), answers: { ...shared, hazards: ['smoke_or_fire'] } }).evaluation
        .canPublish,
    ).toBe(false);
  });

  it.each(
    [
      [],
      [fan, fan],
      Array.from({ length: 13 }, (_, i) => ({ ...fan, id: `item-${i}` })),
      [{ ...fan, id: '__proto__' }],
      [{ ...fan, madeUp: true }],
    ].map((workItems) => ({ workItems })),
  )('rejects invalid full replacement collections', ({ workItems }) => {
    expect(() => evaluateIntake({ ...scope(), workItems })).toThrow(IntakePolicyError);
  });

  it('branches on any selected symptom and removes leakage follow-up only after leak is deselected', () => {
    const previous: IntakePolicyInput = {
      specialty: 'plumbing',
      workType: 'repair',
      answers: {
        ...shared,
        workArea: ['kitchen'],
        asset: 'faucet',
        assetType: 'kitchen',
        quantity: 1,
        symptom: ['leak', 'low_pressure'],
        leakWhen: 'during_use',
        symptomSince: 'days',
        symptomFrequency: 'constant',
        materialsProvider: 'provider',
      },
    };
    const leaking = evaluateIntake(previous);
    expect(leaking.questions.some((q) => q.id === 'leakWhen')).toBe(true);
    const changed = evaluateIntake(
      {
        ...previous,
        answers: { ...(previous.answers as IntakeAnswers), symptom: ['low_pressure'] },
      },
      previous,
    );
    expect(changed.questions.some((q) => q.id === 'leakWhen')).toBe(false);
    expect(changed.answers.leakWhen).toBeUndefined();
  });

  it('asks refrigerator-specific details without AC room sizing or outdoor-unit questions', () => {
    const result = evaluateIntake({
      specialty: 'ac-repair',
      workType: 'install',
      answers: {
        ...shared,
        installationSite: 'prepared_location',
        asset: 'fridge',
        assetType: 'two_door',
        quantity: 1,
        workArea: ['kitchen'],
        materialsProvider: 'customer',
      },
    });
    expect(result.evaluation.canPublish).toBe(true);
    expect(
      result.questions.some((question) => ['roomSize', 'outdoorAccess'].includes(question.id)),
    ).toBe(false);
    expect(
      result.questions
        .find((question) => question.id === 'assetType')!
        .options!.some((option) => option.value === 'two_door'),
    ).toBe(true);
  });

  it('does not truncate the customer narrative after structured single-item facts', () => {
    const description = `${'a'.repeat(1980)} customer-tail`;
    const result = evaluateIntake({ ...scope([lights]), description });
    expect(result.review.summary.en.endsWith('customer-tail')).toBe(true);
    expect(result.review.summary.ar.endsWith('customer-tail')).toBe(true);
    expect(result.review.summary.en.length).toBeGreaterThan(2000);
  });

  it('counts shared fields and reports shared unknowns once across multiple items', () => {
    const result = evaluateIntake({ ...scope(), answers: { ...shared, propertyType: 'unknown' } });
    const propertyLabel = result.questions.find((question) => question.id === 'propertyType')!.label
      .en;
    expect(result.review.unknowns.filter((unknown) => unknown.en === propertyLabel)).toHaveLength(
      1,
    );
    expect(
      result.review.workItems!.every((item) =>
        item.unknowns.every((unknown) => unknown.en !== propertyLabel),
      ),
    ).toBe(true);
    const count =
      result.questions.filter(
        (question) =>
          question.required && ['hazards', 'propertyType', 'urgency'].includes(question.id),
      ).length +
      result.workItems.reduce(
        (sum, item) =>
          sum +
          item.questions.filter(
            (question) =>
              question.required && !['hazards', 'propertyType', 'urgency'].includes(question.id),
          ).length,
        0,
      );
    expect(result.evaluation.totalRequired).toBe(count);
    expect(result.evaluation.answeredCount).toBe(count);
  });

  it('upgrades legacy scalar locations and symptoms to selections without losing their meaning', () => {
    const result = evaluateIntake({
      specialty: 'electrical',
      workType: 'repair',
      answers: { ...shared, ...fan.answers, workArea: 'bedroom', symptom: 'noise' },
    });
    expect(result.answers.workArea).toEqual(['bedroom']);
    expect(result.answers.symptom).toEqual(['noise']);
    expect(result.workItems[0]!.id).toBe('primary');
  });

  it.each([...INTAKE_SPECIALTIES])(
    'offers a complete, explicitly uncertain inspection path for %s',
    (specialty) => {
      const template = getIntakeTemplate(specialty)!;
      expect(template).not.toBeNull();
      for (const workType of template.allowedWorkTypes) {
        let result = evaluateIntake({ specialty, workType, answers: shared });
        for (let pass = 0; pass < 6 && !result.evaluation.canPublish; pass++) {
          const answers = { ...result.answers };
          for (const id of result.evaluation.missingRequiredIds) {
            const question = result.questions.find((q) => q.id === id)!;
            answers[id] = question.allowUnknown
              ? 'unknown'
              : question.kind === 'number'
                ? (question.min ?? 1)
                : question.kind === 'multi_choice'
                  ? [question.options![0]!.value]
                  : (question.options?.[0]?.value ?? 'Customer observation');
          }
          result = evaluateIntake({ specialty, workType, answers });
        }
        expect(result.evaluation.canPublish).toBe(true);
        expect(result.evaluation.invalidAnswerIds).toEqual([]);
      }
    },
  );
});
