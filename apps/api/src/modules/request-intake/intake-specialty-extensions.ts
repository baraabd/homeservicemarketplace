import {
  INTAKE_TEMPLATE_VERSION,
  type IntakeSpecialty,
  type IntakeWorkType,
} from '@homeservicemarketplace/contracts';
import {
  type IntakeQuestionRule,
  type IntakeTemplate,
  area,
  brandModel,
  choice,
  commonEnd,
  commonStart,
  connections,
  furnished,
  installationWork,
  number,
  option,
  quantity,
  repairWork,
  specialtyLabel,
  text,
} from './intake-template-helpers';

type Choice = readonly [value: string, ar: string, en: string];
type Choices = readonly Choice[];
const options = (values: Choices) => values.map(([value, ar, en]) => option(value, ar, en));
const other: Choice = ['other', 'نوع آخر', 'Another type'];
const observedOther: Choice = ['other', 'ملاحظة أخرى', 'Another observation'];
const standardWork: readonly IntakeWorkType[] = [
  'repair',
  'install',
  'replace',
  'maintenance',
  'inspect',
  'project',
];

const access = choice(
  'access',
  'كيف يمكن الوصول إلى مكان العمل؟',
  'How can the work area be accessed?',
  [
    option('ground', 'من مستوى الأرض أو داخل المكان', 'From ground level or indoors'),
    option('stairs', 'عبر درج داخل المبنى', 'Via stairs inside the building'),
    option('roof', 'على سطح أو واجهة مرتفعة', 'On a roof or elevated facade'),
    option(
      'restricted',
      'يحتاج تنسيقًا مع إدارة المبنى',
      'Building management coordination is needed',
    ),
  ],
  { inspectionWhenUnknown: false, inspectionValues: ['roof', 'restricted'] },
);

const dimensions: IntakeQuestionRule = {
  id: 'dimensions',
  group: 'scope',
  kind: 'text',
  required: false,
  allowUnknown: true,
  label: text('الأبعاد التقريبية إن كانت معروفة', 'Approximate dimensions, if known'),
  help: text(
    'اكتب الطول والعرض والوحدة إن عرفتها. لا تتسلق أو تفك القطعة للقياس.',
    'Include length, width and unit if known. Do not climb or dismantle anything to measure it.',
  ),
  maxLength: 180,
  dependsOn: ['asset'],
};

interface SpecialtyDefinition {
  specialty: IntakeSpecialty;
  assets: Choices;
  details: Readonly<Record<string, Choices>>;
  symptoms?: Choices;
  symptomsByAsset?: Readonly<Record<string, Choices>>;
  symptomWorkTypes?: readonly IntakeWorkType[];
  additionalHazards?: Choices;
  allowedWorkTypes?: readonly IntakeWorkType[];
  measure?: 'area' | 'quantity';
  equipment?: boolean;
  questions?: readonly IntakeQuestionRule[];
}

function template(definition: SpecialtyDefinition): IntakeTemplate {
  const detailedAssets = Object.keys(definition.details);
  const allDetails = new Map(
    Object.values(definition.details)
      .flatMap((values) => options(values))
      .map((item) => [item.value, item]),
  );
  const symptoms = definition.symptoms ?? [];
  return {
    specialty: definition.specialty,
    version: INTAKE_TEMPLATE_VERSION,
    label: specialtyLabel(definition.specialty),
    allowedWorkTypes: [...(definition.allowedWorkTypes ?? standardWork)],
    questions: [
      ...commonStart.map((question) =>
        question.id === 'hazards' && definition.additionalHazards
          ? {
              ...question,
              options: [...(question.options ?? []), ...options(definition.additionalHazards)],
            }
          : question,
      ),
      choice(
        'asset',
        'ما الجزء المطلوب العمل عليه؟',
        'What needs work?',
        options([...definition.assets, other]),
      ),
      choice(
        'assetType',
        'ما النوع التفصيلي للجزء المختار؟',
        'What is the specific type of the selected item?',
        [...allDetails.values()],
        {
          when: { questionId: 'asset', values: detailedAssets },
          dependsOn: ['asset'],
          optionsByAsset: Object.fromEntries(
            Object.entries(definition.details).map(([asset, values]) => [asset, options(values)]),
          ),
        },
      ),
      definition.measure === 'area' ? area : quantity,
      ...(symptoms.length
        ? [
            choice(
              'symptom',
              'ما الذي لاحظته على الجزء المختار؟ يمكنك اختيار أكثر من عرض.',
              'What have you noticed about this item? Select all that apply.',
              [
                ...options(symptoms),
                option(...observedOther),
                {
                  ...option(
                    'none',
                    'لا يوجد عطل ظاهر؛ أطلب خدمة وقائية أو معاينة',
                    'No visible fault; preventive service or inspection',
                  ),
                  exclusive: true,
                },
              ],
              {
                kind: 'multi_choice',
                workTypes: definition.symptomWorkTypes ?? repairWork,
                dependsOn: ['asset'],
                ...(definition.symptomsByAsset
                  ? {
                      optionsByAsset: Object.fromEntries(
                        Object.entries(definition.symptomsByAsset).map(([asset, values]) => [
                          asset,
                          [
                            ...options(values),
                            option(...observedOther),
                            {
                              ...option('none', 'لا يوجد عطل ظاهر', 'No visible fault'),
                              exclusive: true,
                            },
                          ],
                        ]),
                      ),
                    }
                  : {}),
              },
            ),
          ]
        : []),
      ...(definition.equipment ? [brandModel] : []),
      ...(definition.questions ?? []),
      ...commonEnd,
    ],
  };
}

