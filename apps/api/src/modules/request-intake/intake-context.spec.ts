import type {
  IntakeAnswers,
  IntakeSpecialty,
  IntakeWorkItemInput,
  IntakeWorkType,
} from '@homeservicemarketplace/contracts';

import {
  descriptionReportsDanger,
  evaluateIntake,
  type IntakePolicyInput,
} from '@homeservicemarketplace/contracts/intake';

const shared: IntakeAnswers = { propertyType: 'apartment', urgency: 'regular' };
const ordinary: IntakeAnswers = {
  workArea: ['room'],
  quantity: 1,
  materialsProvider: 'provider',
};
const questionIds = (input: IntakePolicyInput) =>
  evaluateIntake(input).questions.map((question) => question.id);
const hazardValues = (input: IntakePolicyInput) =>
  evaluateIntake(input)
    .questions.find((question) => question.id === 'hazards')
    ?.options?.map((option) => option.value);

describe('contextual safety questions', () => {
  it.each<{ specialty: IntakeSpecialty; workType: IntakeWorkType; answers: IntakeAnswers }>([
    {
      specialty: 'carpentry',
      workType: 'install',
      answers: { asset: 'furniture', assetType: 'flat_pack' },
    },
    {
      specialty: 'carpentry',
      workType: 'repair',
      answers: { asset: 'door', assetType: 'interior', symptom: ['not_closing'] },
    },
    {
      specialty: 'cleaning',
      workType: 'clean',
      answers: { asset: 'property', cleaningLevel: 'regular' },
    },
    {
      specialty: 'general',
      workType: 'project',
      answers: { asset: 'moving_items', assetType: 'same_floor' },
    },
    {
      specialty: 'general',
      workType: 'install',
      answers: { asset: 'assembly', assetType: 'flat_pack' },
    },
    {
      specialty: 'electrical',
      workType: 'install',
      answers: { asset: 'lighting', assetType: 'spotlights' },
    },
    {
      specialty: 'electrical',
      workType: 'repair',
      answers: { asset: 'doorbell', symptom: ['low_volume'] },
    },
    {
      specialty: 'appliance-repair',
      workType: 'repair',
      answers: { asset: 'washing_machine', symptom: ['not_spinning'] },
    },
    { specialty: 'plumbing', workType: 'repair', answers: { asset: 'faucet', symptom: ['leak'] } },
  ])(
    'does not ask $specialty / $workType about unrelated dangers',
    ({ specialty, workType, answers }) => {
      const result = evaluateIntake({
        specialty,
        workType,
        answers: { ...shared, ...ordinary, ...answers },
      });
      expect(result.questions.some((question) => question.group === 'safety')).toBe(false);
      expect(result.evaluation.missingRequiredIds).not.toContain('hazards');
      expect(result.evaluation.reasons.some((reason) => reason.code === 'IMMEDIATE_DANGER')).toBe(
        false,
      );
      expect(result.evaluation.safetyMessage).toBeUndefined();
    },
  );

  it('only presents electrical observations after a relevant repair symptom has been confirmed', () => {
    const input: IntakePolicyInput = {
      specialty: 'electrical',
      workType: 'repair',
      answers: { asset: 'outlet', assetType: 'wall_socket' },
    };
    expect(hazardValues(input)).toBeUndefined();
    const result = evaluateIntake({
      ...input,
      answers: { ...(input.answers as IntakeAnswers), symptom: ['breaker_trips'] },
    });
    expect(
      result.questions
        .find((question) => question.id === 'hazards')!
        .options!.map((option) => option.value),
    ).toEqual(['none', 'smoke_or_fire', 'electric_shock', 'unknown']);
    expect(result.evaluation.missingRequiredIds).toContain('hazards');
    expect(result.evaluation.readiness).toBe('incomplete');
    expect(result.evaluation.safetyMessage).toBeUndefined();
  });

  it('uses the specific appliance and symptom instead of a generic all-danger checklist', () => {
    expect(
      hazardValues({
        specialty: 'appliance-repair',
        workType: 'repair',
        answers: { asset: 'washing_machine', symptom: ['leak'] },
      }),
    ).toEqual(['none', 'water_near_power', 'unknown']);
    expect(
      hazardValues({
        specialty: 'appliance-repair',
        workType: 'repair',
        answers: { asset: 'oven', assetType: 'gas_oven', symptom: ['not_heating'] },
      }),
    ).toEqual(['none', 'gas_smell', 'unknown']);
    expect(
      hazardValues({
        specialty: 'appliance-repair',
        workType: 'repair',
        answers: { asset: 'oven', assetType: 'electric_oven', symptom: ['not_heating'] },
      }),
    ).toBeUndefined();
    expect(
      hazardValues({
        specialty: 'elevators',
        workType: 'repair',
        answers: { asset: 'passenger', symptom: ['stopped'] },
      }),
    ).toEqual(['none', 'unknown', 'person_trapped']);
  });

  it('does not let invalid or inactive symptoms trigger a danger question', () => {
    expect(
      hazardValues({
        specialty: 'electrical',
        workType: 'repair',
        answers: { asset: 'fan', symptom: ['breaker_trips'] },
      }),
    ).toBeUndefined();
    expect(
      hazardValues({
        specialty: 'appliance-repair',
        workType: 'install',
        answers: { asset: 'washing_machine', symptom: ['leak'] },
      }),
    ).toBeUndefined();
  });

  it.each([{ hazards: 'unknown' }, { hazards: ['unknown'] }])(
    'accepts explicit uncertainty about an applicable danger without declaring an emergency: %j',
    ({ hazards }) => {
      const result = evaluateIntake({
        specialty: 'electrical',
        workType: 'repair',
        answers: {
          ...shared,
          ...ordinary,
          asset: 'outlet',
          assetType: 'wall_socket',
          symptom: ['breaker_trips'],
          faultExtent: 'one_item',
          symptomSince: 'days',
          symptomFrequency: 'constant',
          hazards,
        },
      });
      expect(result.evaluation.invalidAnswerIds).toEqual([]);
      expect(result.evaluation.canPublish).toBe(true);
      expect(result.evaluation.readiness).toBe('inspection');
      expect(result.evaluation.safetyMessage).toBeUndefined();
    },
  );

  it.each([
    'No smoke or sparks',
    'There are no signs of smoke or gas smell',
    'لا يوجد دخان أو شرر',
    'لا توجد رائحة غاز ولا شرر',
    'لم ألاحظ أي دخان',
    'لا يصدر دخان أو شرر',
    'I have not noticed any smoke',
    'There are no visible signs of smoke or sparks',
    'No burning smell',
    'Smoke is not present',
    'الدخان غير موجود',
    'Install a smoke sensor',
    'تركيب حساس الدخان',
  ])('does not turn a denial or equipment name into a danger: %s', (description) => {
    expect(descriptionReportsDanger(description)).toBe(false);
    expect(questionIds({ specialty: 'carpentry', workType: 'install', description })).not.toContain(
      'hazards',
    );
  });

  it.each([
    'No power and sparks at the socket',
    'No smoke but there are sparks',
    'لا يوجد دخان لكن يوجد شرر',
    'The smoke detector is smoking',
    'ماء قرب الكهرباء',
    'There is a smell of gas',
    'There is water near the socket',
    'يوجد شخص عالق داخل المصعد',
    'أهل البيت لاحظوا دخان',
  ])('preserves an affirmative danger even in a normally safe service: %s', (description) => {
    const result = evaluateIntake({
      specialty: 'cleaning',
      workType: 'clean',
      description,
      answers: { hazards: ['none'] },
    });
    expect(descriptionReportsDanger(description)).toBe(true);
    expect(result.questions.some((question) => question.id === 'hazards')).toBe(true);
    expect(result.evaluation.readiness).toBe('safety_hold');
    expect(result.evaluation.canPublish).toBe(false);
  });

  it.each([
    'I am not sure if there is smoke',
    'ربما يوجد شرر',
    'لا أعرف هل يوجد دخان',
    'There is a burning smell',
    'رائحة احتراق قرب المفتاح',
    'There are exposed wires',
  ])(
    'asks for confirmation of an uncertain observation without asserting danger: %s',
    (description) => {
      const result = evaluateIntake({ specialty: 'carpentry', workType: 'install', description });
      expect(result.questions.some((question) => question.id === 'hazards')).toBe(true);
      expect(result.evaluation.readiness).toBe('incomplete');
      expect(result.evaluation.safetyMessage).toBeUndefined();
    },
  );

  it('screens only active item notes and removes obsolete negative confirmations when the risky scope changes', () => {
    const previous: IntakePolicyInput = {
      specialty: 'electrical',
      workType: 'repair',
      answers: {
        asset: 'outlet',
        symptom: ['breaker_trips'],
        hazards: ['none'],
        symptomDetails: 'sparks',
      },
    };
    expect(evaluateIntake(previous).evaluation.readiness).not.toBe('safety_hold');
    const next = evaluateIntake({ ...previous, workType: 'install' }, previous);
    expect(next.questions.some((question) => question.id === 'hazards')).toBe(false);
    expect(next.answers.hazards).toBeUndefined();
    expect(next.invalidatedQuestionIds).toContain('hazards');
    const explicit = evaluateIntake(
      {
        ...previous,
        workType: 'install',
        answers: { ...(previous.answers as IntakeAnswers), hazards: ['electric_shock'] },
      },
      previous,
    );
    expect(explicit.evaluation.readiness).toBe('safety_hold');
    expect(explicit.answers.hazards).toEqual(['electric_shock']);
  });

  it('shares a later repair safety question with the first installation and counts it once', () => {
    const items: IntakeWorkItemInput[] = [
      {
        id: 'new-lights',
        workType: 'install',
        answers: {
          ...ordinary,
          asset: 'lighting',
          assetType: 'spotlights',
          existingConnections: 'ready',
          installationSite: 'prepared_location',
        },
      },
      {
        id: 'bad-socket',
        workType: 'repair',
        answers: {
          ...ordinary,
          asset: 'outlet',
          assetType: 'wall_socket',
          symptom: ['breaker_trips'],
          symptomSince: 'days',
          symptomFrequency: 'constant',
          faultExtent: 'one_item',
        },
      },
    ];
    const input = {
      specialty: 'electrical',
      workType: 'install',
      answers: shared,
      workItems: items,
    };
    const result = evaluateIntake(input);
    expect(result.questions.some((question) => question.id === 'hazards')).toBe(true);
    expect(result.evaluation.missingRequiredIds).toEqual(['hazards']);
    for (const item of result.workItems)
      expect(item.questions.some((question) => question.id === 'hazards')).toBe(true);
    const complete = evaluateIntake({ ...input, answers: { ...shared, hazards: ['none'] } });
    expect(complete.evaluation.canPublish).toBe(true);
    expect(complete.evaluation.answeredCount).toBe(complete.evaluation.totalRequired);
    expect(
      complete.review.observations.filter((observation) => observation.questionId === 'hazards'),
    ).toHaveLength(1);
    expect(
      evaluateIntake({ ...input, answers: { ...shared, hazards: ['electric_shock'] } }).evaluation
        .canPublish,
    ).toBe(false);
  });

  it.each([{ hazards: ['none'] }, { hazards: 'unknown' }, { hazards: ['unknown'] }])(
    'requires a new confirmation when a different danger becomes relevant, including an answer repeated in the same scope-changing patch: %j',
    ({ hazards }) => {
      const previous: IntakePolicyInput = {
        specialty: 'appliance-repair',
        workType: 'repair',
        answers: {
          ...shared,
          ...ordinary,
          asset: 'washing_machine',
          assetType: 'front_load',
          symptom: ['leak'],
          hazards,
        },
      };
      const next = evaluateIntake(
        {
          ...previous,
          answers: {
            ...(previous.answers as IntakeAnswers),
            asset: 'oven',
            assetType: 'gas_oven',
            symptom: ['not_heating'],
            hazards,
          },
        },
        previous,
      );
      expect(
        next.questions
          .find((question) => question.id === 'hazards')!
          .options!.map((option) => option.value),
      ).toEqual(['none', 'gas_smell', 'unknown']);
      expect(next.answers.hazards).toBeUndefined();
      expect(next.evaluation.missingRequiredIds).toContain('hazards');
      expect(next.invalidatedQuestionIds).toContain('hazards');
      expect(next.evaluation.canPublish).toBe(false);
      const current: IntakePolicyInput = {
        specialty: next.specialty,
        workType: next.workType,
        answers: next.answers,
      };
      const reconfirmed = evaluateIntake(
        { ...current, answers: { ...next.answers, hazards: ['none'] } },
        current,
      );
      expect(reconfirmed.answers.hazards).toEqual(['none']);
      expect(reconfirmed.evaluation.missingRequiredIds).not.toContain('hazards');
    },
  );

  it('invalidates an old negative when new danger signs appear in the description', () => {
    const previous: IntakePolicyInput = {
      specialty: 'electrical',
      workType: 'repair',
      answers: {
        asset: 'outlet',
        assetType: 'wall_socket',
        symptom: ['breaker_trips'],
        hazards: ['none'],
      },
    };
    const result = evaluateIntake(
      { ...previous, description: 'There is a gas smell in the room.' },
      previous,
    );
    expect(result.answers.hazards).toBeUndefined();
    expect(result.evaluation.missingRequiredIds).toContain('hazards');
    expect(result.evaluation.readiness).toBe('safety_hold');
  });

  it('preserves a negative confirmation when relevant options only reduce', () => {
    const previous: IntakePolicyInput = {
      specialty: 'electrical',
      workType: 'repair',
      description: 'There are exposed wires.',
      answers: {
        asset: 'outlet',
        assetType: 'wall_socket',
        symptom: ['breaker_trips'],
        hazards: ['none'],
      },
    };
    const result = evaluateIntake(
      { ...previous, answers: { ...(previous.answers as IntakeAnswers), symptom: ['no_power'] } },
      previous,
    );
    expect(
      result.questions
        .find((question) => question.id === 'hazards')!
        .options!.map((option) => option.value),
    ).toEqual(['none', 'electric_shock', 'unknown']);
    expect(result.answers.hazards).toEqual(['none']);
    expect(result.invalidatedQuestionIds).not.toContain('hazards');
  });

  it('preserves an affirmative danger when a scope change introduces another relevant concern', () => {
    const previous: IntakePolicyInput = {
      specialty: 'appliance-repair',
      workType: 'repair',
      answers: {
        asset: 'washing_machine',
        assetType: 'front_load',
        symptom: ['leak'],
        hazards: ['water_near_power'],
      },
    };
    const result = evaluateIntake(
      {
        ...previous,
        answers: {
          ...(previous.answers as IntakeAnswers),
          asset: 'oven',
          assetType: 'gas_oven',
          symptom: ['not_heating'],
        },
      },
      previous,
    );
    expect(result.answers.hazards).toEqual(['water_near_power']);
    expect(result.evaluation.readiness).toBe('safety_hold');
    expect(result.evaluation.canPublish).toBe(false);
  });

  it('invalidates request-wide negative answers when a new risky item is added after a safe first installation', () => {
    const items: IntakeWorkItemInput[] = [
      {
        id: 'new-washer',
        workType: 'install',
        answers: {
          asset: 'washing_machine',
          assetType: 'front_load',
          installationSite: 'prepared_location',
        },
      },
      {
        id: 'leaking-washer',
        workType: 'repair',
        answers: { asset: 'washing_machine', assetType: 'front_load', symptom: ['leak'] },
      },
    ];
    const previous: IntakePolicyInput = {
      specialty: 'appliance-repair',
      workType: 'install',
      answers: { ...shared, hazards: ['none'] },
      workItems: items,
    };
    const result = evaluateIntake(
      {
        ...previous,
        workItems: [
          ...items,
          {
            id: 'gas-oven',
            workType: 'repair',
            answers: { asset: 'oven', assetType: 'gas_oven', symptom: ['not_heating'] },
          },
        ],
      },
      previous,
    );
    expect(result.answers.hazards).toBeUndefined();
    expect(result.evaluation.missingRequiredIds.filter((id) => id === 'hazards')).toEqual([
      'hazards',
    ]);
    expect(
      result.questions
        .find((question) => question.id === 'hazards')!
        .options!.map((option) => option.value),
    ).toEqual(['none', 'gas_smell', 'water_near_power', 'unknown']);
    for (const item of result.workItems)
      expect(item.evaluation.missingRequiredIds).toContain('hazards');
    expect(result.evaluation.canPublish).toBe(false);
  });

  it.each([
    'تنظيف آثار حريق قديم',
    'Clean old smoke stains from last year',
    'Remove fire damage from last month',
    'تنظيف بقع الدخان',
  ])(
    'does not assert an immediate emergency from explicitly old damage or residue: %s',
    (description) => {
      const result = evaluateIntake({ specialty: 'cleaning', workType: 'clean', description });
      expect(descriptionReportsDanger(description)).toBe(false);
      expect(result.evaluation.readiness).toBe('incomplete');
      expect(result.evaluation.safetyMessage).toBeUndefined();
    },
  );

  it.each([
    'Install fire extinguishers',
    'Install smoke-detectors',
    'Replace fire-alarms',
    'Install smoke sensors',
  ])('does not classify a plural or hyphenated equipment name as a danger: %s', (description) => {
    expect(descriptionReportsDanger(description)).toBe(false);
    expect(questionIds({ specialty: 'general', workType: 'install', description })).not.toContain(
      'hazards',
    );
  });

  it.each([
    'Clean old smoke stains. There is smoke now.',
    'تنظيف آثار حريق قديم لكن يوجد حريق الآن',
    'Old smoke stains and fresh smoke from the socket',
    'Install fire extinguishers; there are sparks near the socket',
  ])(
    'retains a separate affirmative current danger after a historical or equipment reference: %s',
    (description) => {
      expect(descriptionReportsDanger(description)).toBe(true);
      expect(
        evaluateIntake({ specialty: 'cleaning', workType: 'clean', description }).evaluation
          .readiness,
      ).toBe('safety_hold');
    },
  );
});

