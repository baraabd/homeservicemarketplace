// Only bundled illustrations can be displayed. Editors cannot supply HTML or remote image URLs.
const illustrations: Record<string, { coverAlt: string; insideAlt: string; caption: string }> = {
  'electricity-bill-review': {
    coverAlt: 'تدقيق فاتورة الكهرباء في المطبخ',
    insideAlt: 'عدّاد كهرباء منزلي وتظهر عليه أرقام الاستهلاك',
    caption: 'رسم توضيحي · قارن قراءتين تخصّان العداد نفسه قبل حساب الشريحة.',
  },
  'rural-damascus-lost-meter': {
    coverAlt: 'فني يتفقد مكان عداد منزلي مفقود',
    insideAlt: 'عداد بديل في علبته مع ملف المعاملة',
    caption: 'رسم توضيحي · استفسر عن شمول عنوان العقار بالإعفاء قبل دفع ثمن البديل.',
  },
  'damascus-sham-cash': {
    coverAlt: 'سيدة تستعلم عبر الهاتف عن فاتورة المنزل',
    insideAlt: 'علامة تأكيد عملية دفع على الهاتف بجوار إيصال',
    caption: 'رسم توضيحي · احتفظ بمرجع الدفعة إلى حين ظهور التسديد لدى شركة الكهرباء.',
  },
  'syria-prepaid-meters': {
    coverAlt: 'عدادات رقمية في مدخل بناء سكني',
    insideAlt: 'عداد رقمي وهاتف وبطاقة دفع',
    caption: 'رسم توضيحي · اسأل عن طريقة شحن الرصيد عند صدور إشعار التبديل الخاص باشتراكك.',
  },
  'aleppo-home-wiring': {
    coverAlt: 'منازل مضاءة في شارع حلبي عند المساء',
    insideAlt: 'كهربائي بمعدات حماية يفحص لوحة توزيع منزلية',
    caption: 'رسم توضيحي · يتولى الكهربائي المختص فحص تمديدات الشقة ولوحة الحماية.',
  },
  'aleppo-workshop-power': {
    coverAlt: 'حرفيون يجهزون الأثاث في ورشة نجارة بحلب',
    insideAlt: 'أبراج نقل الكهرباء قرب المدينة',
    caption: 'رسم توضيحي · يعتمد موعد تسليم الأثاث على ساعات عمل الآلات الفعلية في الورشة.',
  },
  'salma-solar-lights': {
    coverAlt: 'أضواء شمسية على طريق في بلدة جبلية',
    insideAlt: 'لوح شمسي فوق مصباح شارع',
    caption: 'رسم توضيحي · حدّد مكان العمود ووقت انطفاء المصباح في البلاغ.',
  },
  'solar-quote-comparison': {
    coverAlt: 'ألواح شمسية على سطح منزل سوري',
    insideAlt: 'مهندسة تشرح لصاحب منزل مكونات منظومة الطاقة',
    caption: 'رسم توضيحي · اطلب توضيح سعة التخزين القابلة للاستخدام وشروط الضمان.',
  },
  'syria-renewable-energy-plan': {
    coverAlt: 'عنفات رياح ومزرعة شمسية وسط سهول مفتوحة',
    insideAlt: 'فني يسجل بيانات مصفوفة شمسية على جهاز لوحي',
    caption: 'رسم توضيحي · سجلّ الفحص أساس مفيد لمقارنة أداء المنظومة بين زيارتين.',
  },
  'winter-heater-safety': {
    coverAlt: 'مدفأة في مساحة خالية من الأثاث القريب',
    insideAlt: 'فني يفحص قابس مدفأة مفصولة عن الكهرباء',
    caption: 'رسم توضيحي · اترك فحص القابس والأسلاك المتضررة لفني مؤهل.',
  },
  'repair-quote-syp': {
    coverAlt: 'فني يراجع عطل الغسالة مع صاحبة المنزل',
    insideAlt: 'مضخة غسالة بجوار عرض سعر وآلة حاسبة',
    caption: 'رسم توضيحي · افصل سعر القطعة عن أجرة الكشف والتركيب والنقل.',
  },
  'home-rehab-assessment': {
    coverAlt: 'فريق هندسي يعاين مباني متضررة من خلف حواجز',
    insideAlt: 'أبنية سكنية متجاورة في حي سوري',
    caption: 'رسم توضيحي · اسأل الجهة التي أجرت التقييم عن الخطوة التالية لعقارك تحديداً.',
  },
  'building-safety-report': {
    coverAlt: 'مهندس يعاين شقوقاً في واجهة بناء',
    insideAlt: 'مخطط بناء وخوذة على مكتب هندسي',
    caption: 'رسم توضيحي · احتفظ بالتقرير المعتمد وتوصيات المهندس قبل الاتفاق على أعمال الترميم.',
  },
  'aleppo-homs-workshops': {
    coverAlt: 'محال صناعية وورش حرفية متجاورة',
    insideAlt: 'مقاطع ألمنيوم ونموذج لإطار نافذة',
    caption: 'رسم توضيحي · تأكّد من جاهزية الورشة قبل نقل المعدات وتحديد مواعيد التسليم.',
  },
  'returning-artisans': {
    coverAlt: 'حرفي يرفع باب ورشته المعدني أول النهار',
    insideAlt: 'صندوق أدوات ودفتر لتسجيل تكاليف العمل',
    caption: 'رسم توضيحي · ابدأ بحصر المعدات اللازمة لتنفيذ أول طلبية.',
  },
  'vocational-courses': {
    coverAlt: 'مدرّب يشرح مكونات جهاز تكييف لمتدربين',
    insideAlt: 'متدربة تحدد قياس لوح خشبي بزاوية نجارة',
    caption: 'رسم توضيحي · اسأل عن الوقت الذي يقضيه كل متدرّب في التطبيق العملي.',
  },
  'jisr-first-client': {
    coverAlt: 'فني شاب يفحص جهازاً منزلياً على منضدة العمل',
    insideAlt: 'حرفي يسلّم مروحة بعد إصلاحها',
    caption: 'رسم توضيحي · اشرح للزبون ما أصلحته وما سيجرّبه عند الاستلام.',
  },
  'hama-cement': {
    coverAlt: 'معمل إسمنت في محيط زراعي',
    insideAlt: 'أكياس إسمنت مرصوصة على منصات خشبية',
    caption: 'رسم توضيحي · قارن الكلفة الواصلة إلى موقع العمل بعد إضافة النقل والتفريغ.',
  },
  'aleppo-furniture': {
    coverAlt: 'خزانة ملابس خشبية مفصلة لغرفة نوم',
    insideAlt: 'نجار يقارن عينات خشب بجوار مفصلات وأدوات قياس',
    caption: 'رسم توضيحي · اعتمد عيّنة الخامة ونوع المفصلات مع الرسم النهائي.',
  },
  'damascus-ajami': {
    coverAlt: 'قاعة دمشقية مكسوة بالخشب المزخرف',
    insideAlt: 'حرفية تلوّن زخرفة بارزة على عيّنة خشبية',
    caption: 'رسم توضيحي · تساعد العينة المنفصلة في مناقشة الألوان من دون المساس بالأصل.',
  },
  'aleppo-water-pressure': {
    coverAlt: 'شرفات مبنى سكني وخزانات مياه على سطحه في حلب',
    insideAlt: 'قطرة ماء تتدلى من حنفية في مطبخ',
    caption: 'رسم توضيحي · دوّن وقت وصول المياه إلى كل طابق ومصدر تغذيته.',
  },
  'idlib-smart-meters': {
    coverAlt: 'عداد مياه رقمي مركّب على أنبوب أزرق',
    insideAlt: 'عامل يسجّل قراءة عداد المياه',
    caption: 'رسم توضيحي · تُسهّل قراءتا العدّاد القديم والجديد مراجعة أول فاتورة.',
  },
  'sahm-sewer-connection': {
    coverAlt: 'أنابيب صرف ومعدات حفر في شارع ببلدة سورية',
    insideAlt: 'مهندسة تراجع مخطط توصيل مع صاحب منزل',
    caption: 'رسم توضيحي · ثبّت نقطة الوصل المعتمدة قبل تسعير الحفر وإعادة البلاط.',
  },
  'tartous-rain-drains': {
    coverAlt: 'مصرف مطري على حافة شارع ساحلي',
    insideAlt: 'ساكنة توثّق تجمع المياه من مدخل مرتفع',
    caption: 'رسم توضيحي · صوّر البركة من موضع آمن يظهر أقرب معلم ومكان المصرف.',
  },
  'ghazlaniyah-water-treatment': {
    coverAlt: 'وحدات معالجة المياه داخل محطة تنقية',
    insideAlt: 'مرشحات مياه منزلية تحت حوض المطبخ',
    caption: 'رسم توضيحي · اسأل عن كمية الماء المعالج وكلفة استبدال المرشحات.',
  },
  'deir-ezzor-water-access': {
    coverAlt: 'منشأة لضخ المياه على ضفة نهر الفرات',
    insideAlt: 'مراجعة مسار تمديدات المياه أمام منزل',
    caption: 'رسم توضيحي · تحقّق من موقع نقطة الربط الخاصة بشارعك.',
  },
  'hazimeh-water-waste': {
    coverAlt: 'تنظيف فناء منزل بمكنسة ودلو ماء',
    insideAlt: 'مياه تفيض من خزان على السطح',
    caption: 'رسم توضيحي · قد يحتاج فيضان الخزان المتكرر إلى معاينة فنية.',
  },
  'latakia-mosquito-control': {
    coverAlt: 'فناء تحيط به نباتات وتتجمع فيه المياه',
    insideAlt: 'مياه راكدة في صحن أصيص',
    caption: 'رسم توضيحي · تتبّع مواضع تجمّع المياه حتى في الأوعية الصغيرة.',
  },
  'homs-rubble-removal': {
    coverAlt: 'آليات ترفع الركام في موقع محاط بالحواجز',
    insideAlt: 'صاحب عقار يقدّم طلباً خطياً لموظف',
    caption: 'رسم توضيحي · اطلب مرجعاً للمتابعة وتحقّق من شمول الموقع قبل حجز أعمال الترميم.',
  },
  'darayya-recycled-pavers': {
    coverAlt: 'بلاط خرساني مصفوف في ساحة تجهيز مواد البناء',
    insideAlt: 'ممر حديقة مرصوف ببلاط إنترلوك بلونين',
    caption: 'رسم توضيحي · أضف تجهيز الأرضية والنقل والتركيب إلى كلفة المتر المربع.',
  },
};

export function guideArt(slug: string) {
  if (!Object.prototype.hasOwnProperty.call(illustrations, slug)) return undefined;
  const stem = '/bamrak/journal/' + slug;
  return { ...illustrations[slug]!, cover: stem + '-cover.webp', inside: stem + '-inside.webp' };
}

// Match entire, canonical article URLs only. Reject trackers, redirects and credentials.
export function guideSource(value: string) {
  if (
    /^https:\/\/sana\.sy\/(?:[a-z-]+\/){1,2}[0-9]{6,9}\/$/u.test(value) ||
    /^https:\/\/www\.undp\.org\/syria\/press-releases\/[a-z0-9-]{1,160}$/u.test(value)
  )
    return value;
  return undefined;
}

export function guidePictureAfter(blocks: readonly string[]) {
  const sources = blocks.findIndex(
    (value) => value === '## المصدر' || value === '## المصادر' || guideSource(value),
  );
  const end = sources === -1 ? blocks.length : sources;
  if (end < 2) return 0;
  let index = Math.ceil(end / 2);
  while (index && blocks[index - 1].startsWith('## ')) index--;
  return index;
}
