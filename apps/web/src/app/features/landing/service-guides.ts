import type { SearchPage } from './search-identity';

// Only specialties with specific editorial guidance get a generated page.
// Live catalog records always determine whether the user can request a service.
const prompts: Record<string, [string, string]> = {
  electrical: [
    'حدّد إن كانت المشكلة في إنارة غرفة أو مأخذ أو عدة دوائر، ومتى لاحظتها. اذكر عدد النقاط المطلوبة للتركيب.',
    'Specify the room, outlet or lights affected and when it started. For installation, count the new points.',
  ],
  plumbing: [
    'اذكر مكان التسرّب، وهل يظهر باستمرار أم عند استخدام المغسلة أو فتح الصنبور. وضّح إن كانت القطع البديلة لديك.',
    'Describe where the leak appears and whether it is constant or only occurs when using the sink or tap. Mention any parts you have.',
  ],
  'ac-repair': [
    'اذكر نوع الجهاز والموديل، وقدرة المكيف إن عُرفت، وما تلاحظه أثناء التشغيل ومكان الوحدة الخارجية.',
    'Give the model, cooling capacity if known, symptoms during operation and the outdoor unit location.',
  ],
  cleaning: [
    'اذكر المساحة وعدد الغرف والحمامات، وهل المكان مفروش أم فارغ. حدّد إن كنت تريد تنظيف النوافذ أو آثار الدهان.',
    'Include floor area, room and bathroom counts, furnishings, and whether windows or paint residue need attention.',
  ],
  carpentry: [
    'أرفق قياسات القطعة ونوع الخشب إن عُرف، وبيّن إن كان المطلوب إصلاح مفصلات أو تعديل أبعاد أو تفصيل قطعة جديدة.',
    'Include dimensions, wood type if known and whether you need hinges repaired, resizing or a custom piece.',
  ],
  painting: [
    'اذكر مساحة الجدران وحالتها ولون الدهان الحالي والجديد. اتفق على تحضير السطح وعدد الطبقات ونوع المواد.',
    'Specify wall area, surface condition, existing and desired colours. Agree on preparation, coats and materials.',
  ],
  'appliance-repair': [
    'حدّد نوع الجهاز وموديله ورمز الخطأ الظاهر ووقت ظهور المشكلة. تحقّق من كلفة الكشف وما إذا كانت تشمل النقل.',
    'Give the appliance model, displayed error code and when symptoms occur. Check diagnostic fees and transport costs.',
  ],
  flooring: [
    'حدّد مساحة المكان ونوع الأرضية الحالية والمطلوبة، وهل يشمل الطلب إزالة الطبقة القديمة وترحيل الأنقاض.',
    'State the area, current and planned flooring and whether old floor removal and debris disposal are included.',
  ],
  'solar-energy': [
    'حدّد إن كان الطلب لمعاينة نظام قائم أو دراسة تركيب جديد. اذكر الأحمال المطلوبة ومكان التركيب المتاح.',
    'Specify whether the job is an inspection or a new installation assessment. List intended loads and available space.',
  ],
  upholstery: [
    'اذكر عدد المقاعد وحالة الإسفنج والهيكل، وهل المطلوب تبديل القماش فقط. اسأل عن استلام القطع وإعادتها.',
    'Count the seats and describe padding and frame condition. Confirm if the work is fabric only and ask about collection.',
  ],
  masonry: [
    'اذكر طول الجدار وارتفاعه وطبيعة الموقع، وحدّد من سيوفر المواد ويتولى نقلها وتنظيف المكان بعد العمل.',
    'Share wall length, height and site access. Confirm material supply, delivery and cleanup.',
  ],
  'fit-out': [
    'اذكر مساحة العقار ومرحلة الإكساء الحالية، ثم اطلب عرضًا يفصّل البنود والمواد ومواعيد تسليم كل مرحلة.',
    'Give the property area and current finish. Ask for a breakdown by trade, materials and handover milestone.',
  ],
  heaters: [
    'اذكر نوع المدفأة وموديلها وطبيعة المطلوب من معاينة أو صيانة دورية أو تركيب، وتحقق من كلفة الزيارة.',
    'Identify the heater type and model, and whether you need inspection, routine servicing or installation. Check the visit fee.',
  ],
  'electronics-medical': [
    'حدّد نوع الجهاز والشركة المصنّعة ورسالة الخطأ دون إرفاق بيانات شخصية أو طبية، واستفسر عن اعتماد جهة الصيانة للجهاز.',
    'Give the device type, manufacturer and error message without personal or health data. Ask about authorised servicing.',
  ],
  'smart-home': [
    'اذكر عدد الغرف والأجهزة والمنظومة الحالية والوظائف المطلوبة. لا تشارك كلمات المرور أو رموز الوصول في الطلب.',
    'List rooms, devices, current system and intended features. Keep passwords and access codes out of the request.',
  ],
  'tile-polishing': [
    'اذكر نوع البلاط ومساحته وحالة الفواصل والخدوش، وحدّد إن كان تحريك الأثاث والتنظيف النهائي ضمن العمل.',
    'Describe tile type, area, joints and scratches. Check whether moving furniture and final cleaning are included.',
  ],
  elevators: [
    'وضّح صفتك في إدارة المبنى ونوع المصعد وعدد الطوابق وموعد الزيارة المتاح، واطلب بيان نطاق عقد الصيانة.',
    'Describe your building management role, lift type, floor count and access times. Ask what the maintenance agreement covers.',
  ],
  metalwork: [
    'اذكر نوع القطعة المطلوبة وأبعاد الفتحة ونوع التشطيب، واسأل عن أجرة اللحام والدهان والنقل والتركيب.',
    'Describe the piece, opening dimensions and finish. Check welding, coating, delivery and installation charges.',
  ],
  glass: [
    'اذكر عدد الألواح وأبعادها التقريبية ونوع الإطار والاستخدام المطلوب، واسأل عن القياس النهائي قبل القص.',
    'Include panel count, approximate dimensions, frame and intended use. Ask for a final measurement before cutting.',
  ],
  aluminium: [
    'حدّد عدد النوافذ أو الأبواب ونوع الفتح والزجاج والشبك المطلوب، واسأل عن فك الإطار السابق والعزل.',
    'Count windows or doors and specify opening style, glazing and screens. Ask about old frame removal and sealing.',
  ],
  satellite: [
    'اذكر عدد الشاشات ونوع جهاز الاستقبال، وهل المشكلة في قناة محددة أم الإشارة عمومًا. حدّد مكان التركيب.',
    'Include screen count and receiver model. Explain if one channel or the entire signal is affected and where the dish is installed.',
  ],
  gardening: [
    'اذكر مساحة الحديقة ونوع النباتات ومصدر الري، وحدّد إن كانت الزيارة لمرة واحدة أم للعناية الدورية.',
    'Give garden area, planting and irrigation details. Specify a single visit or recurring care.',
  ],
};