/** Every added specialty has its own selectable objects, detailed types and observations. */
export const EXTENDED_INTAKE_TEMPLATES: readonly IntakeTemplate[] = [
  template({
    specialty: 'solar-energy',
    equipment: true,
    allowedWorkTypes: [...standardWork, 'clean'],
    assets: [
      ['panels', 'ألواح شمسية', 'Solar panels'],
      ['inverter', 'إنفرتر أو منظم شحن', 'Inverter or charge controller'],
      ['battery', 'بطاريات الطاقة الشمسية', 'Solar batteries'],
      ['system', 'منظومة شمسية كاملة', 'Complete solar system'],
      ['solar_heater', 'سخان ماء شمسي', 'Solar water heater'],
    ],
    details: {
      panels: [
        ['roof_panels', 'ألواح على السطح', 'Roof panels'],
        ['ground_panels', 'ألواح على الأرض', 'Ground-mounted panels'],
        ['mobile_panels', 'ألواح متنقلة', 'Portable panels'],
      ],
      inverter: [
        ['hybrid', 'إنفرتر هجين', 'Hybrid inverter'],
        ['off_grid', 'إنفرتر مستقل', 'Off-grid inverter'],
        ['controller', 'منظم شحن منفصل', 'Separate charge controller'],
      ],
      battery: [
        ['lithium', 'بطارية ليثيوم', 'Lithium battery'],
        ['lead_acid', 'بطارية رصاص أو جل', 'Lead-acid or gel battery'],
      ],
      system: [
        ['backup', 'نظام احتياطي للانقطاع', 'Backup system'],
        ['off_grid_system', 'نظام مستقل عن الشبكة', 'Off-grid system'],
        ['grid_connected', 'نظام متصل بالشبكة', 'Grid-connected system'],
      ],
      solar_heater: [
        ['flat_collector', 'سخان بمجمعات مسطحة', 'Flat collector heater'],
        ['evacuated_tubes', 'سخان بأنابيب زجاجية', 'Evacuated-tube heater'],
      ],
    },
    symptoms: [
      ['no_output', 'لا توجد تغذية ظاهرة', 'No apparent output'],
      ['low_output', 'الإنتاج أقل من المعتاد', 'Lower output than usual'],
      ['error_display', 'رسالة خطأ أو إنذار', 'Error message or alarm'],
      ['short_backup', 'مدة تشغيل البطارية أقصر', 'Shorter battery backup'],
    ],
    symptomsByAsset: {
      inverter: [
        ['no_output', 'لا توجد تغذية', 'No output'],
        ['error_display', 'رسالة خطأ أو إنذار', 'Error message or alarm'],
        ['intermittent', 'تتوقف التغذية بشكل متقطع', 'Intermittent output'],
      ],
      battery: [
        ['not_charging', 'لا يظهر شحن البطارية', 'Battery does not appear to charge'],
        ['short_backup', 'تفرغ أسرع من المعتاد', 'Discharges faster than usual'],
        ['error_display', 'إنذار ظاهر', 'Visible alarm'],
      ],
      panels: [
        ['low_output', 'الإنتاج أقل من المعتاد', 'Lower output than usual'],
        ['visible_damage', 'كسر أو تلف ظاهر', 'Visible damage'],
        ['dirty', 'غبار أو اتساخ ظاهر', 'Visible dust or dirt'],
      ],
      solar_heater: [
        ['no_hot_water', 'الماء لا يسخن كالمعتاد', 'Water does not heat as usual'],
        ['leak', 'تسرب ماء ظاهر', 'Visible water leak'],
      ],
    },
    questions: [
      access,
      connections,
      {
        id: 'capacity',
        group: 'scope',
        kind: 'text',
        required: false,
        allowUnknown: true,
        maxLength: 120,
        label: text(
          'قدرة النظام أو عدد البطاريات إن كنت تعرفه',
          'System capacity or battery count, if known',
        ),
        dependsOn: ['asset'],
      },
    ],
  }),
  template({
    specialty: 'upholstery',
    allowedWorkTypes: ['repair', 'replace', 'maintenance', 'inspect', 'project'],
    assets: [
      ['sofa', 'كنبة أو طقم جلوس', 'Sofa or seating set'],
      ['chair', 'كرسي', 'Chair'],
      ['headboard', 'لوح سرير مبطن', 'Upholstered headboard'],
      ['mattress', 'فرشة أو وسائد', 'Mattress or cushions'],
    ],
    details: {
      sofa: [
        ['single_sofa', 'كنبة مستقلة', 'Standalone sofa'],
        ['corner_sofa', 'كنبة زاوية', 'Corner sofa'],
        ['sofa_bed', 'كنبة سرير', 'Sofa bed'],
        ['seating_set', 'طقم جلوس كامل', 'Complete seating set'],
      ],
      chair: [
        ['dining_chair', 'كرسي سفرة', 'Dining chair'],
        ['office_chair', 'كرسي مكتب', 'Office chair'],
        ['armchair', 'كرسي استرخاء', 'Armchair'],
      ],
      headboard: [
        ['single_bed', 'سرير مفرد', 'Single bed'],
        ['double_bed', 'سرير مزدوج', 'Double bed'],
      ],
      mattress: [
        ['mattress', 'فرشة', 'Mattress'],
        ['seat_cushion', 'وسادة جلوس', 'Seat cushion'],
        ['back_cushion', 'وسادة ظهر', 'Back cushion'],
      ],
    },
    symptoms: [
      ['torn_cover', 'تمزق أو تلف القماش', 'Torn or worn cover'],
      ['sagging', 'هبوط الإسفنج أو الحشوة', 'Sagging foam or filling'],
      ['loose_frame', 'ارتخاء أو كسر ظاهر بالهيكل', 'Loose or visibly broken frame'],
      ['mechanism', 'آلية الفتح أو الحركة لا تعمل', 'Opening or movement mechanism fails'],
    ],
    symptomsByAsset: {
      headboard: [
        ['torn_cover', 'تمزق أو تلف الكسوة', 'Torn or worn covering'],
        ['loose_frame', 'ارتخاء في اللوح أو تثبيته', 'Loose headboard or mounting'],
        ['sagging', 'تلف الحشوة', 'Damaged padding'],
      ],
      mattress: [
        ['torn_cover', 'تمزق الكسوة', 'Torn cover'],
        ['sagging', 'هبوط أو تكتل الحشوة', 'Sagging or lumpy filling'],
        ['springs', 'بروز أو صوت النوابض', 'Protruding or noisy springs'],
      ],
    },
    questions: [
      choice(
        'coverMaterial',
        'ما نوع الكسوة الحالية أو المطلوبة؟',
        'What is the current or desired covering?',
        options([
          ['fabric', 'قماش', 'Fabric'],
          ['leather', 'جلد طبيعي', 'Leather'],
          ['synthetic', 'جلد صناعي', 'Synthetic leather'],
          ['same', 'نفس الموجود إن أمكن', 'Match the existing covering'],
        ]),
        { dependsOn: ['asset'] },
      ),
      dimensions,
      choice(
        'transport',
        'هل تحتاج نقل الأثاث للورشة وإعادته؟',
        'Do you need collection and return from the workshop?',
        options([
          ['onsite', 'أفضل تنفيذ العمل في المكان', 'Prefer work on site'],
          ['provider', 'أحتاج خدمة النقل', 'Collection and return needed'],
          ['customer', 'أستطيع نقله بنفسي', 'I can transport it'],
        ]),
        { inspectionWhenUnknown: false },
      ),
    ],
  }),
  template({
    specialty: 'masonry',
    measure: 'area',
    assets: [
      ['wall', 'جدار أو قاطع', 'Wall or partition'],
      ['plaster', 'لياسة أو قصارة', 'Plaster or render'],
      ['concrete', 'أعمال خرسانة', 'Concrete work'],
      ['opening', 'فتحة باب أو نافذة', 'Door or window opening'],
      ['steps', 'درج أو مدخل', 'Steps or entrance'],
    ],
    details: {
      wall: [
        ['brick', 'طوب أو بلوك', 'Brick or block'],
        ['stone', 'حجر', 'Stone'],
        ['partition', 'قاطع داخلي', 'Internal partition'],
      ],
      plaster: [
        ['interior_plaster', 'قصارة داخلية', 'Interior plaster'],
        ['exterior_render', 'قصارة خارجية', 'Exterior render'],
      ],
      concrete: [
        ['floor_slab', 'أرضية خرسانية', 'Concrete floor'],
        ['structural', 'عنصر إنشائي يحتاج مختصًا', 'Structural element requiring a specialist'],
      ],
      opening: [
        ['door_opening', 'فتحة باب', 'Door opening'],
        ['window_opening', 'فتحة نافذة', 'Window opening'],
      ],
      steps: [
        ['indoor_steps', 'درج داخلي', 'Indoor steps'],
        ['outdoor_steps', 'درج خارجي أو مدخل', 'Outdoor steps or entrance'],
      ],
    },
    symptoms: [
      ['cracks', 'تشققات ظاهرة', 'Visible cracks'],
      ['loose_surface', 'تفتت أو سقوط من السطح', 'Crumbling or detached surface'],
      ['damp', 'رطوبة أو آثار ماء', 'Dampness or water marks'],
      ['broken_section', 'جزء مكسور أو ناقص', 'Broken or missing section'],
    ],
    questions: [
      dimensions,
      access,
      choice(
        'debris',
        'هل يشمل العمل إزالة مخلفات أو أنقاض؟',
        'Does the job include removing rubble or debris?',
        options([
          ['none', 'لا', 'No'],
          ['small', 'مخلفات محدودة', 'Small amount'],
          ['large', 'أنقاض أو مخلفات كثيرة', 'Large amount of rubble'],
        ]),
        { inspectionWhenUnknown: false },
      ),
    ],
  }),
  template({
    specialty: 'fit-out',
    measure: 'area',
    allowedWorkTypes: ['project', 'repair', 'maintenance', 'inspect'],
    assets: [
      ['apartment', 'إكساء شقة أو منزل', 'Apartment or home fit-out'],
      ['shop', 'إكساء محل', 'Shop fit-out'],
      ['office', 'إكساء مكتب', 'Office fit-out'],
      ['room', 'تجديد غرفة أو قسم', 'Room or area renovation'],
    ],
    details: {
      apartment: [
        ['full_finish', 'إكساء من العظم', 'Finish from shell'],
        ['renovation', 'تجديد مكان قائم', 'Renovate existing space'],
        ['partial_finish', 'استكمال أعمال ناقصة', 'Complete unfinished work'],
      ],
      shop: [
        ['new_shop', 'تجهيز محل جديد', 'New shop fit-out'],
        ['shop_renovation', 'تجديد محل قائم', 'Existing shop renovation'],
      ],
      office: [
        ['new_office', 'تجهيز مكتب جديد', 'New office fit-out'],
        ['office_renovation', 'تعديل مكتب قائم', 'Existing office alteration'],
      ],
      room: [
        ['kitchen', 'مطبخ', 'Kitchen'],
        ['bathroom', 'حمام', 'Bathroom'],
        ['living_room', 'غرفة أو صالة', 'Room or living area'],
      ],
    },
    symptoms: [
      ['unfinished', 'أعمال لم تكتمل', 'Unfinished work'],
      ['damaged_finish', 'تلف بالتشطيبات', 'Damaged finishes'],
      ['damp', 'آثار رطوبة ظاهرة', 'Visible damp marks'],
    ],
    questions: [
      choice(
        'projectTrades',
        'ما الأعمال التي تريد أن يشملها التعهد؟',
        'Which works should the contract include?',
        options([
          ['masonry', 'بناء وقواطع', 'Masonry and partitions'],
          ['plumbing', 'تمديدات صحية', 'Plumbing'],
          ['electrical', 'تمديدات كهربائية', 'Electrical work'],
          ['flooring', 'أرضيات', 'Flooring'],
          ['painting', 'دهان وديكور', 'Painting and decor'],
          ['joinery', 'نجارة أو ألمنيوم', 'Joinery or aluminium'],
        ]),
        { kind: 'multi_choice', dependsOn: ['asset'] },
      ),
      choice(
        'plans',
        'هل لديك مخطط أو قائمة أعمال محددة؟',
        'Do you have plans or a defined work list?',
        options([
          ['drawings', 'مخططات جاهزة', 'Plans are ready'],
          ['list', 'قائمة أعمال فقط', 'Work list only'],
          ['survey', 'أحتاج معاينة لتحديد الأعمال', 'A survey is needed to define the work'],
        ]),
        { inspectionValues: ['survey'] },
      ),
      furnished,
      access,
    ],
  }),
  template({
    specialty: 'appliance-repair',
    equipment: true,
    assets: [
      ['washing_machine', 'غسالة ملابس', 'Washing machine'],
      ['dishwasher', 'جلاية صحون', 'Dishwasher'],
      ['oven', 'فرن أو طباخ', 'Oven or cooker'],
      ['dryer', 'نشافة ملابس', 'Tumble dryer'],
      ['small_appliance', 'جهاز منزلي صغير', 'Small household appliance'],
    ],
    details: {
      washing_machine: [
        ['front_load', 'تحميل أمامي', 'Front loading'],
        ['top_load', 'تحميل علوي', 'Top loading'],
        ['twin_tub', 'حوضان', 'Twin tub'],
      ],
      dishwasher: [
        ['freestanding', 'مستقلة', 'Freestanding'],
        ['built_in', 'مدمجة', 'Built-in'],
      ],
      oven: [
        ['electric_oven', 'كهربائي', 'Electric'],
        ['gas_oven', 'غاز', 'Gas'],
        ['mixed_oven', 'غاز وكهرباء', 'Gas and electric'],
      ],
      dryer: [
        ['vented', 'بخرطوم تهوية', 'Vented'],
        ['condenser', 'بخزان تكثيف', 'Condenser'],
        ['heat_pump', 'بمضخة حرارية', 'Heat pump'],
      ],
      small_appliance: [
        ['vacuum', 'مكنسة', 'Vacuum cleaner'],
        ['microwave', 'ميكروويف', 'Microwave'],
        ['mixer', 'خلاط أو محضرة طعام', 'Blender or food processor'],
        ['coffee_machine', 'آلة قهوة', 'Coffee machine'],
      ],
    },
    symptoms: [
      ['not_starting', 'لا يبدأ العمل', 'Does not start'],
      ['stops', 'يتوقف أثناء التشغيل', 'Stops during operation'],
      ['noise', 'صوت أو اهتزاز غير معتاد', 'Unusual noise or vibration'],
      ['error_code', 'رمز خطأ ظاهر', 'Visible error code'],
    ],
    symptomsByAsset: {
      washing_machine: [
        ['not_starting', 'لا تبدأ الغسالة', 'Does not start'],
        ['not_draining', 'الماء لا يصرف', 'Does not drain'],
        ['not_spinning', 'لا تعصر الملابس', 'Does not spin'],
        ['leak', 'تسرب ماء', 'Water leak'],
        ['noise', 'اهتزاز أو صوت غير معتاد', 'Unusual vibration or noise'],
        ['error_code', 'رمز خطأ ظاهر', 'Visible error code'],
      ],
      dishwasher: [
        ['not_starting', 'لا تبدأ الجلاية', 'Does not start'],
        ['not_cleaning', 'الصحون لا تنظف جيدًا', 'Poor cleaning'],
        ['not_draining', 'ماء متبقٍ في الحوض', 'Water remains inside'],
        ['leak', 'تسرب ماء', 'Water leak'],
        ['error_code', 'رمز خطأ ظاهر', 'Visible error code'],
      ],
      oven: [
        ['not_heating', 'لا يسخن', 'Does not heat'],
        ['uneven_heat', 'التسخين غير متساوٍ', 'Uneven heating'],
        ['door', 'الباب لا يغلق جيدًا', 'Door does not close properly'],
        ['controls', 'أزرار أو شاشة لا تستجيب', 'Controls or display do not respond'],
      ],
      dryer: [
        ['not_starting', 'لا تبدأ النشافة', 'Does not start'],
        ['not_drying', 'الملابس تبقى رطبة', 'Clothes remain damp'],
        ['stops', 'تتوقف قبل انتهاء الدورة', 'Stops before cycle ends'],
        ['noise', 'صوت غير معتاد', 'Unusual noise'],
      ],
    },
    questions: [
      connections,
      {
        id: 'errorCode',
        group: 'scope',
        kind: 'text',
        label: text('اكتب رمز الخطأ الظاهر إن وجد', 'Enter the displayed error code, if any'),
        required: false,
        allowUnknown: true,
        maxLength: 100,
        dependsOn: ['asset'],
        workTypes: repairWork,
      },
    ],
  }),
  template({
    specialty: 'heaters',
    equipment: true,
    assets: [
      ['room_heater', 'مدفأة غرفة', 'Room heater'],
      ['central', 'تدفئة مركزية أو مشع', 'Central heating or radiator'],
      ['flue', 'مدخنة أو مسار دخان', 'Chimney or flue'],
    ],
    details: {
      room_heater: [
        ['electric', 'كهرباء', 'Electric'],
        ['gas', 'غاز', 'Gas'],
        ['diesel', 'مازوت', 'Diesel'],
        ['wood', 'حطب', 'Wood'],
      ],
      central: [
        ['boiler', 'مرجل تدفئة', 'Heating boiler'],
        ['radiator', 'مشع أو رادياتور', 'Radiator'],
        ['underfloor', 'تدفئة أرضية', 'Underfloor heating'],
      ],
      flue: [
        ['metal_flue', 'أنبوب مدخنة معدني', 'Metal flue'],
        ['built_chimney', 'مدخنة مبنية', 'Built chimney'],
      ],
    },
    symptoms: [
      ['not_heating', 'لا تدفئ كالمعتاد', 'Not heating as usual'],
      ['not_starting', 'لا تبدأ التشغيل', 'Does not start'],
      ['stops', 'تنطفئ أو تتوقف', 'Switches off or stops'],
      ['noise', 'صوت غير معتاد', 'Unusual noise'],
      ['leak', 'تسرب ماء ظاهر من التدفئة', 'Visible heating water leak'],
    ],
    symptomsByAsset: {
      flue: [
        ['loose', 'جزء مفكوك أو منفصل ظاهر', 'Visible loose or detached section'],
        ['damaged', 'تلف أو صدأ ظاهر', 'Visible damage or rust'],
        ['blocked', 'عوائق ظاهرة عند الفتحة', 'Visible obstruction at the opening'],
      ],
      room_heater: [
        ['not_heating', 'لا تدفئ كالمعتاد', 'Not heating as usual'],
        ['not_starting', 'لا تبدأ التشغيل', 'Does not start'],
        ['stops', 'تنطفئ أثناء الاستخدام', 'Switches off during use'],
        ['noise', 'صوت غير معتاد', 'Unusual noise'],
      ],
    },
    questions: [
      connections,
      access,
      choice(
        'heaterHistory',
        'متى استُخدمت المدفأة آخر مرة؟',
        'When was the heater last used?',
        options([
          ['recent', 'خلال الأيام الماضية', 'In the last few days'],
          ['season', 'في الموسم السابق', 'Last season'],
          ['unused', 'لم تستخدم من قبل', 'Never used'],
        ]),
        { workTypes: repairWork, dependsOn: ['asset'], inspectionWhenUnknown: false },
      ),
    ],
  }),
  template({
    specialty: 'electronics-medical',
    equipment: true,
    allowedWorkTypes: ['repair', 'install', 'maintenance', 'inspect'],
    assets: [
      ['television', 'تلفاز أو شاشة', 'Television or display'],
      ['audio', 'جهاز صوت', 'Audio equipment'],
      ['computer', 'حاسوب أو طابعة', 'Computer or printer'],
      [
        'medical_device',
        'جهاز طبي لصيانة فنية لدى مختص',
        'Medical equipment for specialist technical service',
      ],
    ],
    details: {
      television: [
        ['lcd', 'شاشة LCD أو LED', 'LCD or LED display'],
        ['oled', 'شاشة OLED', 'OLED display'],
        ['projector', 'جهاز عرض', 'Projector'],
      ],
      audio: [
        ['speaker', 'سماعات', 'Speakers'],
        ['amplifier', 'مضخم أو مسجل', 'Amplifier or player'],
        ['mixer', 'ميكسر أو نظام صوت', 'Mixer or sound system'],
      ],
      computer: [
        ['laptop', 'حاسوب محمول', 'Laptop'],
        ['desktop', 'حاسوب مكتبي', 'Desktop'],
        ['printer', 'طابعة أو ماسح', 'Printer or scanner'],
      ],
      medical_device: [
        ['measurement', 'جهاز قياس أو مراقبة', 'Measurement or monitoring equipment'],
        ['diagnostic', 'جهاز فحص', 'Diagnostic equipment'],
        ['therapeutic', 'جهاز علاجي', 'Therapeutic equipment'],
        ['sterilizer', 'جهاز تعقيم', 'Sterilizer'],
      ],
    },
    symptoms: [
      ['no_power', 'لا يعمل', 'Does not power on'],
      ['intermittent', 'يتوقف بشكل متقطع', 'Intermittent operation'],
      ['display', 'مشكلة في الصورة أو الشاشة', 'Image or display issue'],
      ['sound', 'مشكلة في الصوت', 'Sound issue'],
      ['error_code', 'رسالة خطأ ظاهرة', 'Displayed error message'],
    ],
    symptomsByAsset: {
      medical_device: [
        ['no_power', 'لا يعمل', 'Does not power on'],
        ['intermittent', 'يتوقف أثناء التشغيل', 'Stops during operation'],
        ['error_code', 'رسالة خطأ أو إنذار ظاهر', 'Displayed error or alarm'],
        ['visible_damage', 'تلف ظاهر في جزء خارجي', 'Visible external damage'],
      ],
      audio: [
        ['no_power', 'لا يعمل', 'Does not power on'],
        ['no_sound', 'لا يوجد صوت', 'No sound'],
        ['distortion', 'تشويش أو تقطع الصوت', 'Distorted or intermittent sound'],
        ['controls', 'الأزرار لا تستجيب', 'Controls do not respond'],
      ],
      computer: [
        ['no_power', 'لا يعمل', 'Does not power on'],
        ['slow', 'بطء أو توقف متكرر', 'Slow or frequently freezes'],
        ['error_code', 'رسالة خطأ', 'Error message'],
        ['display', 'الشاشة لا تعرض الصورة', 'Display does not show an image'],
        ['printing', 'مشكلة طباعة أو سحب الورق', 'Printing or paper-feed problem'],
      ],
    },
    questions: [
      choice(
        'serviceHistory',
        'هل سبق إصلاح الجهاز أو تغيير جزء منه؟',
        'Has this device been repaired or had parts changed?',
        options([
          ['never', 'لا', 'No'],
          ['repaired', 'نعم، سبق إصلاحه', 'Yes, previously repaired'],
          ['recent', 'نعم، بعده بدأت المشكلة', 'Yes, the issue began afterward'],
        ]),
        { workTypes: repairWork, dependsOn: ['asset'], inspectionWhenUnknown: false },
      ),
      {
        id: 'devicePurpose',
        group: 'scope',
        kind: 'text',
        required: false,
        allowUnknown: true,
        maxLength: 200,
        label: text(
          'اسم الجهاز الطبي ونوع الخدمة الفنية المطلوبة',
          'Medical equipment name and technical service required',
        ),
        help: text(
          'اذكر بيانات الجهاز فقط، دون أسماء مرضى أو معلومات صحية.',
          'Provide equipment details only, without patient names or health information.',
        ),
        when: { questionId: 'asset', values: ['medical_device'] },
        dependsOn: ['asset'],
      },
    ],
  }),
  template({
    specialty: 'smart-home',
    equipment: true,
    assets: [
      ['cameras', 'كاميرات مراقبة', 'Security cameras'],
      ['network', 'شبكة وإنترنت', 'Network and internet'],
      ['intercom', 'إنترفون أو تحكم بالدخول', 'Intercom or access control'],
      ['automation', 'تحكم ذكي بالإضاءة والأجهزة', 'Smart lighting and device control'],
      ['alarm', 'نظام إنذار', 'Alarm system'],
    ],
    details: {
      cameras: [
        ['wired_camera', 'كاميرات سلكية', 'Wired cameras'],
        ['wireless_camera', 'كاميرات لاسلكية', 'Wireless cameras'],
        ['recorder', 'جهاز تسجيل', 'Recorder'],
      ],
      network: [
        ['router', 'راوتر', 'Router'],
        ['wifi', 'شبكة Wi-Fi أو نقاط وصول', 'Wi-Fi or access points'],
        ['network_cable', 'تمديد كبلات شبكة', 'Network cabling'],
      ],
      intercom: [
        ['audio_intercom', 'إنترفون صوتي', 'Audio intercom'],
        ['video_intercom', 'إنترفون مرئي', 'Video intercom'],
        ['smart_lock', 'قفل أو دخول إلكتروني', 'Smart lock or electronic access'],
      ],
      automation: [
        ['lighting_control', 'مفاتيح وإنارة ذكية', 'Smart switches and lighting'],
        ['curtains', 'ستائر ذكية', 'Smart curtains'],
        ['hub', 'وحدة تحكم مركزية', 'Central hub'],
      ],
      alarm: [
        ['intrusion', 'إنذار اقتحام', 'Intrusion alarm'],
        ['fire_alarm', 'إنذار حريق', 'Fire alarm'],
        ['water_sensor', 'حساس تسرب ماء', 'Water-leak sensor'],
      ],
    },
    symptoms: [
      ['offline', 'الجهاز غير متصل', 'Device is offline'],
      ['intermittent', 'الاتصال ينقطع', 'Connection drops'],
      ['no_response', 'لا يستجيب للتحكم', 'Does not respond to control'],
      ['no_recording', 'لا يسجل أو لا يحفظ', 'Does not record or save'],
      ['false_alert', 'تنبيهات غير متوقعة', 'Unexpected alerts'],
    ],
    symptomsByAsset: {
      cameras: [
        ['offline', 'الكاميرا غير متصلة', 'Camera is offline'],
        ['no_recording', 'لا يوجد تسجيل محفوظ', 'No saved recording'],
        ['image', 'صورة غير واضحة أو مفقودة', 'Unclear or missing picture'],
        ['intermittent', 'الصورة أو الاتصال ينقطعان', 'Image or connection drops'],
      ],
      network: [
        ['offline', 'لا يوجد اتصال', 'No connection'],
        ['intermittent', 'الاتصال ينقطع', 'Connection drops'],
        ['slow', 'اتصال بطيء', 'Slow connection'],
        ['coverage', 'إشارة ضعيفة في بعض الأماكن', 'Weak coverage in some areas'],
      ],
      intercom: [
        ['no_call', 'لا تصل رنة النداء', 'No call ring'],
        ['audio', 'مشكلة في سماع المتحدث', 'Audio problem'],
        ['unlock', 'فتح الباب لا يستجيب', 'Door release does not respond'],
        ['display', 'الشاشة لا تعرض الصورة', 'Display does not show an image'],
      ],
      automation: [
        ['offline', 'الجهاز غير متصل', 'Device is offline'],
        ['no_response', 'لا يستجيب للتحكم', 'Does not respond'],
        ['schedule', 'الجدولة لا تعمل كما ضبطت', 'Schedules do not run as configured'],
      ],
      alarm: [
        ['false_alert', 'إنذارات غير متوقعة', 'Unexpected alarms'],
        ['offline', 'جهاز أو حساس غير متصل', 'Device or sensor offline'],
        ['battery_warning', 'تحذير بطارية ظاهر', 'Displayed battery warning'],
      ],
    },
    questions: [
      connections,
      choice(
        'systemScope',
        'ما نطاق النظام المطلوب؟',
        'What is the required system coverage?',
        options([
          ['one_room', 'غرفة أو نقطة واحدة', 'One room or point'],
          ['whole_property', 'العقار كاملًا', 'Whole property'],
          ['several_floors', 'عدة طوابق', 'Several floors'],
        ]),
        { dependsOn: ['asset'] },
      ),
      {
        id: 'systemName',
        group: 'scope',
        kind: 'text',
        label: text(
          'اسم التطبيق أو النظام الحالي إن عُرف',
          'Existing app or system name, if known',
        ),
        required: false,
        allowUnknown: true,
        maxLength: 100,
        dependsOn: ['asset'],
      },
    ],
  }),
  template({
    specialty: 'flooring',
    measure: 'area',
    assets: [
      ['tiles', 'بلاط أو سيراميك', 'Tiles or ceramic'],
      ['stone', 'رخام أو حجر', 'Marble or stone'],
      ['wood', 'باركيه أو أرضية خشبية', 'Parquet or wood flooring'],
      ['vinyl', 'فينيل أو أرضية مرنة', 'Vinyl or resilient flooring'],
      ['carpet', 'موكيت', 'Carpet'],
    ],
    details: {
      tiles: [
        ['ceramic', 'سيراميك', 'Ceramic'],
        ['porcelain', 'بورسلان', 'Porcelain'],
        ['cement', 'بلاط إسمنتي', 'Cement tiles'],
      ],
      stone: [
        ['marble', 'رخام', 'Marble'],
        ['granite', 'غرانيت', 'Granite'],
        ['natural_stone', 'حجر طبيعي', 'Natural stone'],
      ],
      wood: [
        ['solid_wood', 'خشب طبيعي', 'Solid wood'],
        ['laminate', 'لامينيت', 'Laminate'],
        ['engineered', 'خشب هندسي', 'Engineered wood'],
      ],
      vinyl: [
        ['roll', 'لفائف فينيل', 'Vinyl rolls'],
        ['planks', 'ألواح أو قطع', 'Planks or tiles'],
      ],
      carpet: [
        ['roll_carpet', 'موكيت لفائف', 'Carpet rolls'],
        ['carpet_tiles', 'بلاطات موكيت', 'Carpet tiles'],
      ],
    },
    symptoms: [
      ['cracked', 'قطع مكسورة أو متشققة', 'Broken or cracked pieces'],
      ['loose', 'قطع تتحرك أو تنفصل', 'Loose or detached pieces'],
      ['raised', 'انتفاخ أو تفاوت ظاهر', 'Raised or uneven surface'],
      ['joints', 'فواصل تالفة', 'Damaged joints'],
    ],
    symptomsByAsset: {
      carpet: [
        ['torn', 'تمزق في الموكيت', 'Torn carpet'],
        ['stains', 'بقع ظاهرة', 'Visible stains'],
        ['loose', 'ارتخاء أو تجعد الموكيت', 'Loose or wrinkled carpet'],
        ['seams', 'فواصل أو حواف منفصلة', 'Separated seams or edges'],
      ],
      wood: [
        ['scratched', 'خدوش أو تلف بالسطح', 'Scratches or surface damage'],
        ['raised', 'انتفاخ أو ارتفاع ألواح', 'Swollen or raised boards'],
        ['loose', 'ألواح تتحرك', 'Loose boards'],
        ['gaps', 'فراغات بين الألواح', 'Gaps between boards'],
      ],
      vinyl: [
        ['torn', 'قطع أو تمزق', 'Cuts or tears'],
        ['raised', 'فقاعات أو انتفاخ', 'Bubbles or swelling'],
        ['loose', 'حواف منفصلة', 'Lifting edges'],
        ['stains', 'بقع ظاهرة', 'Visible stains'],
      ],
    },
    questions: [
      choice(
        'oldFloor',
        'هل توجد أرضية حالية تحتاج إزالة؟',
        'Does the existing floor need removal?',
        options([
          ['none', 'لا توجد أرضية نهائية', 'No finished floor'],
          ['remove', 'نعم، تحتاج إزالة', 'Yes, removal is needed'],
          [
            'keep',
            'أريد العمل فوق الموجود إن أمكن',
            'Prefer work over the existing floor if suitable',
          ],
        ]),
        { workTypes: installationWork, dependsOn: ['asset'] },
      ),
      furnished,
      dimensions,
    ],
  }),
  template({
    specialty: 'tile-polishing',
    measure: 'area',
    allowedWorkTypes: ['clean', 'maintenance', 'inspect', 'project'],
    symptomWorkTypes: ['clean', 'maintenance', 'inspect', 'project'],
    assets: [
      ['floor', 'أرضية', 'Floor'],
      ['stairs', 'درج', 'Stairs'],
      ['countertop', 'سطح أو رخام مطبخ', 'Countertop'],
      ['wall_stone', 'كسوة حجرية', 'Stone cladding'],
    ],
    details: {
      floor: [
        ['marble', 'رخام', 'Marble'],
        ['terrazzo', 'بلاط موزاييك', 'Terrazzo'],
        ['granite', 'غرانيت', 'Granite'],
        ['ceramic', 'سيراميك أو بورسلان', 'Ceramic or porcelain'],
      ],
      stairs: [
        ['marble_steps', 'درج رخام', 'Marble stairs'],
        ['stone_steps', 'درج حجر', 'Stone stairs'],
        ['terrazzo_steps', 'درج موزاييك', 'Terrazzo stairs'],
      ],
      countertop: [
        ['marble_counter', 'رخام', 'Marble'],
        ['granite_counter', 'غرانيت', 'Granite'],
        ['engineered_counter', 'حجر صناعي', 'Engineered stone'],
      ],
      wall_stone: [
        ['natural', 'حجر طبيعي', 'Natural stone'],
        ['marble_cladding', 'رخام', 'Marble cladding'],
      ],
    },
    symptoms: [
      ['dull', 'فقدان اللمعان', 'Loss of shine'],
      ['stains', 'بقع ظاهرة', 'Visible stains'],
      ['scratches', 'خدوش ظاهرة', 'Visible scratches'],
      ['uneven', 'تفاوت بين قطع البلاط', 'Uneven tile edges'],
    ],
    questions: [
      choice(
        'polishGoal',
        'ما النتيجة المطلوبة؟',
        'What result is needed?',
        options([
          ['deep_clean', 'تنظيف عميق وإزالة اتساخ', 'Deep cleaning'],
          ['polish', 'تلميع', 'Polishing'],
          ['grind', 'جلي وتسوية بعد معاينة', 'Grinding and leveling after inspection'],
          ['seal', 'معالجة وحماية السطح', 'Surface treatment and sealing'],
        ]),
        { kind: 'multi_choice', dependsOn: ['asset'], inspectionValues: ['grind'] },
      ),
      furnished,
    ],
  }),
  template({
    specialty: 'elevators',
    equipment: true,
    additionalHazards: [
      [
        'person_trapped',
        'يوجد شخص عالق داخل المصعد الآن',
        'Someone is currently trapped in the elevator',
      ],
    ],
    assets: [
      ['passenger', 'مصعد ركاب', 'Passenger elevator'],
      ['goods', 'مصعد بضائع', 'Goods lift'],
      ['home_lift', 'مصعد منزلي أو منصة', 'Home lift or platform'],
      ['doors_controls', 'أبواب أو أزرار المصعد', 'Elevator doors or controls'],
    ],
    details: {
      passenger: [
        ['residential', 'في مبنى سكني', 'Residential building'],
        ['commercial', 'في مبنى تجاري', 'Commercial building'],
      ],
      goods: [
        ['freight', 'مصعد بضائع كبير', 'Freight elevator'],
        ['service_lift', 'مصعد خدمة صغير', 'Small service lift'],
      ],
      home_lift: [
        ['home', 'مصعد منزل', 'Home elevator'],
        ['platform', 'منصة رفع', 'Platform lift'],
        ['stair_lift', 'كرسي درج', 'Stair lift'],
      ],
      doors_controls: [
        ['door', 'باب المصعد', 'Elevator door'],
        ['inside_panel', 'لوحة داخل الكابينة', 'Cabin panel'],
        ['landing_button', 'زر نداء خارجي', 'Landing call button'],
      ],
    },
    symptoms: [
      ['stopped', 'متوقف عن الخدمة', 'Out of service'],
      ['door_issue', 'مشكلة فتح أو إغلاق الباب', 'Door opening or closing issue'],
      ['leveling', 'تفاوت واضح عند التوقف', 'Visible leveling mismatch'],
      ['noise', 'صوت أو اهتزاز غير معتاد', 'Unusual noise or vibration'],
      ['buttons', 'أزرار لا تستجيب', 'Buttons do not respond'],
    ],
    symptomsByAsset: {
      doors_controls: [
        ['door_issue', 'الباب لا يفتح أو لا يغلق طبيعيًا', 'Door does not open or close normally'],
        ['buttons', 'زر أو لوحة لا يستجيبان', 'Button or panel does not respond'],
        ['display', 'مؤشر الطابق لا يعمل', 'Floor indicator does not work'],
      ],
    },
    questions: [
      number('floors', 'كم طابقًا يخدم المصعد؟', 'How many floors does the elevator serve?', 200, {
        integer: true,
        dependsOn: ['asset'],
      }),
      choice(
        'maintenanceContract',
        'هل يوجد عقد صيانة أو جهة مسؤولة للمبنى؟',
        'Is there a maintenance contract or responsible building manager?',
        options([
          ['contract', 'شركة صيانة حالية', 'Existing maintenance company'],
          ['manager', 'إدارة مبنى فقط', 'Building manager only'],
          ['none', 'لا يوجد', 'None'],
        ]),
        {
          inspectionWhenUnknown: false,
          help: text(
            'إذا كان شخص عالقًا، تواصل فورًا مع النجدة المحلية أو جهة صيانة المصعد؛ الطلب العادي ليس خدمة إنقاذ.',
            'If someone is trapped, contact local emergency help or the elevator service immediately; a normal request is not a rescue service.',
          ),
        },
      ),
    ],
  }),
  template({
    specialty: 'metalwork',
    assets: [
      ['door', 'باب أو بوابة معدنية', 'Metal door or gate'],
      ['railing', 'درابزين أو سياج', 'Railing or fence'],
      ['canopy', 'مظلة أو هيكل معدني', 'Canopy or metal frame'],
      ['grille', 'شبك أو حماية نافذة', 'Grille or window protection'],
    ],
    details: {
      door: [
        ['hinged', 'مفصلي', 'Hinged'],
        ['sliding', 'سحاب', 'Sliding'],
        ['roller', 'رول أو شتر', 'Roller shutter'],
      ],
      railing: [
        ['stairs', 'درابزين درج', 'Stair railing'],
        ['balcony', 'درابزين شرفة', 'Balcony railing'],
        ['fence', 'سياج خارجي', 'Outdoor fence'],
      ],
      canopy: [
        ['fixed', 'مظلة ثابتة', 'Fixed canopy'],
        ['frame', 'هيكل أو حامل', 'Frame or support'],
      ],
      grille: [
        ['fixed_grille', 'حماية ثابتة', 'Fixed grille'],
        ['opening_grille', 'حماية قابلة للفتح', 'Opening grille'],
      ],
    },
    symptoms: [
      ['rust', 'صدأ أو تآكل ظاهر', 'Visible rust or corrosion'],
      ['broken_joint', 'كسر في وصلة أو جزء', 'Broken joint or part'],
      ['not_moving', 'لا يتحرك أو يغلق جيدًا', 'Does not move or close correctly'],
      ['bent', 'التواء ظاهر', 'Visible bending'],
    ],
    symptomsByAsset: {
      canopy: [
        ['rust', 'صدأ أو تآكل', 'Rust or corrosion'],
        ['broken_joint', 'وصلة مكسورة', 'Broken joint'],
        ['bent', 'التواء أو هبوط ظاهر', 'Visible bending or sagging'],
      ],
      railing: [
        ['rust', 'صدأ أو تآكل', 'Rust or corrosion'],
        ['loose', 'ارتخاء في التثبيت', 'Loose mounting'],
        ['broken_joint', 'جزء مكسور', 'Broken section'],
      ],
    },
    questions: [
      dimensions,
      choice(
        'metalMaterial',
        'ما المعدن إن كان معروفًا؟',
        'What metal is it, if known?',
        options([
          ['steel', 'حديد أو فولاذ', 'Iron or steel'],
          ['stainless', 'ستانلس ستيل', 'Stainless steel'],
          ['mixed', 'عدة مواد', 'Mixed materials'],
        ]),
        { dependsOn: ['asset'] },
      ),
      access,
    ],
  }),
  template({
    specialty: 'glass',
    assets: [
      ['window', 'زجاج نافذة أو باب', 'Window or door glass'],
      ['mirror', 'مرآة', 'Mirror'],
      ['shower', 'حاجز دش زجاجي', 'Glass shower screen'],
      ['shopfront', 'واجهة أو قاطع زجاجي', 'Glass frontage or partition'],
      ['shelf', 'رف أو سطح زجاجي', 'Glass shelf or top'],
    ],
    details: {
      window: [
        ['single', 'زجاج مفرد', 'Single glazing'],
        ['double', 'زجاج مزدوج', 'Double glazing'],
        ['tempered', 'زجاج مقسّى أو سيكوريت', 'Tempered glass'],
      ],
      mirror: [
        ['wall', 'مرآة حائط', 'Wall mirror'],
        ['furniture', 'مرآة أثاث', 'Furniture mirror'],
      ],
      shower: [
        ['hinged', 'باب مفصلي', 'Hinged door'],
        ['sliding', 'باب سحاب', 'Sliding door'],
        ['fixed', 'حاجز ثابت', 'Fixed screen'],
      ],
      shopfront: [
        ['front', 'واجهة محل', 'Shopfront'],
        ['partition', 'قاطع داخلي', 'Interior partition'],
      ],
      shelf: [
        ['table', 'سطح طاولة', 'Table top'],
        ['shelf', 'رف زجاجي', 'Glass shelf'],
      ],
    },
    symptoms: [
      ['cracked', 'كسر أو شرخ ظاهر', 'Visible crack or break'],
      ['loose', 'ارتخاء في التثبيت', 'Loose mounting'],
      ['leak', 'تسرب ماء من الحواف', 'Water leakage at edges'],
      ['fogging', 'ضباب بين طبقات الزجاج', 'Fog between glass panes'],
      ['hardware', 'مقبض أو مفصلة لا تعمل', 'Handle or hinge issue'],
    ],
    symptomsByAsset: {
      mirror: [
        ['cracked', 'كسر أو شرخ', 'Crack or break'],
        ['loose', 'ارتخاء التثبيت', 'Loose mounting'],
        ['surface_damage', 'تلف ظاهر بطبقة المرآة', 'Visible mirror coating damage'],
      ],
      shelf: [
        ['cracked', 'كسر أو شرخ', 'Crack or break'],
        ['loose', 'ارتخاء الرف أو الحوامل', 'Loose shelf or supports'],
        ['edge_damage', 'تلف بالحواف', 'Damaged edges'],
      ],
      shower: [
        ['cracked', 'كسر أو شرخ', 'Crack or break'],
        ['leak', 'تسرب ماء عند الاستخدام', 'Water leakage during use'],
        ['hardware', 'مفصلات أو عجلات لا تعمل', 'Hinge or roller issue'],
        ['loose', 'ارتخاء التثبيت', 'Loose mounting'],
      ],
    },
    questions: [dimensions, access],
  }),
  template({
    specialty: 'aluminium',
    assets: [
      ['window', 'نافذة ألمنيوم', 'Aluminium window'],
      ['door', 'باب ألمنيوم', 'Aluminium door'],
      ['shutter', 'أباجور أو شتر', 'Shutter'],
      ['partition', 'قاطع أو واجهة', 'Partition or facade'],
      ['kitchen', 'خزائن أو مطبخ ألمنيوم', 'Aluminium cabinets or kitchen'],
    ],
    details: {
      window: [
        ['sliding', 'سحاب', 'Sliding'],
        ['hinged', 'مفصلية', 'Hinged'],
        ['tilt', 'قلاب', 'Tilt opening'],
      ],
      door: [
        ['sliding_door', 'سحاب', 'Sliding'],
        ['hinged_door', 'مفصلي', 'Hinged'],
        ['folding', 'قابل للطي', 'Folding'],
      ],
      shutter: [
        ['manual', 'يدوي', 'Manual'],
        ['electric', 'كهربائي', 'Electric'],
      ],
      partition: [
        ['internal', 'قاطع داخلي', 'Indoor partition'],
        ['facade', 'واجهة خارجية', 'Exterior facade'],
      ],
      kitchen: [
        ['cabinet', 'خزانة منفردة', 'Single cabinet'],
        ['full_kitchen', 'مطبخ كامل', 'Full kitchen'],
      ],
    },
    symptoms: [
      ['stuck', 'صعوبة فتح أو إغلاق', 'Hard to open or close'],
      ['seal', 'دخول هواء أو ماء', 'Air or water ingress'],
      ['handle', 'مقبض أو قفل تالف', 'Damaged handle or lock'],
      ['roller', 'عجلة أو سكة لا تعمل جيدًا', 'Roller or track issue'],
      ['frame', 'تلف ظاهر بالإطار', 'Visible frame damage'],
    ],
    questions: [dimensions, access],
  }),
  template({
    specialty: 'satellite',
    equipment: true,
    assets: [
      ['dish', 'صحن استقبال', 'Satellite dish'],
      ['lnb', 'لاقط', 'LNB'],
      ['receiver', 'ريسيفر', 'Receiver'],
      ['distribution', 'كبلات أو توزيع مركزي', 'Cabling or shared distribution'],
    ],
    details: {
      dish: [
        ['fixed', 'صحن ثابت', 'Fixed dish'],
        ['motorized', 'صحن متحرك', 'Motorized dish'],
      ],
      lnb: [
        ['single_output', 'مخرج واحد', 'Single output'],
        ['multiple_output', 'عدة مخارج', 'Multiple outputs'],
      ],
      receiver: [
        ['standalone', 'ريسيفر مستقل', 'Standalone receiver'],
        ['built_in', 'مستقبل داخل التلفاز', 'TV built-in receiver'],
      ],
      distribution: [
        ['single_room', 'تمديد لغرفة', 'Single-room cabling'],
        ['multi_room', 'عدة غرف', 'Multiple rooms'],
        ['building', 'توزيع مبنى', 'Building distribution'],
      ],
    },
    symptoms: [
      ['no_signal', 'لا توجد إشارة', 'No signal'],
      ['some_channels', 'بعض القنوات مفقودة', 'Some channels missing'],
      ['intermittent', 'الصورة تتقطع', 'Picture breaks up'],
      ['no_power', 'الريسيفر لا يعمل', 'Receiver does not power on'],
      [
        'after_wind',
        'بدأت المشكلة بعد رياح أو نقل الصحن',
        'Issue began after wind or moving the dish',
      ],
    ],
    symptomsByAsset: {
      dish: [
        ['no_signal', 'لا توجد إشارة', 'No signal'],
        ['intermittent', 'الإشارة تتقطع', 'Signal breaks up'],
        ['after_wind', 'بدأت بعد رياح أو نقل الصحن', 'Began after wind or moving the dish'],
        ['damage', 'تلف أو انحراف ظاهر', 'Visible damage or displacement'],
      ],
      lnb: [
        ['no_signal', 'لا توجد إشارة', 'No signal'],
        ['some_channels', 'بعض القنوات مفقودة', 'Some channels missing'],
        ['intermittent', 'الإشارة تتقطع', 'Signal breaks up'],
      ],
      distribution: [
        ['no_signal', 'لا توجد إشارة', 'No signal'],
        ['some_points', 'بعض نقاط الاستقبال لا تعمل', 'Some reception points do not work'],
        ['intermittent', 'الصورة تتقطع', 'Picture breaks up'],
        ['cable_damage', 'تلف ظاهر بالكبل', 'Visible cable damage'],
      ],
    },
    questions: [
      access,
      number(
        'screens',
        'كم تلفازًا أو نقطة استقبال تريد خدمتها؟',
        'How many televisions or reception points need service?',
        100,
        { integer: true, dependsOn: ['asset'] },
      ),
      {
        id: 'satelliteName',
        group: 'scope',
        kind: 'text',
        label: text(
          'اسم القمر أو القنوات المطلوبة إن عُرف',
          'Satellite or desired channels, if known',
        ),
        required: false,
        allowUnknown: true,
        maxLength: 120,
        dependsOn: ['asset'],
      },
    ],
  }),
  template({
    specialty: 'gardening',
    measure: 'area',
    allowedWorkTypes: [
      'project',
      'install',
      'replace',
      'maintenance',
      'clean',
      'repair',
      'inspect',
    ],
    assets: [
      ['plants', 'نباتات أو أحواض', 'Plants or flowerbeds'],
      ['trees', 'أشجار أو سياج نباتي', 'Trees or hedges'],
      ['lawn', 'مسطح عشبي', 'Lawn'],
      ['irrigation', 'شبكة ري', 'Irrigation system'],
      ['landscape', 'تنسيق حديقة كاملة', 'Whole-garden landscaping'],
    ],
    details: {
      plants: [
        ['pots', 'نباتات في أصص', 'Potted plants'],
        ['beds', 'أحواض مزروعة', 'Planted beds'],
        ['indoor', 'نباتات داخلية', 'Indoor plants'],
      ],
      trees: [
        ['fruit', 'أشجار مثمرة', 'Fruit trees'],
        ['ornamental', 'أشجار زينة', 'Ornamental trees'],
        ['hedges', 'سياج نباتي', 'Hedges'],
      ],
      lawn: [
        ['natural', 'عشب طبيعي', 'Natural grass'],
        ['artificial', 'عشب صناعي', 'Artificial grass'],
      ],
      irrigation: [
        ['drip', 'تنقيط', 'Drip irrigation'],
        ['sprinkler', 'رشاشات', 'Sprinklers'],
        ['manual', 'سقاية يدوية', 'Manual watering'],
      ],
      landscape: [
        ['private_garden', 'حديقة منزل', 'Home garden'],
        ['roof_garden', 'حديقة سطح أو شرفة', 'Roof or balcony garden'],
        ['commercial', 'مساحة تجارية', 'Commercial grounds'],
      ],
    },
    symptoms: [
      ['dry', 'جفاف أو اصفرار ظاهر', 'Visible dryness or yellowing'],
      ['overgrown', 'نمو زائد يحتاج ترتيبًا', 'Overgrowth needs tidying'],
      ['weeds', 'أعشاب غير مرغوبة', 'Unwanted weeds'],
      ['water_leak', 'تسرب من الري', 'Irrigation leak'],
      ['no_water', 'الري لا يصل لبعض المناطق', 'Some areas are not watered'],
    ],
    symptomsByAsset: {
      plants: [
        ['dry', 'جفاف أو اصفرار', 'Dryness or yellowing'],
        ['overgrown', 'نمو زائد', 'Overgrowth'],
        ['damage', 'تلف ظاهر بالأوراق أو الأغصان', 'Visible leaf or branch damage'],
      ],
      trees: [
        ['dry', 'جفاف أو اصفرار', 'Dryness or yellowing'],
        ['overgrown', 'أغصان تحتاج تقليمًا', 'Branches need pruning'],
        ['broken_branch', 'أغصان مكسورة', 'Broken branches'],
      ],
      lawn: [
        ['dry', 'اصفرار أو جفاف', 'Yellowing or dryness'],
        ['patches', 'بقع خالية من العشب', 'Bare patches'],
        ['weeds', 'أعشاب غير مرغوبة', 'Weeds'],
        ['overgrown', 'العشب يحتاج قصًا', 'Grass needs mowing'],
      ],
      irrigation: [
        ['water_leak', 'تسرب ماء', 'Water leak'],
        ['no_water', 'لا يصل الماء', 'No water delivery'],
        ['uneven', 'توزيع ماء غير متساوٍ', 'Uneven watering'],
        ['timer', 'المؤقت لا يعمل حسب الضبط', 'Timer does not follow its settings'],
      ],
    },
    questions: [
      choice(
        'gardenTasks',
        'ما الأعمال المطلوبة في هذه المساحة؟',
        'Which tasks are needed in this area?',
        options([
          ['planting', 'زراعة', 'Planting'],
          ['pruning', 'تقليم', 'Pruning'],
          ['mowing', 'قص عشب', 'Mowing'],
          ['irrigation', 'تجهيز أو إصلاح ري', 'Irrigation setup or repair'],
          ['clearing', 'تنظيف وإزالة مخلفات', 'Clearing garden waste'],
        ]),
        { kind: 'multi_choice', dependsOn: ['asset'] },
      ),
      choice(
        'greenWaste',
        'هل تريد ترحيل مخلفات العمل؟',
        'Should the work waste be removed?',
        options([
          ['yes', 'نعم', 'Yes'],
          ['no', 'لا، سأتعامل معها', 'No, I will handle it'],
        ]),
        { inspectionWhenUnknown: false },
      ),
      access,
    ],
  }),
  template({
    specialty: 'services-other',
    allowedWorkTypes: [
      'repair',
      'install',
      'replace',
      'maintenance',
      'clean',
      'inspect',
      'project',
    ],
    assets: [
      [
        'specialist_item',
        'قطعة أو جهاز غير موجود بالقائمة',
        'Item or device missing from the list',
      ],
      ['specialist_work', 'عمل تخصصي آخر', 'Another specialist task'],
    ],
    details: {
      specialist_item: [
        ['equipment', 'جهاز أو معدة', 'Device or equipment'],
        ['fixture', 'تجهيز ثابت', 'Fixed installation'],
        ['furniture', 'قطعة أثاث', 'Furniture'],
      ],
      specialist_work: [
        ['indoor', 'عمل داخلي', 'Indoor work'],
        ['outdoor', 'عمل خارجي', 'Outdoor work'],
      ],
    },
    questions: [
      {
        id: 'scopeDetails',
        group: 'scope',
        kind: 'text',
        label: text(
          'ما اسم القطعة وما العمل أو المشكلة بالتحديد؟',
          'What is the item and the exact work or observed problem?',
        ),
        required: true,
        allowUnknown: false,
        maxLength: 1000,
        dependsOn: ['asset'],
        inspectionValues: [],
      },
      dimensions,
      access,
    ],
  }),
  template({
    specialty: 'general',
    allowedWorkTypes: ['project', 'install', 'maintenance', 'clean', 'inspect'],
    assets: [
      ['assembly', 'تجميع أو فك أثاث', 'Furniture assembly or disassembly'],
      ['mounting', 'تعليق أو تثبيت أغراض', 'Hanging or fixing items'],
      ['moving_items', 'نقل أغراض داخل العقار', 'Moving items within the property'],
      ['handyman', 'أعمال منزلية متفرقة', 'General household tasks'],
    ],
    details: {
      assembly: [
        ['flat_pack', 'أثاث جاهز للتجميع', 'Flat-pack furniture'],
        ['disassembly', 'فك أثاث قائم', 'Disassemble existing furniture'],
      ],
      mounting: [
        ['picture', 'لوحات أو مرايا', 'Pictures or mirrors'],
        ['curtain', 'ستائر أو قضبان', 'Curtains or rails'],
        ['shelf', 'رفوف خفيفة', 'Light shelving'],
      ],
      moving_items: [
        ['same_floor', 'ضمن الطابق نفسه', 'Within the same floor'],
        ['between_floors', 'بين طوابق العقار', 'Between floors'],
      ],
      handyman: [
        ['indoor', 'أعمال داخلية', 'Indoor tasks'],
        ['outdoor', 'أعمال خارجية', 'Outdoor tasks'],
      ],
    },
    questions: [
      {
        id: 'scopeDetails',
        group: 'scope',
        kind: 'text',
        label: text('ما المهمة والنتيجة التي تحتاجها؟', 'What task and outcome do you need?'),
        required: true,
        allowUnknown: false,
        maxLength: 1000,
        dependsOn: ['asset'],
      },
      dimensions,
      access,
    ],
  }),
];
