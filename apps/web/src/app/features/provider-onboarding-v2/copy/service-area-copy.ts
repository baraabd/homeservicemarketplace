// Sprint 9B.19 — every string V2 Task 3 renders.
//
// Two things this copy must get right, because they are acceptance criteria
// rather than polish:
//
//   PRIVACY. The provider is being asked where they are based, which is often
//   their home. They will only answer honestly if they know what is published,
//   so the screen says it plainly and in the same breath as the question —
//   not in a policy nobody opens.
//
//   NO PROMISES. A larger radius is not more work. Saying "reach more
//   customers" would be a volume guarantee the marketplace cannot keep, and
//   the provider who travels further on that promise pays for the fuel.

export type Lang = 'en' | 'ar';

export interface ServiceAreaCopy {
  heading: string;
  intro: string;

  // Base
  baseLegend: string;
  baseHint: string;
  cityLabel: string;
  cityPlaceholder: string;
  cityRequired: string;
  countryLabel: string;
  countryPlaceholder: string;

  // Device location
  useMyLocation: string;
  locating: string;
  locationHelp: string;
  permissionDenied: string;
  permissionUnavailable: string;
  enterManually: string;
  clearLocation: string;
  mapInstructions: string;
  selectedPoint: string;
  zoomIn: string;
  zoomOut: string;
  useMapCentre: string;
  mapUnavailable: string;
  cityCenterUnavailable: string;
  locationSelected: string;
  cityLookupFailed: string;
  locationSelectedManually: string;
  pointOutsideMarket: string;
  radiusMissing: string;
  locationServiceHint: string;

  // Privacy
  privacyTitle: string;
  privacyBody: string;
  privacyPublic: string;

  // Radius
  radiusLegend: string;
  radiusValue: (km: number) => string;
  radiusBasedOn: (mode: string) => string;
  radiusNoBasis: string;
  radiusBounds: (min: number, max: number) => string;
  radiusReduceHint: string;

  // Timezone
  timezoneResolved: (city: string, offset: string) => string;
  timezoneNeedsConfirmation: string;

  // Area preview
  previewTitle: string;
  previewApprox: (km: number) => string;
  previewNoLocation: string;

  // ── Sprint 9B.20 — earned service-area expansion ───────────────────────
  //
  // THE COPY RULE. A wider radius is PERMISSION, not work. "You will get more
  // jobs" is a promise the marketplace cannot keep and the provider who drives
  // further on it pays for the fuel. Every line below is qualified, and a test
  // forbids the unqualified phrasings.

  rewardLockedTitle: string;
  rewardUnlockedTitle: (km: number) => string;
  /** The only benefit claim made anywhere in this feature. */
  rewardBenefit: string;
  rewardNoObligation: string;
  rewardNextTier: (km: number) => string;
  rewardProgressLabel: string;
  rewardAtTop: string;
  rewardMet: string;
  rewardNotMet: string;
  rewardCountOf: (current: number, target: number) => string;
  rewardRatingOf: (current: number, target: number) => string;
  criterionNames: Record<string, string>;

  transportNames: Record<string, string>;

  // ── Sprint 09B.29 Phase 5A — the approved work-area screen ─────────────
  /** The single field the approved screen asks for. */
  areaLabel: string;
  areaHint: string;
  /** The map is decorative to sighted users and a described AREA to everyone
   *  else, so it carries its radius in its own accessible name. */
  mapAlt: (km: number) => string;
  /** The reward sentence, composed from what the SERVER granted and why. */
  rewardBecause: (km: number, transport: string) => string;
  rewardThen: (ratings: number, km: number) => string;
}

