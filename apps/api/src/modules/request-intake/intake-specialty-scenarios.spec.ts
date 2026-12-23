import {
  type IntakeAnswers,
  type IntakeSpecialty,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import { evaluateIntake } from '@homeservicemarketplace/contracts/intake';

// Concrete customer scopes cover the agreed trades. These are deliberately named
// observations, quantities and subservices, not an all-unknown completion shortcut.
const shared: IntakeAnswers = {
  hazards: ['none'],
  propertyType: 'apartment',
  workArea: ['room'],
  materialsProvider: 'provider',
  urgency: 'regular',
};
const cases: {
  specialty: IntakeSpecialty;
  workType: IntakeWorkType;
  answers: IntakeAnswers;
  expectedDetail: string;
}[] = [
  {
    specialty: 'plumbing',
    workType: 'repair',
    answers: { asset: 'sink', quantity: 1, symptom: ['blocked'] },
    expectedDetail: 'حوض',
  },
  {
    specialty: 'electrical',
    workType: 'repair',
    answers: {
      asset: 'fan',
      assetType: 'ceiling',
      quantity: 1,
      symptom: ['noise'],
      faultExtent: 'one_item',
    },
    expectedDetail: 'مروحة سقف',
  },
  {
    specialty: 'ac-repair',
    workType: 'repair',
    answers: { asset: 'fridge', assetType: 'two_door', quantity: 1, symptom: ['not_cooling'] },
    expectedDetail: 'براد ببابين',
  },
  {
    specialty: 'cleaning',
    workType: 'clean',
    answers: {
      asset: 'upholstery',
      assetType: 'sofa',
      quantity: 2,
      cleaningLevel: 'deep',
      access: 'normal',
    },
    expectedDetail: 'كنبة أو طقم كنب',
  },
  {
    specialty: 'carpentry',
    workType: 'install',
    answers: { asset: 'wardrobe', quantity: 1, itemSource: 'purchased' },
    expectedDetail: 'خزانة',
  },
  {
    specialty: 'painting',
    workType: 'repair',
    answers: {
      asset: 'gypsum',
      assetType: 'suspended_ceiling',
      area: 20,
      surfaceState: 'cracks',
      furnished: 'no',
    },
    expectedDetail: 'سقف معلق',
  },
  {
    specialty: 'solar-energy',
    workType: 'repair',
    answers: {
      asset: 'inverter',
      assetType: 'hybrid',
      quantity: 1,
      symptom: ['error_display'],
      access: 'ground',
    },
    expectedDetail: 'إنفرتر هجين',
  },
  {
    specialty: 'upholstery',
    workType: 'repair',
    answers: {
      asset: 'sofa',
      assetType: 'corner_sofa',
      quantity: 1,
      symptom: ['torn_cover'],
      coverMaterial: 'fabric',
      transport: 'onsite',
    },
    expectedDetail: 'كنبة زاوية',
  },
  {
    specialty: 'masonry',
    workType: 'repair',
    answers: {
      asset: 'wall',
      assetType: 'brick',
      area: 10,
      symptom: ['cracks'],
      access: 'ground',
      debris: 'small',
    },
    expectedDetail: 'طوب أو بلوك',
  },
  {
    specialty: 'fit-out',
    workType: 'project',
    answers: {
      asset: 'room',
      assetType: 'bathroom',
      area: 12,
      projectTrades: ['plumbing', 'flooring'],
      plans: 'list',
      furnished: 'no',
      access: 'ground',
    },
    expectedDetail: 'حمام',
  },
  {
    specialty: 'appliance-repair',
    workType: 'repair',
    answers: {
      asset: 'washing_machine',
      assetType: 'front_load',
      quantity: 1,
      symptom: ['not_draining'],
    },
    expectedDetail: 'تحميل أمامي',
  },
  {
    specialty: 'heaters',
    workType: 'repair',
    answers: {
      asset: 'room_heater',
      assetType: 'electric',
      quantity: 1,
      symptom: ['not_heating'],
      access: 'ground',
      heaterHistory: 'recent',
    },
    expectedDetail: 'كهرباء',
  },
  {
    specialty: 'electronics-medical',
    workType: 'repair',
    answers: {
      asset: 'audio',
      assetType: 'speaker',
      quantity: 2,
      symptom: ['no_sound'],
      serviceHistory: 'never',
    },
    expectedDetail: 'سماعات',
  },
  {
    specialty: 'smart-home',
    workType: 'repair',
    answers: {
      asset: 'network',
      assetType: 'wifi',
      quantity: 1,
      symptom: ['coverage'],
      systemScope: 'whole_property',
    },
    expectedDetail: 'شبكة Wi-Fi',
  },
  {
    specialty: 'flooring',
    workType: 'install',
    answers: { asset: 'wood', assetType: 'laminate', area: 30, oldFloor: 'keep', furnished: 'no' },
    expectedDetail: 'لامينيت',
  },
  {
    specialty: 'tile-polishing',
    workType: 'clean',
    answers: {
      asset: 'floor',
      assetType: 'marble',
      area: 40,
      symptom: ['dull'],
      polishGoal: ['polish'],
      furnished: 'no',
    },
    expectedDetail: 'رخام',
  },
  {
    specialty: 'elevators',
    workType: 'repair',
    answers: {
      asset: 'passenger',
      assetType: 'residential',
      quantity: 1,
      symptom: ['stopped'],
      floors: 5,
      maintenanceContract: 'contract',
    },
    expectedDetail: 'في مبنى سكني',
  },
  {
    specialty: 'metalwork',
    workType: 'repair',
    answers: {
      asset: 'railing',
      assetType: 'balcony',
      quantity: 1,
      symptom: ['rust'],
      metalMaterial: 'steel',
      access: 'ground',
    },
    expectedDetail: 'درابزين شرفة',
  },
  {
    specialty: 'glass',
    workType: 'replace',
    answers: { asset: 'mirror', assetType: 'wall', quantity: 1, access: 'ground' },
    expectedDetail: 'مرآة حائط',
  },
  {
    specialty: 'aluminium',
    workType: 'repair',
    answers: {
      asset: 'window',
      assetType: 'sliding',
      quantity: 1,
      symptom: ['roller'],
      access: 'ground',
    },
    expectedDetail: 'سحاب',
  },
  {
    specialty: 'satellite',
    workType: 'repair',
    answers: {
      asset: 'dish',
      assetType: 'fixed',
      quantity: 1,
      symptom: ['no_signal'],
      access: 'ground',
      screens: 2,
    },
    expectedDetail: 'صحن ثابت',
  },
  {
    specialty: 'gardening',
    workType: 'maintenance',
    answers: {
      asset: 'trees',
      assetType: 'fruit',
      area: 30,
      symptom: ['overgrown'],
      gardenTasks: ['pruning'],
      greenWaste: 'yes',
      access: 'ground',
    },
    expectedDetail: 'أشجار مثمرة',
  },
  {
    specialty: 'services-other',
    workType: 'inspect',
    answers: {
      asset: 'specialist_item',
      assetType: 'equipment',
      quantity: 1,
      scopeDetails: 'Inspection of an equipment item not in the service list.',
      access: 'ground',
    },
    expectedDetail: 'جهاز أو معدة',
  },
  {
    specialty: 'general',
    workType: 'install',
    answers: {
      asset: 'mounting',
      assetType: 'picture',
      quantity: 3,
      scopeDetails: 'Hang three framed pictures in the living room.',
      access: 'ground',
    },
    expectedDetail: 'لوحات أو مرايا',
  },
];

describe('specific customer scenarios for the complete service catalog', () => {
  it.each(cases)(
    'accepts $specialty / $workType and records the actual detailed service',
    ({ specialty, workType, answers, expectedDetail }) => {
      const result = evaluateIntake({
        specialty,
        workType,
        answers: {
          ...shared,
          symptomSince: 'days',
          symptomFrequency: 'constant',
          ...(['install', 'replace'].includes(workType)
            ? { installationSite: 'prepared_location' }
            : {}),
          ...answers,
        },
      });
      expect(result.evaluation.missingRequiredIds).toEqual([]);
      expect(result.evaluation.invalidAnswerIds).toEqual([]);
      expect(result.evaluation.unknownQuestionIds).toEqual([]);
      expect(result.evaluation.canPublish).toBe(true);
      expect(result.answers.asset).toEqual([answers.asset]);
      if (answers.assetType) expect(result.answers.assetType).toEqual(answers.assetType);
      expect(result.review.summary.ar).toContain(expectedDetail);
      if (workType === 'repair') {
        expect(result.questions.find((q) => q.id === 'asset')!.label.ar).toContain('إصلاح');
        expect(
          result.questions.some((q) =>
            ['existingConnections', 'itemSource', 'oldFloor'].includes(q.id),
          ),
        ).toBe(false);
      }
      if (['install', 'replace'].includes(workType))
        expect(result.questions.some((q) => q.id === 'symptom')).toBe(false);
    },
  );

  it.each<{ specialty: IntakeSpecialty; asset: string; forbidden: string[] }>([
    { specialty: 'solar-energy', asset: 'inverter', forbidden: ['leak', 'no_hot_water'] },
    { specialty: 'upholstery', asset: 'mattress', forbidden: ['mechanism', 'loose_frame'] },
    { specialty: 'heaters', asset: 'flue', forbidden: ['not_starting', 'leak'] },
    { specialty: 'smart-home', asset: 'network', forbidden: ['no_recording', 'false_alert'] },
    { specialty: 'glass', asset: 'mirror', forbidden: ['fogging', 'hardware', 'leak'] },
    { specialty: 'satellite', asset: 'dish', forbidden: ['no_power'] },
    { specialty: 'gardening', asset: 'irrigation', forbidden: ['weeds', 'overgrown'] },
    { specialty: 'flooring', asset: 'carpet', forbidden: ['cracked'] },
  ])(
    'does not ask $specialty / $asset about unrelated equipment failures',
    ({ specialty, asset, forbidden }) => {
      const result = evaluateIntake({
        specialty,
        workType: 'repair',
        answers: { ...shared, asset },
      });
      const options = result.questions
        .find((question) => question.id === 'symptom')!
        .options!.map((option) => option.value);
      for (const option of forbidden) expect(options).not.toContain(option);
    },
  );

  it('retains surface-condition observations for tile cleaning', () => {
    const result = evaluateIntake({
      specialty: 'tile-polishing',
      workType: 'clean',
      answers: { ...shared, asset: 'floor', assetType: 'marble' },
    });
    expect(
      result.questions
        .find((question) => question.id === 'symptom')!
        .options!.map((option) => option.value),
    ).toContain('stains');
  });

  it('holds an elevator request when a person is trapped even with every other field completed', () => {
    const fixture = cases.find((entry) => entry.specialty === 'elevators')!;
    const result = evaluateIntake({
      ...fixture,
      answers: {
        ...shared,
        ...fixture.answers,
        symptomSince: 'today',
        symptomFrequency: 'constant',
        hazards: ['person_trapped'],
      },
    });
    expect(result.evaluation.invalidAnswerIds).toEqual([]);
    expect(result.evaluation.readiness).toBe('safety_hold');
    expect(result.evaluation.canPublish).toBe(false);
  });
  it('uses natural service verbs for planting, building and polishing', () => {
    for (const [specialty, workType, phrase] of [
      ['gardening', 'install', 'زراعته'],
      ['masonry', 'install', 'بناؤه'],
      ['tile-polishing', 'clean', 'تلميعه'],
    ] as const) {
      const result = evaluateIntake({ specialty, workType, answers: shared });
      expect(result.questions.find((question) => question.id === 'asset')!.label.ar).toContain(
        phrase,
      );
    }
  });
});
