import { SERVICE_SPECIALTIES } from '../service-catalog';
import {
  type IntakeAnswerValue,
  type IntakeLocalizedText,
  type IntakeQuestion,
  type IntakeQuestionOption,
  type IntakeSpecialty,
  type IntakeTemplateSummary,
  type IntakeWorkType,
} from '../request-intake';

export interface IntakeQuestionRule extends IntakeQuestion {
  workTypes?: readonly IntakeWorkType[];
  /** A saved draft can still display and clear a retired choice. */
  retiredValues?: readonly string[];
  when?: { questionId: string; values: readonly string[] };
  dependsOn?: readonly string[];
  inspectionWhenUnknown?: boolean;
  inspectionValues?: readonly string[];
  /** Optional device-specific observations; unknown remains available. */
  optionsByAsset?: Readonly<Record<string, readonly IntakeQuestionOption[]>>;
  labelsByWorkType?: Partial<Record<IntakeWorkType, IntakeLocalizedText>>;
}
export interface IntakeTemplate extends IntakeTemplateSummary {
  questions: readonly IntakeQuestionRule[];
}
export const text = (ar: string, en: string): IntakeLocalizedText => ({ ar, en });
export const specialtyLabel = (slug: IntakeSpecialty): IntakeLocalizedText => {
  const entry = SERVICE_SPECIALTIES.find((specialty) => specialty.slug === slug);
  if (!entry) throw new Error('Unsupported intake specialty');
  return text(entry.labelAr, entry.labelEn);
};
export function choiceValues(value: IntakeAnswerValue | undefined): string[] {
  return typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
}
export const option = (value: string, ar: string, en: string): IntakeQuestionOption => ({
  value,
  label: text(ar, en),
});
export const unknownOption = { ...option('unknown', 'لا أعرف', 'I do not know'), exclusive: true };
export function choice(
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
    options: [...options, unknownOption],
    inspectionWhenUnknown: true,
    ...extra,
  };
}
export function number(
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
export const repairWork: IntakeWorkType[] = ['repair', 'maintenance', 'inspect'];
export const installationWork: IntakeWorkType[] = ['install', 'replace', 'project'];
export const hazards: IntakeQuestionRule = choice(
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
export const commonStart: readonly IntakeQuestionRule[] = [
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
      option('bedroom', 'غرفة نوم', 'Bedroom'),
      option('living_room', 'غرفة المعيشة', 'Living room'),
      option('entrance', 'المدخل أو الممر', 'Entrance or corridor'),
      option('balcony', 'شرفة', 'Balcony'),
      option('roof', 'السطح', 'Roof'),
      option('outdoor', 'مكان خارجي', 'Outdoor space'),
      option('whole_property', 'عدة أماكن أو العقار كاملًا', 'Several areas or the whole property'),
      option('other', 'مكان آخر', 'Another area'),
    ],
    {
      group: 'property',
      kind: 'multi_choice',
      inspectionWhenUnknown: false,
      help: text(
        'اختر كل الأماكن التي يشملها هذا العمل. إذا اختلف العدد أو العطل بين مكان وآخر، أضف عملًا مستقلًا لكل مكان.',
        'Select every area for this item. If the quantity or problem differs by area, add a separate work item for each area.',
      ),
    },
  ),
  {
    id: 'locationDetails',
    group: 'property',
    kind: 'text',
    required: false,
    allowUnknown: true,
    label: text(
      'حدد الغرفة أو الموضع لتسهيل وصول المهني',
      'Identify the room or position for the professional',
    ),
    help: text(
      'مثل غرفة النوم الرئيسية، الحمام الثاني، أو إنارة المدخل.',
      'For example: main bedroom, second bathroom, or entrance lights.',
    ),
    maxLength: 200,
  },
];
export const commonEnd: readonly IntakeQuestionRule[] = [
  choice(
    'inspectionGoal',
    'ما الذي تريد معرفته من المعاينة؟',
    'What should the inspection establish?',
    [
      option('condition', 'تقييم الحالة الحالية', 'Current condition'),
      option('cause', 'سبب المشكلة', 'Cause of a problem'),
      option('feasibility', 'إمكانية تنفيذ عمل جديد', 'Feasibility of new work'),
      option('estimate', 'نطاق العمل وتكلفته المتوقعة', 'Scope and estimated cost'),
    ],
    { workTypes: ['inspect'], kind: 'multi_choice', required: false, dependsOn: ['asset'] },
  ),
  choice(
    'projectStage',
    'إلى أي مرحلة وصل المشروع؟',
    'What stage has the project reached?',
    [
      option('planning', 'ما زلت أحدد احتياجاتي', 'Still defining the requirements'),
      option('ready', 'أعرف المطلوب وأريد بدء التنفيذ', 'Ready to start with a defined scope'),
      option('started', 'بدأ العمل وأحتاج إلى استكماله', 'Work has started and needs completing'),
    ],
    { workTypes: ['project'], required: false },
  ),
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
      labelsByWorkType: {
        clean: text('من سيوفر مواد التنظيف؟', 'Who will supply the cleaning products?'),
        maintenance: text(
          'من سيوفر مستلزمات الصيانة؟',
          'Who will supply the maintenance materials?',
        ),
        project: text('من سيوفر مواد المشروع؟', 'Who will supply the project materials?'),
        install: text(
          'من سيوفر القطع أو مواد التركيب الجديد؟',
          'Who will supply the new items or installation materials?',
        ),
        replace: text(
          'من سيوفر القطع أو المواد البديلة؟',
          'Who will supply the replacement items or materials?',
        ),
        repair: text(
          'من سيؤمن قطع الإصلاح بعد تحديدها؟',
          'Who will supply repair parts once they are identified?',
        ),
      },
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
export const quantity = number(
  'quantity',
  'كم عدد القطع أو النقاط تقريبًا؟',
  'Approximately how many items or points?',
  1000,
  {
    integer: true,
    dependsOn: ['asset', 'assetType'],
    labelsByWorkType: {
      inspect: text('كم قطعة تريد فحصها؟', 'How many items should be inspected?'),
      maintenance: text('كم قطعة تحتاج إلى صيانة؟', 'How many items need maintenance?'),
      clean: text('كم قطعة تريد تنظيفها؟', 'How many items need cleaning?'),
      install: text(
        'كم عدد القطع أو النقاط التي تريد تركيبها؟',
        'How many items or points would you like installed?',
      ),
      replace: text(
        'كم عدد القطع أو النقاط التي تريد استبدالها؟',
        'How many items or points would you like replaced?',
      ),
      repair: text(
        'كم عدد القطع أو النقاط التي تحتاج إلى إصلاح؟',
        'How many items or points need repair?',
      ),
    },
  },
);
export const brandModel: IntakeQuestionRule = {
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
  labelsByWorkType: {
    install: text(
      'العلامة والطراز للقطعة الجديدة إن كنت تعرفهما',
      'Brand and model of the new item, if known',
    ),
    replace: text(
      'العلامة والطراز للقطعة البديلة إن كنت تعرفهما',
      'Brand and model of the replacement item, if known',
    ),
  },
};

/** Installation collects the proposed work location and preparation, never fault history. */
export const installationScope: readonly IntakeQuestionRule[] = [
  choice(
    'installationSite',
    'ما حالة المكان المخصص للعمل الجديد؟',
    'What is the condition of the location for the new work?',
    [
      option(
        'new_location',
        'مكان جديد لم يجهز لهذا العمل',
        'A new location that has not been prepared',
      ),
      option(
        'prepared_location',
        'المكان مجهز أو مخصص للعمل المطلوب',
        'The location is prepared or designated for this work',
      ),
      option(
        'existing_item',
        'توجد قطعة أو تجهيزات حالية في موضع العمل',
        'An existing item or installation occupies the location',
      ),
    ],
    {
      workTypes: ['install', 'replace'],
      dependsOn: ['asset', 'assetType'],
      inspectionWhenUnknown: true,
      labelsByWorkType: {
        replace: text(
          'ما حالة المكان الذي سيجري فيه الاستبدال؟',
          'What is the condition of the replacement location?',
        ),
      },
    },
  ),
  choice(
    'removalNeeded',
    'هل تريد إزالة أو فك القطعة الحالية ضمن هذا الطلب؟',
    'Should this request include removal of the existing item?',
    [
      option('yes', 'نعم، يشمل الفك أو الإزالة', 'Yes, include dismantling or removal'),
      option(
        'no',
        'لا، سأجهز المكان قبل الموعد',
        'No, I will prepare the location before the appointment',
      ),
    ],
    {
      workTypes: ['install', 'replace'],
      when: { questionId: 'installationSite', values: ['existing_item'] },
      dependsOn: ['asset', 'assetType', 'installationSite'],
    },
  ),
  {
    id: 'installationDetails',
    group: 'scope',
    kind: 'text',
    label: text(
      'هل لديك تفاصيل إضافية عن النتيجة المطلوبة؟',
      'Any additional details about the desired result?',
    ),
    help: text(
      'اذكر التوزيع أو الشكل أو متطلبات التركيب إن كانت معروفة.',
      'Describe the layout, appearance or installation requirements, if known.',
    ),
    required: false,
    allowUnknown: true,
    maxLength: 500,
    workTypes: ['install', 'replace'],
    dependsOn: ['asset', 'assetType'],
  },
];
export const connections = choice(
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
export const area = number(
  'area',
  'ما المساحة التقريبية إن كنت تعرفها؟',
  'What is the approximate area, if known?',
  100000,
  {
    unit: text('م² تقريبًا', 'approx. m²'),
    dependsOn: ['asset'],
  },
);
export const furnished = choice(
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