export const SERVICE_AREA_COPY: Record<Lang, ServiceAreaCopy> = {
  en: {
    areaLabel: 'City or neighborhood',
    areaHint: 'This is your starting point, not a published home address.',
    mapAlt: (km) => `Map showing a ${km} kilometre work radius`,
    rewardBecause: (km, transport) =>
      `Your current radius is ${km} km because you selected a ${transport}.`,
    rewardThen: (ratings, km) => ` After ${ratings} excellent ratings, it expands to ${km} km.`,

    heading: 'Where you work',
    intro: 'Tell us where you are based and how far you are willing to travel.',

    baseLegend: 'Your operating base',
    baseHint: 'The place you usually set off from. We ask once — you do not need to repeat it.',
    cityLabel: 'City',
    cityPlaceholder: 'e.g. Damascus',
    cityRequired: 'Enter the city you work from.',
    countryLabel: 'Country',
    countryPlaceholder: 'Choose a country',

    useMyLocation: 'Use my current location',
    locating: 'Finding your location…',
    locationHelp: 'Optional. Fill the city from your location, or enter it manually.',
    permissionDenied:
      'Location permission was not granted. Enter your city and choose your country manually.',
    permissionUnavailable:
      'We could not get your location. Enter your city and choose your country manually.',
    enterManually: 'Enter it manually',
    clearLocation: 'Remove the pinned location',
    mapInstructions:
      'Move and pinch to zoom. Tap or drag the red pin. Keyboard: use arrow keys, then Use map centre.',
    selectedPoint: 'Your private starting point',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    useMapCentre: 'Use map centre',
    mapUnavailable:
      'Map tiles could not load. You can still enter your city and choose your country.',
    cityCenterUnavailable: 'This city has no mapped centre. You can still place your own pin.',
    locationSelected: 'Location selected and city filled in. Check the city before continuing.',
    cityLookupFailed:
      'Location selected. We could not find its city name; enter or check the city above.',
    locationSelectedManually: 'Starting point selected. Check that the city above matches it.',
    pointOutsideMarket:
      'That point is outside the country you selected, so it was not saved. Choose a point inside it.',
    radiusMissing:
      'Your work radius is not available yet. Choose your country or retry loading the page.',
    locationServiceHint:
      'With permission, we can fill an empty work area automatically. OpenStreetMap receives the coordinates to look up your city.',

    privacyTitle: 'Your exact location stays private',
    privacyBody:
      'Customers see your approximate work area. Sharing a live trip with a booked customer is a separate choice.',
    privacyPublic:
      'Publicly visible: your city and a rough area. Never your street or a pin on your home.',

    radiusLegend: 'How far you travel',
    radiusValue: (km) => (km === 1 ? 'Up to 1 km' : `Up to ${km} km`),
    radiusBasedOn: (mode) => `Suggested because you travel by ${mode}.`,
    radiusNoBasis: 'A starting suggestion. Tell us how you travel and we will refine it.',
    radiusBounds: (min, max) => `Between ${min} and ${max} km.`,
    // Deliberately not "reach more customers": that is a volume promise, and
    // the provider who drives further on it pays for the fuel.
    radiusReduceHint: 'Choose what you are actually willing to travel. You can change it any time.',

    timezoneResolved: (city, offset) => `Times will be shown in ${city} time (${offset}).`,
    timezoneNeedsConfirmation: 'We will confirm your time zone when you set your working hours.',

    previewTitle: 'What customers see',
    previewApprox: (km) => `An approximate area about ${km} km across.`,
    previewNoLocation: 'Add a city to see the area customers will see.',

    rewardLockedTitle: 'Travel further as you go',
    rewardUnlockedTitle: (km) => `You can now set your radius up to ${km} km`,
    // Qualified on purpose. Never "will increase your requests".
    rewardBenefit: 'May help you appear to more nearby customers.',
    rewardNoObligation:
      'This raises the limit only. Your radius stays where you set it until you change it.',
    rewardNextTier: (km) => `Next: up to ${km} km`,
    rewardProgressLabel: 'What it takes',
    rewardAtTop: 'You have reached the widest area available here.',
    rewardMet: 'Done',
    rewardNotMet: 'Not yet',
    rewardCountOf: (current, target) => `${current} of ${target}`,
    rewardRatingOf: (current, target) => `${current.toFixed(1)} of ${target.toFixed(1)}`,
    criterionNames: {
      VERIFICATION: 'Identity verified',
      COMPLETED_JOBS: 'Jobs completed',
      RATING: 'Average rating',
      RATING_SAMPLE: 'Reviews received',
      // The three below carry no numbers, here or from the server: publishing
      // an anti-abuse threshold turns a limit into a budget.
      CANCELLATION_RATE: 'Few cancellations by you',
      COMPLAINTS: 'No open complaints',
      RESPONSE_TIME: 'Replying to requests promptly',
      AVAILABILITY: 'Available for work',
    },

    transportNames: {
      ON_FOOT: 'foot',
      MOTORCYCLE: 'motorcycle',
      CAR: 'car',
      VAN: 'van',
      TRUCK: 'truck',
      PUBLIC_TRANSPORT: 'public transport',
    },
  },
  ar: {
    areaLabel: 'المدينة أو الحي',
    areaHint: 'هذه نقطة الانطلاق وليست عنوان سكن منشوراً.',
    mapAlt: (km) => `خريطة نطاق عمل ${km} كيلومتراً`,
    rewardBecause: (km, transport) => `نطاقك الحالي ${km} كم بسبب اختيار ${transport}.`,
    rewardThen: (ratings, km) => ` بعد ${ratings} تقييمات ممتازة يتوسع إلى ${km} كم.`,

    heading: 'أين تعمل',
    intro: 'أخبرنا أين مقرّك وإلى أي مدى أنت مستعد للتنقّل.',

    baseLegend: 'مقرّ عملك',
    baseHint: 'المكان الذي تنطلق منه عادة. نسأل مرة واحدة فقط — لا حاجة لتكراره.',
    cityLabel: 'المدينة',
    cityPlaceholder: 'مثال: دمشق',
    cityRequired: 'أدخل المدينة التي تعمل منها.',
    countryLabel: 'الدولة',
    countryPlaceholder: 'اختر الدولة',

    useMyLocation: 'استخدام موقعي الحالي',
    locating: 'جارٍ تحديد موقعك…',
    locationHelp: 'اختياري. عبّئ المدينة من موقعك أو أدخلها يدويًا.',
    permissionDenied: 'لم يُمنح إذن الموقع. أدخل المدينة واختر الدولة يدويًا.',
    permissionUnavailable: 'تعذّر تحديد موقعك. أدخل المدينة واختر الدولة يدويًا.',
    enterManually: 'إدخال يدوي',
    clearLocation: 'إزالة الموقع المحدد',
    mapInstructions:
      'حرّك وكبّر بإصبعين، ثم اضغط أو اسحب الدبوس الأحمر. بلوحة المفاتيح: استخدم الأسهم ثم «استخدام وسط الخريطة».',
    selectedPoint: 'نقطة انطلاقك الخاصة',
    zoomIn: 'تكبير الخريطة',
    zoomOut: 'تصغير الخريطة',
    useMapCentre: 'استخدام وسط الخريطة',
    mapUnavailable: 'تعذّر تحميل الخريطة. يمكنك إدخال المدينة واختيار الدولة يدويًا.',
    cityCenterUnavailable: 'مركز المدينة غير متاح على الخريطة. يمكنك تحديد نقطة انطلاقك يدويًا.',
    locationSelected: 'تم تحديد النقطة وتعبئة المدينة. راجع اسم المدينة قبل المتابعة.',
    cityLookupFailed: 'تم تحديد النقطة وتعذّر معرفة اسم المدينة. أدخل المدينة أو راجعها أعلاه.',
    locationSelectedManually: 'تم تحديد نقطة الانطلاق. تأكد من مطابقة المدينة أعلاه لها.',
    pointOutsideMarket: 'هذه النقطة خارج الدولة التي اخترتها، لذلك لم تُحفظ. اختر نقطة داخلها.',
    radiusMissing: 'نطاق التنقّل غير متاح بعد. اختر الدولة أو أعد تحميل الصفحة.',
    locationServiceHint:
      'عند منح الإذن قد نملأ منطقة العمل الفارغة تلقائيًا. تتلقّى OpenStreetMap الإحداثيات لمعرفة مدينتك.',

    privacyTitle: 'موقعك الدقيق يبقى خاصاً',
    privacyBody:
      'يرى العملاء منطقة عملك التقريبية. مشاركة موقعك أثناء الطريق مع عميل الحجز خيار منفصل.',
    privacyPublic: 'الظاهر للعموم: مدينتك ومنطقة تقريبية. لا شارعك ولا علامة على منزلك.',

    radiusLegend: 'إلى أي مدى تتنقّل',
    radiusValue: (km) => (km === 1 ? 'حتى 1 كم' : `حتى ${km} كم`),
    radiusBasedOn: (mode) => `اقتراح لأنك تتنقّل بـ${mode}.`,
    radiusNoBasis: 'اقتراح مبدئي. أخبرنا كيف تتنقّل وسنحسّنه.',
    radiusBounds: (min, max) => `بين ${min} و${max} كم.`,
    radiusReduceHint: 'اختر ما أنت مستعد فعلاً للتنقّل إليه. يمكنك تغييره في أي وقت.',

    timezoneResolved: (city, offset) => `ستُعرض الأوقات بتوقيت ${city} (${offset}).`,
    timezoneNeedsConfirmation: 'سنؤكّد منطقتك الزمنية عند تحديد ساعات عملك.',

    previewTitle: 'ما يراه العملاء',
    previewApprox: (km) => `منطقة تقريبية بعرض ${km} كم تقريباً.`,
    previewNoLocation: 'أضف مدينة لرؤية المنطقة التي سيراها العملاء.',

    rewardLockedTitle: 'وسّع نطاقك مع الوقت',
    rewardUnlockedTitle: (km) => `يمكنك الآن ضبط نطاقك حتى ${km} كم`,
    rewardBenefit: 'قد يساعد ذلك في ظهورك لعملاء أقرب إليك.',
    rewardNoObligation: 'هذا يرفع الحد الأقصى فقط. يبقى نطاقك كما ضبطته حتى تغيّره بنفسك.',
    rewardNextTier: (km) => `التالي: حتى ${km} كم`,
    rewardProgressLabel: 'ما الذي يتطلبه ذلك',
    rewardAtTop: 'لقد وصلت إلى أوسع نطاق متاح هنا.',
    rewardMet: 'مكتمل',
    rewardNotMet: 'ليس بعد',
    rewardCountOf: (current, target) => `${current} من ${target}`,
    rewardRatingOf: (current, target) => `${current.toFixed(1)} من ${target.toFixed(1)}`,
    criterionNames: {
      VERIFICATION: 'تم التحقق من الهوية',
      COMPLETED_JOBS: 'أعمال مكتملة',
      RATING: 'متوسط التقييم',
      RATING_SAMPLE: 'تقييمات مستلمة',
      CANCELLATION_RATE: 'عدد قليل من الإلغاءات من طرفك',
      COMPLAINTS: 'لا شكاوى مفتوحة',
      RESPONSE_TIME: 'الرد على الطلبات بسرعة',
      AVAILABILITY: 'متاح للعمل',
    },

    transportNames: {
      ON_FOOT: 'المشي',
      MOTORCYCLE: 'دراجة نارية',
      CAR: 'سيارة',
      VAN: 'فان',
      TRUCK: 'شاحنة',
      PUBLIC_TRANSPORT: 'المواصلات العامة',
    },
  },
};
