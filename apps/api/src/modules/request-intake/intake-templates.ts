import {
  INTAKE_TEMPLATE_VERSION,
  SERVICE_SPECIALTIES,
  type IntakeAnswers,
  type IntakeLocalizedText,
  type IntakeQuestion,
  type IntakeQuestionOption,
  type IntakeSpecialty,
  type IntakeTemplateSummary,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';

export interface IntakeQuestionRule extends IntakeQuestion {
  workTypes?: readonly IntakeWorkType[];
  when?: { questionId: string; values: readonly string[] };
  dependsOn?: readonly string[];
  inspectionWhenUnknown?: boolean;
  inspectionValues?: readonly string[];
}
export interface IntakeTemplate extends IntakeTemplateSummary {
  questions: readonly IntakeQuestionRule[];
}
const text = (ar: string, en: string): IntakeLocalizedText => ({ ar, en });
const specialtyLabel = (slug: IntakeSpecialty): IntakeLocalizedText => {
  const entry = SERVICE_SPECIALTIES.find((specialty) => specialty.slug === slug);
  if (!entry) throw new Error('Unsupported intake specialty');
  return text(entry.labelAr, entry.labelEn);
};
const option = (value: string, ar: string, en: string): IntakeQuestionOption => ({
  value,
  label: text(ar, en),
});
function choice(
  id: string,
  ar: string,
  en: string,
  options: IntakeQuestionOption[],
  extra: Partial<IntakeQuestionRule> = {},
): IntakeQuestionRule {
  return {
    id,
    group: 'scope',
    kind: 'single_choice',
    label: text(ar, en),
    required: true,
    allowUnknown: true,
    options: [...options, { ...option('unknown', 'لا أعرف', 'I do not know'), exclusive: true }],
    inspectionWhenUnknown: true,
    ...extra,
  };
}
function number(
  id: string,
  ar: string,
  en: string,
  max: number,
  extra: Partial<IntakeQuestionRule> = {},
): IntakeQuestionRule {
  return {
    id,
    group: 'scope',
    kind: 'number',
    label: text(ar, en),
    required: true,
    allowUnknown: true,
    min: 1,
    max,
    inspectionWhenUnknown: true,
    ...extra,
  };
}
const repairWork: IntakeWorkType[] = ['repair', 'maintenance', 'inspect'];
const installationWork: IntakeWorkType[] = ['install', 'replace', 'project'];
const hazards: IntakeQuestionRule = choice(
  'hazards',
  'هل لاحظت بالفعل أي علامة خطر؟',
  'Have you already noticed any danger signs?',
  [
    { ...option('none', 'لم ألاحظ علامات خطر', 'No danger signs noticed'), exclusive: true },
    option('smoke_or_fire', 'دخان أو حريق', 'Smoke or fire'),
    option('electric_shock', 'صعق أو شرر كهربائي', 'Electric shock or sparks'),
    option('gas_smell', 'رائحة غاز', 'Gas smell'),
    option('water_near_power', 'ماء قرب الكهرباء', 'Water near electricity'),
    option('unstable_structure', 'جزء معرض للسقوط أو الانهيار', 'A part may fall or collapse'),
  ],
  {
    kind: 'multi_choice',
    group: 'safety',
    help: text(
      'أجب عما لاحظته فقط. لا تفتح الأجهزة ولا تختبر الأسلاك أو تتسلق للتأكد.',
      'Report only what you have already noticed. Do not open equipment, test wires, or climb to check.',
    ),
  },
);
const commonStart: readonly IntakeQuestionRule[] = [
  hazards,
  choice(
    'propertyType',
    'ما نوع المكان؟',
    'What type of property is this?',
    [
      option('apartment', 'شقة', 'Apartment'),
      option('house', 'منزل أو فيلا', 'House or villa'),
      option('office', 'مكتب', 'Office'),
      option('shop', 'محل تجاري', 'Shop'),
      option('building', 'مبنى كامل', 'Whole building'),
      option('outdoor', 'مكان خارجي', 'Outdoor space'),
      option('other', 'مكان آخر', 'Other property'),
    ],
    { group: 'property', inspectionWhenUnknown: false },
  ),
  choice(
    'workArea',
    'أين سيجري العمل داخل المكان؟',
    'Where in the property is the work needed?',
    [
      option('kitchen', 'المطبخ', 'Kitchen'),
      option('bathroom', 'الحمام', 'Bathroom'),
      option('room', 'غرفة أو مساحة داخلية', 'Room or indoor space'),
      option('roof', 'السطح', 'Roof'),
      option('outdoor', 'مكان خارجي', 'Outdoor space'),
      option('whole_property', 'عدة أماكن أو العقار كاملًا', 'Several areas or the whole property'),
      option('other', 'مكان آخر', 'Another area'),
    ],
    { group: 'property', inspectionWhenUnknown: false },
  ),
];
const commonEnd: readonly IntakeQuestionRule[] = [
  choice(
    'materialsProvider',
    'من سيؤمن المواد أو القطع المطلوبة؟',
    'Who will supply materials or replacement parts?',
    [
      option('customer', 'أنا أوفرها', 'I will supply them'),
      option(
        'provider',
        'المهني بعد موافقتي على التكلفة',
        'The professional, after I approve the cost',
      ),
    ],
    {
      group: 'supply',
      inspectionWhenUnknown: false,
      help: text(
        'يشمل المواد والقطع فقط. أدوات العمل المهنية مسؤولية مقدم الخدمة؛ شراء القطع يحتاج موافقتك.',
        'This covers materials and parts. The professional brings work tools; purchases require your approval.',
      ),
    },
  ),
  choice(
    'urgency',
    'متى تحتاج الخدمة؟',
    'How urgent is the service?',
    [
      option('regular', 'خدمة عادية بموعد مناسب', 'Regular service at a suitable time'),
      option('urgent', 'مستعجلة حسب توفر المهنيين', 'Urgent, subject to professional availability'),
      option('emergency', 'خطر فوري أو طارئ لا يحتمل الانتظار', 'Immediate danger or an emergency'),
    ],
    { group: 'urgency', inspectionWhenUnknown: false },
  ),
];
const quantity = number(
  'quantity',
  'كم عدد القطع أو النقاط تقريبًا؟',
  'Approximately how many items or points?',
  1000,
  { integer: true, dependsOn: ['asset'] },
);
const brandModel: IntakeQuestionRule = {
  id: 'brandModel',
  group: 'scope',
  kind: 'text',
  label: text('العلامة والطراز إن كنت تعرفهما', 'Brand and model, if known'),
  help: text(
    'انسخ البيانات الظاهرة فقط؛ لا تفتح الجهاز للبحث عنها.',
    'Use only visible information; do not open the equipment to find it.',
  ),
  required: false,
  allowUnknown: true,
  maxLength: 120,
  dependsOn: ['asset'],
};
const connections = choice(
  'existingConnections',
  'هل توجد تجهيزات ظاهرة في مكان التركيب؟',
  'Are connections visibly available at the installation location?',
  [
    option('ready', 'توجد تجهيزات مستخدمة سابقًا', 'Previously used connections are present'),
    option('partial', 'توجد بعض التجهيزات', 'Some connections are present'),
    option('none', 'لا توجد تجهيزات ظاهرة', 'No connections are visible'),
  ],
  { workTypes: installationWork, dependsOn: ['asset'], inspectionValues: ['partial', 'none'] },
);
const area = number(
  'area',
  'ما المساحة التقريبية إن كنت تعرفها؟',
  'What is the approximate area, if known?',
  100000,
  {
    unit: text('م² تقريبًا', 'approx. m²'),
    dependsOn: ['asset'],
  },
);
const furnished = choice(
  'furnished',
  'هل المكان مفروش أثناء العمل؟',
  'Will the space be furnished during the work?',
  [
    option('yes', 'نعم', 'Yes'),
    option('partial', 'جزئيًا', 'Partly'),
    option('no', 'لا، المكان فارغ', 'No, the space is empty'),
  ],
  { inspectionWhenUnknown: false },
);

const templates: readonly IntakeTemplate[] = [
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
      choice('asset', 'ما الجزء المطلوب العمل عليه؟', 'What needs work?', [
        option('faucet', 'حنفية أو خلاط', 'Tap or mixer'),
        option('sink_toilet', 'حوض أو مرحاض', 'Sink or toilet'),
        option('drain', 'مصرف أو مجرى ماء', 'Drain'),
        option('water_heater', 'سخان ماء', 'Water heater'),
        option('pump', 'مضخة أو خزان', 'Pump or tank'),
        option('pipes', 'أنابيب أو شبكة تمديدات', 'Pipes or plumbing network'),
        option('other', 'جزء آخر', 'Another item'),
      ]),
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
        { workTypes: [...repairWork, 'clean'], dependsOn: ['asset'] },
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
      connections,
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
        { workTypes: repairWork, dependsOn: ['asset'] },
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
      connections,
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
        { workTypes: repairWork, dependsOn: ['asset'] },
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
        { workTypes: installationWork, dependsOn: ['asset'], inspectionValues: ['multiple'] },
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
      { ...area, when: { questionId: 'asset', values: ['property', 'rooms', 'carpet'] } },
      { ...quantity, when: { questionId: 'asset', values: ['upholstery', 'windows', 'other'] } },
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
        { workTypes: repairWork, dependsOn: ['asset'], inspectionValues: ['water_damage'] },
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
  if (!question.when) return true;
  const value = answers[question.when.questionId];
  return typeof value === 'string' && question.when.values.includes(value);
}
export function publicIntakeQuestion(rule: IntakeQuestionRule): IntakeQuestion {
  const {
    workTypes: _workTypes,
    when: _when,
    dependsOn: _dependsOn,
    inspectionWhenUnknown: _inspectionWhenUnknown,
    inspectionValues: _inspectionValues,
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
