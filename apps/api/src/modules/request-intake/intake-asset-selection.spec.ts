import {
  INTAKE_SPECIALTIES,
  type IntakeAnswers,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import {
  evaluateIntake,
  getIntakeTemplate,
  type IntakePolicyResult,
} from '@homeservicemarketplace/contracts/intake';

const plumbing = (workType: IntakeWorkType, answers: IntakeAnswers = {}) =>
  evaluateIntake({ specialty: 'plumbing', workType, answers });

function options(result: IntakePolicyResult, id: string) {
  return result.questions
    .find((question) => question.id === id)!
    .options!.map((option) => option.value);
}

describe('guided multi-part selection', () => {
  it('starts on parts, hides retired choices and still renders their saved details', () => {
    const current = plumbing('repair');
    expect(current.questions[0]).toMatchObject({ id: 'asset', kind: 'multi_choice' });
    expect(options(current, 'asset')).not.toContain('sink_toilet');
    expect(options(plumbing('repair', { asset: 'pump' }), 'assetType')).not.toContain('tank');
    const legacy = plumbing('repair', { asset: 'sink_toilet', assetType: 'sink' });
    expect(legacy.answers).toEqual({ asset: ['sink_toilet'], assetType: 'sink' });
    expect(legacy.review.summary.ar).toContain('طلب سابق');
    expect(plumbing('repair', { asset: 'pump', assetType: 'tank' }).answers.assetType).toBe('tank');
  });

  it('combines only applicable observations and names all selected parts in the review', () => {
    const result = plumbing('repair', { asset: ['sink', 'faucet'], symptom: ['blocked', 'leak'] });
    expect(result.answers.asset).toEqual(['faucet', 'sink']);
    expect(options(result, 'symptom')).toEqual(
      expect.arrayContaining(['stiff_handle', 'blocked', 'odor']),
    );
    expect(options(result, 'symptom')).not.toContain('no_hot_water');
    expect(options(result, 'symptom').filter((id) => id === 'leak')).toHaveLength(1);
    expect(result.review.summary.ar).toContain('حنفية أو خلاط، حوض مغسلة أو مطبخ');
    expect(result.review.summary.en).toContain('Tap or mixer, Washbasin or kitchen sink');
    expect(result.evaluation.missingRequiredIds).toContain('leakWhen');
  });

  it.each([
    { asset: ['sink', 'sink'] },
    { asset: ['unknown', 'sink'] },
    { asset: ['lighting', 'sink'] },
  ])('rejects duplicate, conflicting and unrelated options: %j', (answers) => {
    expect(plumbing('repair', answers).evaluation.invalidAnswerIds).toEqual(['asset']);
  });

  it('does not erase saved details for checkbox reordering or a legacy scalar upgrade', () => {
    const base = { specialty: 'plumbing', workType: 'repair' };
    for (const asset of ['sink', ['sink', 'drain']]) {
      const answers = { asset, symptom: ['blocked'], quantity: 2 };
      const next = evaluateIntake(
        {
          ...base,
          answers: {
            ...answers,
            asset: typeof asset === 'string' ? [asset] : [...asset].reverse(),
          },
        },
        { ...base, answers },
      );
      expect(next.answers.quantity).toBe(2);
      expect(next.answers.symptom).toEqual(['blocked']);
      expect(next.invalidatedQuestionIds).toEqual([]);
    }
  });

  it('drops dependent answers and inactive questions after an asset is removed', () => {
    const previous = {
      specialty: 'plumbing',
      workType: 'repair',
      answers: {
        asset: ['faucet', 'sink'],
        assetType: ['kitchen'],
        quantity: 2,
        symptom: ['stiff_handle'],
      },
    };
    const next = evaluateIntake(
      { ...previous, answers: { ...previous.answers, asset: ['sink'] } },
      previous,
    );
    expect(next.answers).toEqual({ asset: ['sink'] });
    expect(options(next, 'symptom')).not.toContain('stiff_handle');
    expect(next.questions.map((question) => question.id)).not.toContain('assetType');
  });

  it('preserves contextual safety when both the part and its type are multiple selections', () => {
    const result = plumbing('repair', {
      asset: ['faucet', 'water_heater'],
      assetType: ['gas', 'kitchen'],
      symptom: ['no_hot_water', 'leak'],
    });
    expect(result.answers.assetType).toEqual(['kitchen', 'gas']);
    expect(result.questions[0]?.id).toBe('hazards');
    expect(options(result, 'hazards')).toEqual([
      'none',
      'gas_smell',
      'water_near_power',
      'unknown',
    ]);
    expect(result.evaluation.canPublish).toBe(false);
  });

  it.each([...INTAKE_SPECIALTIES])(
    'projects distinct and selectable options for every %s action',
    (specialty) => {
      for (const workType of getIntakeTemplate(specialty)!.allowedWorkTypes) {
        const start = evaluateIntake({ specialty, workType });
        const asset = options(start, 'asset').filter(
          (value) => !['unknown', 'other'].includes(value),
        );
        const result = evaluateIntake({ specialty, workType, answers: { asset } });
        expect(result.answers.asset).toEqual(asset);
        for (const question of result.questions.filter((q) => q.kind === 'multi_choice')) {
          const choices = question
            .options!.filter((option) => !option.exclusive)
            .map((option) => option.value);
          expect(new Set(choices).size).toBe(choices.length);
          const selected = evaluateIntake({
            specialty,
            workType,
            answers: { asset, [question.id]: choices },
          });
          expect(selected.evaluation.invalidAnswerIds).toEqual([]);
          expect(selected.answers[question.id]).toEqual(choices);
        }
      }
    },
  );
});

describe('purpose-specific questions', () => {
  it('asks about cleaning goals instead of leak timing or installation preparation', () => {
    const result = plumbing('clean', { asset: ['drain'], symptom: ['leak'], leakWhen: 'always' });
    expect(options(result, 'cleaningGoal')).toContain('drainage');
    expect(options(plumbing('clean', { asset: ['faucet'] }), 'cleaningGoal')).not.toContain(
      'drainage',
    );
    expect(result.answers).toEqual({ asset: ['drain'] });
    expect(result.questions.map((q) => q.id)).not.toContain('installationSite');
    expect(result.questions.map((q) => q.id)).not.toContain('symptom');
  });

  it('supports preventive maintenance and inspection without asserting a fault or buying parts', () => {
    const input = { specialty: 'electrical', answers: { asset: ['fan'], symptom: ['none'] } };
    const inspected = evaluateIntake({ ...input, workType: 'inspect' });
    expect(inspected.evaluation.invalidAnswerIds).toEqual([]);
    const ids = inspected.questions.map((q) => q.id);
    expect(ids).toContain('inspectionGoal');
    expect(ids).not.toContain('materialsProvider');
    expect(ids).not.toContain('faultExtent');
    expect(evaluateIntake({ ...input, workType: 'repair' }).evaluation.invalidAnswerIds).toContain(
      'symptom',
    );
    expect(
      plumbing('maintenance', { asset: ['water_heater'] }).questions.map((q) => q.id),
    ).toContain('lastMaintenance');
    expect(plumbing('maintenance', { asset: ['faucet'] }).questions.map((q) => q.id)).not.toContain(
      'lastMaintenance',
    );
  });

  it('keeps new work, replacement and project planning separate from repair history', () => {
    const ids = (workType: IntakeWorkType, installationSite: string) =>
      plumbing(workType, { asset: ['sink', 'toilet'], installationSite }).questions.map(
        (q) => q.id,
      );
    expect(ids('install', 'new_location')).not.toContain('removalNeeded');
    expect(ids('replace', 'existing_item')).toContain('removalNeeded');
    expect(ids('replace', 'existing_item')).not.toContain('symptomSince');
    expect(ids('project', 'existing_item')).toContain('projectStage');
    expect(ids('repair', 'existing_item')).not.toContain('projectStage');
  });
});
