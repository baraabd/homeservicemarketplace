import {
  INTAKE_TEMPLATE_VERSION,
  type IntakeAnswers,
  type IntakeAnswerValue,
  type IntakeQuestion,
  type IntakeQuestionOption,
  type IntakeSpecialty,
  type IntakeTemplateSummary,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import {
  type IntakeTemplate,
  type IntakeQuestionRule,
  specialtyLabel,
  text,
  option,
  choice,
  choiceValues,
  unknownOption,
  commonStart,
  commonEnd,
  quantity,
  brandModel,
  connections,
  area,
  furnished,
  repairWork,
  installationWork,
  installationScope,
} from './intake-template-helpers';
export type { IntakeTemplate, IntakeQuestionRule } from './intake-template-helpers';
import { EXTENDED_INTAKE_TEMPLATES } from './intake-specialty-extensions';

function cleaningOptions(extra: IntakeQuestionOption[]) {
  return [
    option('routine', 'تنظيف دوري', 'Routine cleaning'),
    ...extra,
    option('odor', 'معالجة رائحة غير معتادة', 'Address an unusual smell'),
    option('other', 'تنظيف آخر', 'Other cleaning'),
  ];
}
function cleaningGoal(
  extra: IntakeQuestionOption[],
  optionsByAsset?: IntakeQuestionRule['optionsByAsset'],
) {
  return choice(
    'cleaningGoal',
    'ما المطلوب في التنظيف؟',
    'What should the cleaning cover?',
    cleaningOptions(extra),
    {
      workTypes: ['clean'],
      kind: 'multi_choice',
      dependsOn: ['asset'],
      optionsByAsset,
    },
  );
}
const scale = option('scale', 'إزالة التكلّس والترسبات', 'Remove limescale and deposits');
const drainCleaning = cleaningOptions([
  scale,
  option('drainage', 'تسليك مجرى الماء', 'Clear drainage'),
]);

const baseTemplates: readonly IntakeTemplate[] = [
  {
    specialty: 'plumbing',
    version: INTAKE_TEMPLATE_VERSION,
    label: specialtyLabel('plumbing'),
    allowedWorkTypes: [
      'repair',
      'install',
      'replace',
      'maintenance',
      'clean',
      'inspect',
      'project',
    ],
    questions: [
      ...commonStart,
      choice(
        'asset',
        'ما الجزء المطلوب العمل عليه؟',
        'What needs work?',
        [
          option('faucet', 'حنفية أو خلاط', 'Tap or mixer'),
          option('sink', 'حوض مغسلة أو مطبخ', 'Washbasin or kitchen sink'),
          option('toilet', 'مرحاض أو صندوق طرد', 'Toilet or cistern'),
          option('shower', 'دش أو بانيو', 'Shower or bathtub'),
          option('tank', 'خزان ماء', 'Water tank'),
          {
            ...option('sink_toilet', 'حوض أو مرحاض (طلب سابق)', 'Sink or toilet (existing scope)'),
            exclusive: true,
          },
          option('drain', 'مصرف أو مجرى ماء', 'Drain'),
          option('water_heater', 'سخان ماء', 'Water heater'),
          option('pump', 'مضخة أو مجموعة ضغط', 'Pump or pressure system'),
          option('pipes', 'أنابيب أو شبكة تمديدات', 'Pipes or plumbing network'),
          option('other', 'جزء آخر', 'Another item'),
        ],
        { retiredValues: ['sink_toilet'] },
      ),
      quantity,
      choice(
        'symptom',
        'ما الذي تلاحظه؟',
        'What do you notice?',
        [
          option('leak', 'تسرب ماء', 'Water leak'),
          option('blocked', 'انسداد أو تصريف بطيء', 'Blocked or slow drainage'),
          option('low_pressure', 'ضغط ماء ضعيف', 'Low water pressure'),
          option('no_water', 'لا يصل الماء', 'No water supply'),
          option('no_hot_water', 'الماء لا يسخن', 'Water does not heat'),
          option('noise', 'صوت غير معتاد', 'Unusual noise'),
          option('other', 'ملاحظة أخرى', 'Another observation'),
        ],
        {
          kind: 'multi_choice',
          workTypes: repairWork,
          dependsOn: ['asset', 'assetType'],
        },
      ),
      choice(
        'leakWhen',
        'متى يظهر التسرب بحسب ملاحظتك؟',
        'When have you noticed the leak?',
        [
          option('always', 'حتى دون استخدام', 'Even when not in use'),
          option('during_use', 'عند فتح الماء', 'When the water is running'),
          option('draining', 'عند تصريف الماء', 'When draining water'),
        ],
        { when: { questionId: 'symptom', values: ['leak'] }, dependsOn: ['symptom'] },
      ),
      cleaningGoal([scale], {
        drain: drainCleaning,
        sink: drainCleaning,
        toilet: drainCleaning,
        shower: drainCleaning,
        pipes: drainCleaning,
        tank: cleaningOptions([
          option('sediment', 'إزالة الرواسب من الخزان', 'Remove tank sediment'),
        ]),
      }),
      {
        ...connections,
        label: text(
          'هل توجد وصلات مياه أو صرف في مكان العمل؟',
          'Are water or drain connections already in place?',
        ),
      },
      { ...brandModel, when: { questionId: 'asset', values: ['water_heater', 'pump'] } },
      ...commonEnd,
    ],
  },
  {
    specialty: 'electrical',
    version: INTAKE_TEMPLATE_VERSION,
    label: specialtyLabel('electrical'),
    allowedWorkTypes: ['repair', 'install', 'replace', 'maintenance', 'inspect', 'project'],
    questions: [
      ...commonStart,
      choice(
        'asset',
        'ما الجزء المطلوب العمل عليه؟',
        'What needs work?',
        [
          option('outlet', 'مقبس أو مفتاح', 'Socket or switch'),
          option('lighting', 'إنارة', 'Lighting'),
          option('breaker', 'قاطع كهربائي', 'Circuit breaker'),
          option('panel', 'لوحة كهرباء', 'Electrical panel'),
          option('wiring', 'تمديدات', 'Wiring'),
          option('fan', 'مروحة', 'Fan'),
          option('doorbell', 'جرس باب', 'Doorbell'),
          option('exhaust_fan', 'شفاط هواء', 'Extractor fan'),
          option('other', 'جزء آخر', 'Another item'),
        ],
        { inspectionValues: ['panel', 'wiring'] },
      ),
      quantity,
      choice(
        'symptom',
        'ما العرض الذي لاحظته دون إجراء أي اختبار؟',
        'What have you noticed without testing anything?',
        [
          option('no_power', 'لا تعمل الكهرباء أو القطعة', 'No power or the item does not work'),
          option('intermittent', 'تعمل بشكل متقطع', 'Intermittent operation'),
          option('breaker_trips', 'يفصل القاطع', 'The breaker trips'),
          option('flickering', 'وميض في الإضاءة', 'Flickering lights'),
          option('other', 'عرض آخر', 'Another observation'),
        ],
        { kind: 'multi_choice', workTypes: repairWork, dependsOn: ['asset', 'assetType'] },
      ),
      choice(
        'faultExtent',
        'ما النطاق الذي لاحظت تأثره؟',
        'How much of the property appears affected?',
        [
          option('one_item', 'قطعة واحدة', 'One item'),
          option('one_room', 'غرفة واحدة', 'One room'),
          option('multiple_rooms', 'عدة غرف', 'Several rooms'),
          option('whole_property', 'المكان كاملًا', 'The whole property'),
        ],
        {
          workTypes: repairWork,
          dependsOn: ['asset', 'symptom'],
          inspectionValues: ['multiple_rooms', 'whole_property'],
        },
      ),
      {
        ...connections,
        label: text(
          'هل توجد نقطة كهرباء في المكان المطلوب؟',
          'Is there already an electrical point at the requested location?',
        ),
      },
      ...commonEnd,
    ],
  },
  {
    specialty: 'ac-repair',
    version: INTAKE_TEMPLATE_VERSION,
    label: specialtyLabel('ac-repair'),
    allowedWorkTypes: [
      'repair',
      'install',
      'replace',
      'maintenance',
      'clean',
      'inspect',
      'project',
    ],
    questions: [
      ...commonStart,
      choice(
        'asset',
        'ما نوع الجهاز؟',
        'What type of equipment is it?',
        [
          option('split', 'مكيف سبليت', 'Split air conditioner'),
          option('window', 'مكيف شباك', 'Window air conditioner'),
          option('central', 'تكييف مركزي', 'Central air conditioning'),
          option('portable', 'مكيف متنقل', 'Portable air conditioner'),
          option('fridge', 'براد', 'Refrigerator'),
          option('freezer', 'فريزر', 'Freezer'),
          option('other', 'جهاز آخر', 'Other equipment'),
        ],
        { inspectionValues: ['central'] },
      ),
      quantity,
      brandModel,
      cleaningGoal([option('deep', 'تنظيف عميق', 'Deep cleaning')]),
      choice(
        'symptom',
        'ما المشكلة التي تلاحظها؟',
        'What problem do you notice?',
        [
          option('not_cooling', 'لا يبرد بشكل كاف', 'Insufficient cooling'),
          option('water_leak', 'تسرب ماء', 'Water leak'),
          option('ice', 'تكون ثلج', 'Ice buildup'),
          option('noise', 'صوت غير معتاد', 'Unusual noise'),
          option('no_power', 'لا يعمل', 'Does not turn on'),
          option('error_code', 'رمز خطأ ظاهر', 'Visible error code'),
          option('other', 'عرض آخر', 'Another observation'),
        ],
        { kind: 'multi_choice', workTypes: repairWork, dependsOn: ['asset', 'assetType'] },
      ),
      {
        id: 'errorCode',
        group: 'scope',
        kind: 'text',
        label: text('ما رمز الخطأ الظاهر؟', 'What error code is displayed?'),
        required: true,
        allowUnknown: true,
        maxLength: 40,
        when: { questionId: 'symptom', values: ['error_code'] },
        dependsOn: ['symptom'],
        inspectionWhenUnknown: true,
      },
      choice(
        'roomSize',
        'ما حجم المساحة المطلوب تبريدها تقريبًا؟',
        'Approximately how large is the area to cool?',
        [
          option('small', 'غرفة صغيرة', 'Small room'),
          option('medium', 'غرفة متوسطة', 'Medium room'),
          option('large', 'مساحة كبيرة', 'Large space'),
          option('multiple', 'عدة غرف أو المكان كاملًا', 'Several rooms or the whole property'),
        ],
        {
          workTypes: installationWork,
          when: { questionId: 'asset', values: ['split', 'window', 'central', 'portable'] },
          dependsOn: ['asset'],
          inspectionValues: ['multiple'],
        },
      ),
      choice(
        'outdoorAccess',
        'كيف يبدو الوصول للوحدة الخارجية من مكان آمن؟',
        'How accessible is the outdoor unit from a safe location?',
        [
          option(
            'accessible',
            'في شرفة أو مكان يسهل الوصول إليه',
            'On a balcony or otherwise accessible',
          ),
          option('difficult', 'على ارتفاع أو يصعب الوصول إليها', 'At height or difficult to reach'),
        ],
        {
          when: { questionId: 'asset', values: ['split', 'central'] },
          dependsOn: ['asset'],
          inspectionValues: ['difficult'],
          labelsByWorkType: {
            install: text(
              'كيف يمكن الوصول إلى الموضع المقترح للوحدة الخارجية؟',
              'How can the proposed outdoor-unit location be accessed?',
            ),
          },
        },
      ),
      ...commonEnd,
    ],
  },
  {
    specialty: 'cleaning',
    version: INTAKE_TEMPLATE_VERSION,
    label: specialtyLabel('cleaning'),
    allowedWorkTypes: ['clean', 'maintenance', 'inspect', 'project'],
    questions: [
      ...commonStart,
      choice('asset', 'ما المطلوب تنظيفه؟', 'What needs cleaning?', [
        option('property', 'المنزل أو المكان كاملًا', 'The home or whole property'),
        option('rooms', 'غرف أو أجزاء محددة', 'Specific rooms or areas'),
        option('upholstery', 'كنب أو مفروشات', 'Sofas or upholstery'),
        option('carpet', 'سجاد', 'Carpets'),
        option('windows', 'نوافذ', 'Windows'),
        option('mattress', 'فرشة سرير', 'Mattress'),
        option('curtains', 'ستائر', 'Curtains'),
        option('kitchen', 'مطبخ وتجهيزاته', 'Kitchen and fittings'),
        option('bathroom', 'حمام وتجهيزاته', 'Bathroom and fittings'),
        option('other', 'شيء آخر', 'Something else'),
      ]),
      choice(
        'cleaningLevel',
        'ما نوع التنظيف المطلوب؟',
        'What level of cleaning is needed?',
        [
          option('regular', 'تنظيف دوري', 'Regular cleaning'),
          option('deep', 'تنظيف عميق', 'Deep cleaning'),
          option('after_building', 'بعد بناء أو تشطيب', 'After construction or renovation'),
          option('moving', 'قبل الانتقال أو بعده', 'Before or after moving'),
          option('stains', 'بقع أو أجزاء محددة', 'Stains or specific areas'),
        ],
        { dependsOn: ['asset'] },
      ),
      {
        ...area,
        when: {
          questionId: 'asset',
          values: ['property', 'rooms', 'carpet', 'kitchen', 'bathroom'],
        },
      },
      {
        ...quantity,
        when: {
          questionId: 'asset',
          values: ['upholstery', 'windows', 'mattress', 'curtains', 'other'],
        },
      },
      { ...furnished, when: { questionId: 'asset', values: ['property', 'rooms'] } },
      choice(
        'access',
        'هل تتطلب الخدمة العمل على ارتفاع؟',
        'Does the job involve work at height?',
        [
          option('normal', 'لا، الوصول عادي', 'No, normal access'),
          option(
            'height',
            'نعم أو توجد أماكن يصعب الوصول إليها',
            'Yes, or some areas are difficult to access',
          ),
        ],
        { dependsOn: ['asset'], inspectionValues: ['height'] },
      ),
      ...commonEnd,
    ],
  },
  {
    specialty: 'carpentry',
    version: INTAKE_TEMPLATE_VERSION,
    label: specialtyLabel('carpentry'),
    allowedWorkTypes: ['repair', 'install', 'replace', 'maintenance', 'inspect', 'project'],
    questions: [
      ...commonStart,
      choice('asset', 'ما القطعة المطلوب العمل عليها؟', 'Which item needs work?', [
        option('door', 'باب', 'Door'),
        option('wardrobe', 'خزانة', 'Wardrobe'),
        option('shelves', 'رفوف', 'Shelves'),
        option('furniture', 'قطعة أثاث', 'Furniture'),
        option('bed', 'سرير', 'Bed'),
        option('table', 'طاولة أو مكتب', 'Table or desk'),
        option('chair', 'كرسي', 'Chair'),
        option('window', 'شباك خشبي', 'Wooden window'),
        option('kitchen', 'خزائن مطبخ', 'Kitchen cabinets'),
        option('other', 'قطعة أخرى', 'Another item'),
      ]),
      quantity,
      choice(
        'symptom',
        'ما المشكلة التي تلاحظها؟',
        'What problem do you notice?',
        [
          option('broken', 'كسر ظاهر', 'Visible breakage'),
          option('loose', 'قطعة مرتخية', 'Loose part'),
          option('not_closing', 'لا يفتح أو يغلق جيدًا', 'Does not open or close properly'),
          option('worn', 'اهتراء أو تلف بالسطح', 'Worn or damaged surface'),
          option('water_damage', 'تلف بسبب الماء', 'Water damage'),
          option('other', 'مشكلة أخرى', 'Another problem'),
        ],
        {
          kind: 'multi_choice',
          workTypes: repairWork,
          dependsOn: ['asset', 'assetType'],
          inspectionValues: ['water_damage'],
        },
      ),
      choice(
        'itemSource',
        'ما حالة القطعة المطلوب تركيبها؟',
        'What is the status of the item to install?',
        [
          option('purchased', 'قطعة جاهزة اشتريتها', 'A ready-made item I have purchased'),
          option('custom', 'أحتاج تصنيعًا حسب المقاس', 'Custom manufacture is needed'),
          option('not_purchased', 'لم أشترها بعد', 'I have not purchased it yet'),
        ],
        {
          workTypes: installationWork,
          dependsOn: ['asset'],
          inspectionValues: ['custom', 'not_purchased'],
        },
      ),
      {
        id: 'dimensions',
        group: 'scope',
        kind: 'text',
        label: text('قياسات تقريبية إن كنت تعرفها', 'Approximate dimensions, if known'),
        help: text(
          'هذه قياسات تقديرية؛ يعتمد المهني القياس النهائي قبل التصنيع.',
          'These are estimates; the professional confirms final manufacturing measurements.',
        ),
        required: false,
        allowUnknown: true,
        maxLength: 120,
        workTypes: installationWork,
        dependsOn: ['asset'],
      },
      ...commonEnd,
    ],
  },
  {
    specialty: 'painting',
    version: INTAKE_TEMPLATE_VERSION,
    label: specialtyLabel('painting'),
    allowedWorkTypes: ['repair', 'install', 'replace', 'maintenance', 'inspect', 'project'],
    questions: [
      ...commonStart,
      choice('asset', 'ما السطح المطلوب العمل عليه؟', 'Which surface needs work?', [
        option('walls', 'جدران', 'Walls'),
        option('ceilings', 'أسقف', 'Ceilings'),
        option('woodwork', 'أبواب أو أسطح خشبية', 'Doors or wooden surfaces'),
        option('metalwork', 'أسطح معدنية', 'Metal surfaces'),
        option('wallpaper', 'ورق جدران', 'Wallpaper'),
        option('gypsum', 'جبس وأسقف معلقة', 'Gypsum and suspended ceilings'),
        option('facade', 'واجهة خارجية', 'Exterior facade'),
        option('other', 'سطح آخر', 'Another surface'),
      ]),
      area,
      choice(
        'surfaceState',
        'ما حالة السطح الظاهرة؟',
        'What is the visible surface condition?',
        [
          option('sound', 'بحالة جيدة ويحتاج تجديدًا', 'Sound and needs refreshing'),
          option('peeling', 'تقشر أو تلف بالدهان', 'Peeling or damaged paint'),
          option('damp', 'رطوبة أو آثار ماء', 'Dampness or water marks'),
          option('cracks', 'تشققات ظاهرة', 'Visible cracks'),
        ],
        { dependsOn: ['asset'], inspectionValues: ['damp', 'cracks'] },
      ),
      furnished,
      choice(
        'finish',
        'ما النتيجة المطلوبة؟',
        'What finish would you like?',
        [
          option('standard', 'دهان عادي', 'Standard paint'),
          option('washable', 'دهان قابل للتنظيف', 'Washable paint'),
          option('wallpaper', 'ورق جدران', 'Wallpaper'),
          option('decorative', 'تشطيب أو تأثير ديكوري', 'Decorative finish'),
        ],
        { workTypes: installationWork, dependsOn: ['asset'] },
      ),
      ...commonEnd,
    ],
  },
];
export function getIntakeTemplate(specialty: string): IntakeTemplate | null {
  const template = templates.find((entry) => entry.specialty === specialty);
  return template ? structuredClone(template) : null;
}
export function listIntakeTemplates(): IntakeTemplateSummary[] {
  return templates.map(({ specialty, version, label, allowedWorkTypes }) => ({
    specialty,
    version,
    label: { ...label },
    allowedWorkTypes: [...allowedWorkTypes],
  }));
}
export function allIntakeQuestionIds(): ReadonlySet<string> {
  return new Set(
    templates.flatMap((template) => template.questions.map((question) => question.id)),
  );
}
export function questionApplies(
  question: IntakeQuestionRule,
  workType: IntakeWorkType,
  answers: IntakeAnswers,
): boolean {
  if (question.workTypes && !question.workTypes.includes(workType)) return false;
  if (workType === 'inspect' && question.group === 'supply') return false;
  if (question.id === 'faultExtent' && choiceValues(answers.symptom).includes('none')) return false;
  const { when } = question;
  return !when || choiceValues(answers[when.questionId]).some((part) => when.values.includes(part));
}
export function publicIntakeQuestion(rule: IntakeQuestionRule): IntakeQuestion {
  const {
    workTypes: _workTypes,
    retiredValues: _retiredValues,
    when: _when,
    dependsOn: _dependsOn,
    inspectionWhenUnknown: _inspectionWhenUnknown,
    inspectionValues: _inspectionValues,
    optionsByAsset: _optionsByAsset,
    labelsByWorkType: _labelsByWorkType,
    ...question
  } = rule;
  return {
    ...question,
    label: { ...question.label },
    ...(question.help ? { help: { ...question.help } } : {}),
    ...(question.unit ? { unit: { ...question.unit } } : {}),
    ...(question.options
      ? { options: question.options.map((entry) => ({ ...entry, label: { ...entry.label } })) }
      : {}),
  };
}
export function isIntakeSpecialty(value: string): value is IntakeSpecialty {
  return getIntakeTemplate(value) !== null;
}

const assetActionLabels: Record<IntakeWorkType, { ar: string; en: string }> = {
  repair: text('ما الذي تريد إصلاحه؟', 'What would you like repaired?'),
  install: text('ما الذي تريد تركيبه؟', 'What would you like installed?'),
  replace: text('ما الذي تريد استبداله؟', 'What would you like replaced?'),
  maintenance: text('ما الذي يحتاج إلى صيانة؟', 'What needs maintenance?'),
  clean: text('ما الذي تريد تنظيفه؟', 'What would you like cleaned?'),
  inspect: text('ما الذي تريد فحصه أو معاينته؟', 'What would you like inspected?'),
  project: text('ما الجزء المطلوب تنفيذه في المشروع؟', 'What part of the project needs work?'),
};

/**
 * A shared observation has one stable value even when several selected parts
 * support it. Use the template's neutral wording for such shared symptoms.
 * A part with no subtype must not expose another part's list of subtypes.
 */
function selectedOptions(rule: IntakeQuestionRule, assets: string[]) {
  const { optionsByAsset, options } = rule;
  if (!optionsByAsset || !assets.length) return options;
  const choices = new Map<string, IntakeQuestionOption>();
  const defaults = new Map(options?.map((entry) => [entry.value, entry]));
  for (const asset of assets) {
    const group =
      optionsByAsset[asset] ??
      (rule.id === 'assetType' || (asset === 'other' && assets.length > 1) ? [] : options);
    for (const entry of group ?? []) {
      if (entry.value === 'unknown') continue;
      const prior = choices.get(entry.value);
      choices.set(entry.value, prior ? (defaults.get(entry.value) ?? prior) : entry);
    }
  }
  return [...choices.values(), unknownOption];
}

export function resolveIntakeQuestion(
  rule: IntakeQuestionRule,
  workType: IntakeWorkType,
  answers: IntakeAnswers,
  currentAnswer: IntakeAnswerValue | undefined = answers[rule.id],
): IntakeQuestionRule {
  const assets = choiceValues(answers.asset);
  const label =
    rule.labelsByWorkType?.[workType] ??
    (rule.id === 'asset' ? assetActionLabels[workType] : rule.label);
  const result = { ...rule, label };
  let options = selectedOptions(rule, assets);
  const retired = rule.retiredValues;
  if (options && retired) {
    const selected = choiceValues(currentAnswer);
    options = options.filter(({ value }) => !retired.includes(value) || selected.includes(value));
  }
  if (options && rule.id === 'symptom') {
    if (workType === 'repair') {
      options = options.filter(({ value }) => value !== 'none');
    } else if (!options.some(({ value }) => value === 'none')) {
      options = [
        { ...option('none', 'لم ألاحظ عطلًا', 'No visible fault'), exclusive: true },
        ...options,
      ];
    }
  }
  if (options) result.options = options;
  if (assets.length > 1 && rule.id === 'assetType') {
    result.kind = 'multi_choice';
    result.label = text(
      'ما الأنواع التي تنطبق على اختياراتك؟',
      'Which types match your selections?',
    );
  }
  if (assets.length > 1 && rule.id === 'quantity') {
    result.help = text(
      'أدخل العدد الإجمالي للقطع المشمولة بهذا العمل.',
      'Enter the total number of items covered by this task.',
    );
  }
  return result;
}

const electricalSymptoms: Record<string, IntakeQuestionOption[]> = {
  fan: [
    option('no_power', 'المروحة لا تعمل', 'Fan does not run'),
    option('slow', 'الدوران بطيء', 'Slow rotation'),
    option('noise', 'صوت أو اهتزاز غير معتاد', 'Unusual noise or vibration'),
    option('intermittent', 'تتوقف وتعمل بشكل متقطع', 'Stops and starts intermittently'),
    option('speed_control', 'مفتاح السرعات لا يعمل جيدًا', 'Speed control is not working properly'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  exhaust_fan: [
    option('no_power', 'الشفاط لا يعمل', 'Extractor does not run'),
    option('weak_extraction', 'سحب الهواء ضعيف', 'Weak extraction'),
    option('noise', 'صوت أو اهتزاز غير معتاد', 'Unusual noise or vibration'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  lighting: [
    option('no_power', 'الإنارة لا تعمل', 'Light does not turn on'),
    option('flickering', 'وميض أو انطفاء متكرر', 'Flickering or repeated outages'),
    option('dim', 'الإضاءة ضعيفة', 'Dim light'),
    option('intermittent', 'تعمل بشكل متقطع', 'Intermittent operation'),
    option('broken_fixture', 'تلف ظاهر بوحدة الإنارة', 'Visible fixture damage'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  outlet: [
    option('no_power', 'المقبس أو المفتاح لا يعمل', 'Socket or switch does not work'),
    option('intermittent', 'يعمل بشكل متقطع', 'Intermittent operation'),
    option('loose', 'المقبس أو المفتاح غير ثابت', 'Loose socket or switch'),
    option('breaker_trips', 'يفصل القاطع عند الاستخدام المعتاد', 'Breaker trips during normal use'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  breaker: [
    option('breaker_trips', 'القاطع يفصل بشكل متكرر', 'Breaker trips repeatedly'),
    option('no_power', 'انقطاع الكهرباء عن الدائرة', 'No power to the circuit'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  doorbell: [
    option('no_power', 'الجرس لا يصدر صوتًا', 'Doorbell makes no sound'),
    option('intermittent', 'يعمل بشكل متقطع', 'Intermittent operation'),
    option('low_volume', 'الصوت ضعيف', 'Low volume'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
};
const plumbingSymptoms: Record<string, IntakeQuestionOption[]> = {
  pump: [
    option('no_water', 'المضخة لا تدفع الماء', 'Pump does not deliver water'),
    option('low_pressure', 'ضغط الماء ضعيف', 'Low water pressure'),
    option('leak', 'تسرب ماء ظاهر', 'Visible water leak'),
    option('noise', 'صوت أو اهتزاز غير معتاد', 'Unusual noise or vibration'),
    option('cycling', 'تعمل وتتوقف بشكل متكرر', 'Repeated starts and stops'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  tank: [
    option('leak', 'تسرب ماء من الخزان أو الوصلات', 'Tank or connection leak'),
    option('overflow', 'فيضان أو عدم توقف التعبئة', 'Overflow or filling does not stop'),
    option('no_water', 'الماء لا يصل للخزان أو منه', 'No water into or from the tank'),
    option('dirty_water', 'شوائب ظاهرة في الماء', 'Visible particles in water'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  shower: [
    option('leak', 'تسرب ماء', 'Water leak'),
    option('blocked', 'تصريف بطيء أو انسداد', 'Slow or blocked drainage'),
    option('low_pressure', 'ضغط الدش ضعيف', 'Low shower pressure'),
    option('temperature', 'حرارة الماء غير ثابتة', 'Unstable water temperature'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  pipes: [
    option('leak', 'تسرب ظاهر من الأنابيب', 'Visible pipe leak'),
    option('low_pressure', 'ضعف تدفق الماء', 'Low water flow'),
    option('no_water', 'انقطاع وصول الماء', 'No water supply'),
    option('noise', 'صوت غير معتاد في الأنابيب', 'Unusual pipe noise'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],

  faucet: [
    option('leak', 'تسرب من الخلاط أو الوصلات', 'Tap or connection leak'),
    option('low_pressure', 'تدفق الماء ضعيف', 'Weak water flow'),
    option('no_water', 'لا يصل الماء', 'No water'),
    option(
      'stiff_handle',
      'المقبض عالق أو لا يغلق جيدًا',
      'Handle sticks or does not close properly',
    ),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  sink: [
    option('leak', 'تسرب أسفل الحوض', 'Leak underneath the sink'),
    option('blocked', 'تصريف بطيء أو انسداد', 'Slow or blocked drainage'),
    option('odor', 'رائحة غير معتادة', 'Unusual smell'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  toilet: [
    option('leak', 'تسرب ظاهر', 'Visible leak'),
    option('blocked', 'انسداد أو تصريف بطيء', 'Blocked or slow drainage'),
    option('keeps_running', 'استمرار نزول الماء إلى المرحاض', 'Water keeps running into the bowl'),
    option('not_filling', 'صندوق الطرد لا يمتلئ', 'Cistern does not fill'),
    option('weak_flush', 'دفع الماء ضعيف', 'Weak flush'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  drain: [
    option('blocked', 'انسداد أو تصريف بطيء', 'Blocked or slow drainage'),
    option('backup', 'رجوع الماء من المصرف', 'Water backs up from the drain'),
    option('odor', 'رائحة غير معتادة', 'Unusual smell'),
    option('leak', 'تسرب ظاهر', 'Visible leak'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
  water_heater: [
    option('no_hot_water', 'الماء لا يسخن', 'Water does not heat'),
    option('leak', 'تسرب ماء ظاهر', 'Visible water leak'),
    option('temperature', 'حرارة الماء غير ثابتة', 'Unstable water temperature'),
    option('noise', 'صوت غير معتاد', 'Unusual noise'),
    option('other', 'ملاحظة أخرى', 'Another observation'),
  ],
};
const detailOptions: Partial<Record<IntakeSpecialty, Record<string, IntakeQuestionOption[]>>> = {
  electrical: {
    fan: [
      option('ceiling', 'مروحة سقف', 'Ceiling fan'),
      option('wall', 'مروحة حائط', 'Wall fan'),
      option('standing', 'مروحة أرضية أو عمود', 'Floor or pedestal fan'),
      option('desk', 'مروحة مكتبية', 'Desk fan'),
    ],
    lighting: [
      option('bulbs', 'لمبات', 'Light bulbs'),
      option('spotlights', 'سبوتات سقفية', 'Ceiling spotlights'),
      option('chandelier', 'ثريا', 'Chandelier'),
      option('ceiling_fixture', 'وحدة إنارة سقفية أو حائطية', 'Ceiling or wall light fixture'),
      option('led_strip', 'شريط إنارة LED', 'LED strip'),
      option('outdoor', 'كشاف أو إنارة خارجية', 'Outdoor floodlight or lighting'),
    ],
    outlet: [
      option('wall_socket', 'مقبس كهرباء', 'Wall socket'),
      option('switch', 'مفتاح إنارة', 'Light switch'),
      option('dimmer', 'مفتاح تعتيم', 'Dimmer switch'),
      option('combined', 'مجموعة مقابس ومفاتيح', 'Combined socket and switch plate'),
    ],
    exhaust_fan: [
      option('bathroom', 'شفاط حمام', 'Bathroom extractor'),
      option('kitchen', 'شفاط مطبخ', 'Kitchen extractor'),
      option('window', 'شفاط شباك', 'Window extractor'),
    ],
    wiring: [
      option('new_point', 'إضافة نقطة كهرباء', 'Additional electrical point'),
      option('cable', 'تمديد أو تغيير كابل', 'Install or replace cable'),
      option('circuit', 'دائرة كهربائية', 'Electrical circuit'),
      option('full_network', 'شبكة كهرباء كاملة', 'Complete electrical network'),
    ],
  },
  'ac-repair': {
    fridge: [
      option('single_door', 'براد بباب واحد', 'Single-door refrigerator'),
      option('two_door', 'براد ببابين', 'Two-door refrigerator'),
      option('side_by_side', 'براد بأبواب جانبية', 'Side-by-side refrigerator'),
      option('built_in', 'براد مدمج', 'Built-in refrigerator'),
      option('commercial', 'براد عرض أو تجاري', 'Display or commercial refrigerator'),
    ],
    freezer: [
      option('chest', 'فريزر أفقي', 'Chest freezer'),
      option('upright', 'فريزر عمودي', 'Upright freezer'),
      option('commercial', 'فريزر تجاري', 'Commercial freezer'),
    ],
  },
  plumbing: {
    faucet: [
      option('kitchen', 'خلاط مطبخ', 'Kitchen mixer'),
      option('basin', 'خلاط مغسلة', 'Basin mixer'),
      option('shower', 'خلاط دش', 'Shower mixer'),
      option('outdoor', 'حنفية خارجية', 'Outdoor tap'),
    ],
    sink_toilet: [option('sink', 'حوض', 'Sink'), option('toilet', 'مرحاض', 'Toilet')],
    water_heater: [
      option('electric', 'سخان كهربائي', 'Electric water heater'),
      option('gas', 'سخان غاز', 'Gas water heater'),
      option('solar', 'خزان سخان شمسي', 'Solar water heater tank'),
    ],
    pump: [
      option('pump', 'مضخة ماء', 'Water pump'),
      option('tank', 'خزان ماء', 'Water tank'),
      option('pressure_system', 'مجموعة ضغط ماء', 'Water pressure system'),
    ],
  },
  cleaning: {
    upholstery: [
      option('sofa', 'كنبة أو طقم كنب', 'Sofa or sofa set'),
      option('chairs', 'كراسي مبطنة', 'Upholstered chairs'),
      option('majlis', 'جلسة أرضية', 'Floor seating'),
    ],
    windows: [
      option('internal', 'زجاج داخلي سهل الوصول', 'Accessible interior glazing'),
      option('external', 'زجاج خارجي', 'Exterior glazing'),
      option('shopfront', 'واجهة محل', 'Shopfront glazing'),
    ],
  },
  carpentry: {
    furniture: [
      option('flat_pack', 'أثاث جاهز للفك والتركيب', 'Flat-pack furniture'),
      option('solid_wood', 'أثاث خشب', 'Wooden furniture'),
      option('laminated', 'أثاث خشب صناعي', 'Engineered wood furniture'),
    ],
    door: [
      option('interior', 'باب غرفة', 'Interior door'),
      option('entrance', 'باب مدخل', 'Entrance door'),
      option('sliding', 'باب سحب', 'Sliding door'),
    ],
  },
  painting: {
    gypsum: [
      option('suspended_ceiling', 'سقف معلق', 'Suspended ceiling'),
      option('partition', 'قاطع جبس', 'Gypsum partition'),
      option('cornice', 'كرانيش أو زخارف', 'Cornices or decorative details'),
    ],
  },
};

function enrichBaseTemplate(template: IntakeTemplate): IntakeTemplate {
  const subtypeOptions = detailOptions[template.specialty];
  const questions = template.questions.flatMap((original): IntakeQuestionRule[] => {
    const rule = { ...original };
    if (rule.id === 'symptom') {
      rule.kind = 'multi_choice';
      rule.help = text(
        'اختر كل الأعراض التي لاحظتها في هذا العمل. لا تختبر الجهاز للوصول إلى إجابة.',
        'Select all symptoms you have noticed for this item. Do not test equipment to answer.',
      );
      if (template.specialty === 'electrical') rule.optionsByAsset = electricalSymptoms;
      if (template.specialty === 'plumbing') rule.optionsByAsset = plumbingSymptoms;
    }
    if (rule.id === 'symptom' && template.specialty === 'ac-repair')
      rule.optionsByAsset = {
        fridge: [
          option('not_cooling', 'التبريد ضعيف أو متوقف', 'Insufficient or no cooling'),
          option('ice', 'تراكم ثلج غير معتاد', 'Unusual ice buildup'),
          option('water_leak', 'تسرب ماء', 'Water leak'),
          option('noise', 'صوت غير معتاد', 'Unusual noise'),
          option('door_seal', 'الباب لا يغلق بإحكام', 'Door does not seal'),
          option('no_power', 'لا يعمل', 'Does not turn on'),
          option('error_code', 'رمز خطأ ظاهر', 'Visible error code'),
          option('other', 'ملاحظة أخرى', 'Another observation'),
        ],
        freezer: [
          option('not_cooling', 'لا يجمد كالمعتاد', 'Does not freeze as usual'),
          option('ice', 'تراكم ثلج زائد', 'Excess ice buildup'),
          option('water_leak', 'تسرب ماء', 'Water leak'),
          option('noise', 'صوت غير معتاد', 'Unusual noise'),
          option('door_seal', 'الباب لا يغلق بإحكام', 'Door does not seal'),
          option('no_power', 'لا يعمل', 'Does not turn on'),
          option('error_code', 'رمز خطأ ظاهر', 'Visible error code'),
          option('other', 'ملاحظة أخرى', 'Another observation'),
        ],
      };
    if (rule.id === 'asset')
      return [
        rule,
        ...(subtypeOptions
          ? [
              choice(
                'assetType',
                'ما النوع التفصيلي للقطعة أو الخدمة؟',
                'What is the detailed item or service type?',
                [],
                {
                  when: { questionId: 'asset', values: Object.keys(subtypeOptions) },
                  dependsOn: ['asset'],
                  optionsByAsset: subtypeOptions,
                  ...(template.specialty === 'plumbing' ? { retiredValues: ['tank'] } : {}),
                },
              ),
            ]
          : []),
        {
          id: 'assetDetails',
          group: 'scope',
          kind: 'text',
          label: text('حدد القطعة أو الخدمة المطلوبة', 'Specify the item or service needed'),
          required: true,
          allowUnknown: true,
          maxLength: 300,
          when: { questionId: 'asset', values: ['other'] },
          dependsOn: ['asset'],
          inspectionWhenUnknown: true,
        },
      ];
    if (rule.id === 'symptom')
      return [
        rule,
        choice(
          'symptomSince',
          'منذ متى لاحظت هذه المشكلة؟',
          'When did you first notice the problem?',
          [
            option('today', 'اليوم', 'Today'),
            option('days', 'منذ عدة أيام', 'A few days ago'),
            option('weeks', 'منذ أسابيع', 'Several weeks ago'),
            option('longer', 'منذ فترة أطول', 'Longer ago'),
            option(
              'after_work',
              'بعد تركيب أو صيانة سابقة',
              'After previous installation or maintenance',
            ),
          ],
          {
            workTypes: ['repair'],
            dependsOn: ['asset', 'assetType', 'symptom'],
            inspectionWhenUnknown: false,
          },
        ),
        choice(
          'symptomFrequency',
          'كيف تتكرر المشكلة بحسب ملاحظتك؟',
          'How often have you noticed the problem?',
          [
            option('constant', 'موجودة طوال الوقت', 'Constantly'),
            option('intermittent', 'تظهر وتختفي', 'Intermittently'),
            option('during_use', 'عند الاستخدام فقط', 'Only during use'),
            option('specific_condition', 'في ظرف محدد', 'Under a specific condition'),
          ],
          {
            workTypes: ['repair'],
            dependsOn: ['asset', 'assetType', 'symptom'],
            inspectionWhenUnknown: false,
          },
        ),
        {
          id: 'symptomCondition',
          group: 'scope',
          kind: 'text',
          label: text('في أي ظرف تظهر المشكلة؟', 'Under what condition does the problem occur?'),
          required: true,
          allowUnknown: true,
          maxLength: 300,
          when: { questionId: 'symptomFrequency', values: ['specific_condition'] },
          dependsOn: ['symptomFrequency'],
          inspectionWhenUnknown: false,
        },
        {
          id: 'symptomDetails',
          group: 'scope',
          kind: 'text',
          label: text(
            'صف الملاحظة الأخرى كما تراها',
            'Describe the other observation in your own words',
          ),
          required: true,
          allowUnknown: true,
          maxLength: 500,
          when: { questionId: 'symptom', values: ['other'] },
          dependsOn: ['asset', 'symptom'],
          inspectionWhenUnknown: true,
        },
      ];
    return [rule];
  });
  return { ...template, questions };
}
function enrichAdditionalTemplate(template: IntakeTemplate): IntakeTemplate {
  const baseDetails = enrichBaseTemplate({ ...template, specialty: template.specialty }).questions;
  // Reuse the observational follow-ups while retaining each extension's own subtype data.
  const additions = new Set([
    'assetDetails',
    'symptomSince',
    'symptomFrequency',
    'symptomCondition',
    'symptomDetails',
  ]);
  const byId = new Map(template.questions.map((question) => [question.id, question]));
  return {
    ...template,
    questions: baseDetails
      .filter((question) => byId.has(question.id) || additions.has(question.id))
      .map((question) => byId.get(question.id) ?? question),
  };
}
const specialtyActionPrompts: Partial<
  Record<IntakeSpecialty, IntakeQuestionRule['labelsByWorkType']>
> = {
  gardening: {
    install: text('ما الذي تريد زراعته أو تجهيزه؟', 'What would you like planted or set up?'),
    project: text(
      'ما المساحة التي تريد تنسيقها أو تجهيزها؟',
      'Which area would you like landscaped or prepared?',
    ),
  },
  masonry: {
    install: text('ما الذي تريد بناؤه أو تنفيذه؟', 'What would you like built?'),
    project: text('ما أعمال البناء المطلوبة؟', 'Which building works are needed?'),
  },
  painting: {
    install: text(
      'ما السطح الذي تريد دهانه أو تجهيزه؟',
      'Which surface would you like painted or finished?',
    ),
    replace: text(
      'ما التشطيب الذي تريد تجديده أو استبداله؟',
      'Which finish would you like renewed or replaced?',
    ),
  },
  'tile-polishing': {
    clean: text(
      'ما السطح الذي تريد تنظيفه أو تلميعه؟',
      'Which surface would you like cleaned or polished?',
    ),
    maintenance: text(
      'ما السطح الذي يحتاج إلى جلي أو تلميع؟',
      'Which surface needs restoration or polishing?',
    ),
  },
  upholstery: {
    replace: text('ما القطعة التي تريد تغيير تنجيدها؟', 'Which item would you like reupholstered?'),
  },
};
function withSpecialtyWording(template: IntakeTemplate): IntakeTemplate {
  const labels = specialtyActionPrompts[template.specialty];
  return {
    ...template,
    questions: template.questions
      .flatMap((question): IntakeQuestionRule[] => {
        if (question.id === 'materialsProvider') return [...installationScope, question];
        if (question.id === 'brandModel')
          return [
            question,
            choice(
              'lastMaintenance',
              'متى أُجريت آخر صيانة؟',
              'When was the equipment last serviced?',
              [
                option('recent', 'خلال الأشهر الستة الماضية', 'Within the past six months'),
                option('year', 'منذ ستة أشهر إلى سنة', 'Six to twelve months ago'),
                option('older', 'منذ أكثر من سنة', 'Over a year ago'),
                option('never', 'هذه أول صيانة', 'First service'),
              ],
              {
                workTypes: ['maintenance'],
                required: false,
                when: question.when,
                dependsOn: ['asset'],
              },
            ),
          ];
        if (question.id === 'asset')
          return [
            {
              ...question,
              kind: 'multi_choice',
              help: text(
                'أضف عملًا منفصلًا إذا اختلفت التفاصيل.',
                'Use separate items for different details.',
              ),
              labelsByWorkType: { ...question.labelsByWorkType, ...labels },
            },
          ];
        if (question.id === 'symptom')
          return [
            {
              ...question,
              labelsByWorkType: {
                maintenance: text(
                  'هل لاحظت شيئًا يستدعي الانتباه أثناء الصيانة؟',
                  'Have you noticed anything that needs attention during maintenance?',
                ),
                inspect: text(
                  'هل لاحظت ما يدفعك لطلب المعاينة؟',
                  'Have you noticed anything that prompted this inspection?',
                ),
                ...question.labelsByWorkType,
              },
            },
          ];
        if (question.id === 'scopeDetails')
          return [
            {
              ...question,
              labelsByWorkType: {
                install: text(
                  'صف العمل الجديد والنتيجة التي تريد الوصول إليها',
                  'Describe the new work and the result you would like',
                ),
                replace: text(
                  'حدد ما تريد استبداله والنتيجة المطلوبة',
                  'Describe what should be replaced and the desired result',
                ),
                repair: text(
                  'صف العطل أو المشكلة التي لاحظتها في هذه القطعة',
                  'Describe the fault or problem you have observed with this item',
                ),
                ...question.labelsByWorkType,
              },
            },
          ];
        return [question];
      })
      .sort((a, b) => questionOrder[a.group] - questionOrder[b.group]),
  };
}
// Start with the requested work. The server still places applicable safety
// questions first, before any work or property details.
const questionOrder: Record<IntakeQuestion['group'], number> = {
  safety: 0,
  scope: 1,
  property: 2,
  supply: 3,
  urgency: 4,
};
const templates: readonly IntakeTemplate[] = [
  ...baseTemplates.map(enrichBaseTemplate),
  ...EXTENDED_INTAKE_TEMPLATES.map(enrichAdditionalTemplate),
].map(withSpecialtyWording);