export const hasGuide = (slug: string) => Object.prototype.hasOwnProperty.call(prompts, slug);

export function serviceGuide(slug: string, label: string, ar: boolean): SearchPage {
  const tip = hasGuide(slug)
    ? prompts[slug][ar ? 0 : 1]
    : ar
      ? 'اذكر تفاصيل العمل والكمية والصور المتاحة والموعد المناسب.'
      : 'Describe the work, quantities, available photos and preferred timing.';
  return {
    path: '/services/' + encodeURIComponent(slug),
    heading: label,
    service: label,
    title: ar ? label + ' في سوريا | بأمرك' : label + ' | BAmrak',
    description: ar
      ? 'اطلب خدمة ' +
        label +
        ' في سوريا عبر بأمرك وقارن عروض المهنيين حسب السعر والموعد والأعمال السابقة.'
      : 'Request ' +
        label +
        ' in Syria and compare offers by price, availability and previous work.',
    sections: [
      { heading: ar ? 'ماذا أكتب في الطلب؟' : 'What should I include?', text: tip },
      {
        heading: ar ? 'كيف يُحدَّد السعر؟' : 'How is the price set?',
        text: ar
          ? 'يقدّم كل مهني عرضه بناءً على تفاصيل طلبك. تحقق مما إذا كان العرض يشمل المواد والنقل قبل قبوله.'
          : 'Each professional quotes based on your request. Check whether materials and travel are included before accepting.',
      },
    ],
    links: [
      { href: '/cities', label: ar ? 'دليل المدن' : 'City guides' },
      { href: '/guides', label: ar ? 'مقارنة العروض' : 'Compare quotes' },
      { href: '/tools', label: ar ? 'أدوات مفيدة' : 'Useful tools' },
    ],
  };
}

export function toolsGuide(ar: boolean): SearchPage {
  const heading = ar ? 'أدوات مفيدة' : 'Useful tools';
  return {
    path: '/tools',
    heading,
    title: ar
      ? 'حاسبات البلاط والدهان وصافي العرض | بأمرك'
      : 'Tile, paint and quote calculators | BAmrak',
    description: ar
      ? 'قدّر كمية البلاط أو الدهان، واحسب صافي العرض بعد المواد والنقل. النتائج تقديرية وتبقى على جهازك.'
      : 'Estimate tiles, paint or quote margin after materials and travel. Estimates stay on your device.',
    sections: [],
    links: [{ href: '/guides', label: ar ? 'مركز المعرفة' : 'Guides' }],
  };
}