describe('installation and repair paths', () => {
  it.each([
    'carpentry',
    'electrical',
    'appliance-repair',
    'plumbing',
    'ac-repair',
    'general',
  ] as const)(
    'collects installation preparation and desired result without fault questions for %s',
    (specialty) => {
      const result = evaluateIntake({ specialty, workType: 'install' });
      const ids = result.questions.map((question) => question.id);
      expect(ids).toEqual(expect.arrayContaining(['installationSite', 'installationDetails']));
      expect(result.evaluation.missingRequiredIds).toContain('installationSite');
      for (const id of ['symptom', 'symptomSince', 'symptomFrequency'])
        expect(ids).not.toContain(id);
      expect(ids).not.toContain('hazards');
      expect(result.questions.find((question) => question.id === 'asset')!.label.ar).toContain(
        'تركيبه',
      );
      if (ids.includes('quantity'))
        expect(result.questions.find((question) => question.id === 'quantity')!.label.ar).toContain(
          'تركيبها',
        );
    },
  );

  it('asks about removing existing furniture only when that furniture occupies the chosen location', () => {
    const previous: IntakePolicyInput = {
      specialty: 'carpentry',
      workType: 'install',
      answers: {
        ...shared,
        ...ordinary,
        asset: 'furniture',
        assetType: 'flat_pack',
        itemSource: 'purchased',
        installationSite: 'existing_item',
      },
    };
    const result = evaluateIntake(previous);
    expect(result.evaluation.missingRequiredIds).toEqual(['removalNeeded']);
    const completed = {
      ...previous,
      answers: { ...(previous.answers as IntakeAnswers), removalNeeded: 'yes' },
    };
    expect(evaluateIntake(completed).evaluation.canPublish).toBe(true);
    const revised = evaluateIntake(
      { ...completed, answers: { ...completed.answers, installationSite: 'prepared_location' } },
      completed,
    );
    expect(revised.answers.removalNeeded).toBeUndefined();
    expect(revised.invalidatedQuestionIds).toContain('removalNeeded');
    expect(revised.questions.some((question) => question.id === 'removalNeeded')).toBe(false);
  });

  it('keeps unknown installation readiness as a valid need for professional assessment', () => {
    const result = evaluateIntake({
      specialty: 'carpentry',
      workType: 'install',
      answers: {
        ...shared,
        ...ordinary,
        asset: 'furniture',
        assetType: 'flat_pack',
        itemSource: 'purchased',
        installationSite: 'unknown',
      },
    });
    expect(result.evaluation.invalidAnswerIds).toEqual([]);
    expect(result.evaluation.canPublish).toBe(true);
    expect(result.evaluation.readiness).toBe('inspection');
    expect(result.review.summary.ar).toContain('لا أعرف');
  });

  it('invalidates installation preparation when switching to repair and does not resurrect it on switch back', () => {
    const previous: IntakePolicyInput = {
      specialty: 'carpentry',
      workType: 'install',
      answers: {
        ...shared,
        ...ordinary,
        asset: 'furniture',
        assetType: 'flat_pack',
        itemSource: 'purchased',
        installationSite: 'existing_item',
        removalNeeded: 'yes',
        installationDetails: 'Two shelves on the wall',
      },
    };
    const repair = evaluateIntake({ ...previous, workType: 'repair' }, previous);
    expect(repair.questions.some((question) => question.id === 'symptom')).toBe(true);
    expect(repair.questions.find((question) => question.id === 'quantity')!.label.ar).toContain(
      'إصلاح',
    );
    for (const id of ['installationSite', 'removalNeeded', 'installationDetails', 'itemSource']) {
      expect(repair.answers[id]).toBeUndefined();
      expect(repair.questions.some((question) => question.id === id)).toBe(false);
    }
    const repairedInput = {
      specialty: repair.specialty,
      workType: repair.workType,
      answers: repair.answers,
    };
    const installation = evaluateIntake({ ...repairedInput, workType: 'install' }, repairedInput);
    expect(installation.evaluation.missingRequiredIds).toContain('installationSite');
    expect(installation.answers.installationSite).toBeUndefined();
  });
});
