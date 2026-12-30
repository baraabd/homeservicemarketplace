import type { SearchPage } from '../search-identity.ts';

// These are hand-written guides, not an inventory of active providers. Keep slugs
// stable across languages. Directory queries match the work-area catalog's labelEn.
type Guide = {
  slug: string;
  catalogCity: string;
  category: string;
  ar: Copy;
  en: Copy;
};

type Copy = {
  city: string;
  service: string;
  overview: string;
  request: string;
  visit: string;
  compare: string;
  question: string;
  details: string;
  estimate: string;
  example: string;
};

const guides: Guide[] = [
  {
    slug: 'damascus',
    catalogCity: 'Damascus',
    category: 'electrical',
    ar: {
      city: 'دمشق',
      service: 'كهربائي',
      overview:
        'لخدمة داخل شقتك أو في مدخل البناء بدمشق، حدّد من سيفتح الباب واسأل عن أجرة الوصول إلى حيّك قبل اختيار العرض.',
      request:
        'لتركيب إنارة أو كشف عطل في دمشق، صِف الغرف المعنيّة واطلب من الكهربائي تقديرًا يفصل كلفة المواد عن أجرة العمل.',
      visit:
        'إذا كان منزلك في المزة مثلًا، اذكر الحي وأقرب نقطة معروفة. وضّح إن كان العمل داخل الشقة أم في مدخل البناء المشترك ومن سينسّق الزيارة.',
      compare:
        'اطلب فصل أجرة الكشف عن التنفيذ واسأل إن كانت أجرة الوصول إلى الحي مشمولة. إن احتجت زيارة ثانية، اتفق على كلفتها مسبقًا.',
      question: 'هل تحتاج تركيبًا جديدًا أم كشف عطل؟',
      details:
        'للتركيب، اذكر عدد نقاط الإنارة أو المقابس والغرف. للكشف، صِف متى ظهر العطل وهل يشمل غرفة واحدة أو أكثر. لا تحتاج إلى تشخيص السبب.',
      estimate:
        'قارن أجرة العمل وتكلفة كل قطعة على حدة. إن تطلب التمديد فتح الجدار، اسأل من سيتولى إعادة التشطيب.',
      example:
        'أحتاج إلى تركيب ثلاث وحدات إنارة في شقة بالمزة. الوحدات موجودة لديّ. هل يشمل العرض فك الإنارة القديمة؟',
    },
    en: {
      city: 'Damascus',
      service: 'Electrician',
      overview:
        'Planning work in your Damascus flat or a shared entrance? Arrange access and check travel fees to your neighbourhood before choosing a quote.',
      request:
        'For a lighting installation or a fault inspection in Damascus, describe the rooms and get separate estimates for materials and labour.',
      visit:
        'For a home in Mezzeh, for example, name the neighbourhood and a nearby landmark. Say whether the job is in your apartment or a shared entrance and who can arrange access.',
      compare:
        'Ask for separate inspection and labour fees. Check travel costs to your neighbourhood and what a return visit would cost.',
      question: 'New installation or a fault inspection?',
      details:
        'Count the lights or outlets and rooms for an installation. For a fault, describe when it started and which rooms are affected. You do not need to diagnose it.',
      estimate:
        'Compare labour and parts separately. If wiring requires opening a wall, ask who will restore the finish.',
      example:
        'I have three light fittings to install in a flat in Mezzeh. Does the quote include removing the old lights?',
    },
  },
  {
    slug: 'aleppo',
    catalogCity: 'Aleppo',
    category: 'ac-repair',
    ar: {
      city: 'حلب',
      service: 'فني تكييف',
      overview:
        'هل يحتاج جهازك إلى صيانة في المنزل أم إلى نقل بين حيّين في حلب؟ راجع ما يشمله العرض من فك ونقل وتركيب.',
      request:
        'صِف أداء المكيّف ومكان الوحدة الخارجية، ثم قارن عروض فنيي التكييف في حلب على أساس كلفة الكشف والقطع والتركيب.',
      visit:
        'لزيارة في الحمدانية، حدّد الحي والجزء الأقرب إليه من المشروع السكني. اذكر الطابق وتوفّر المصعد إذا كان الطلب يتطلب نقل جهاز أو معدات.',
      compare:
        'عند نقل جهاز من منزل لآخر في حلب، بيّن حيّ الانطلاق والوصول. افصل أجرة النقل عن الفك والتركيب لتستطيع مقارنة العروض.',
      question: 'ما المعلومات التي تساعد الفني قبل الزيارة؟',
      details:
        'اذكر نوع المكيّف واستطاعته إن عرفتها، ومكان الوحدة الخارجية. صِف ضعف التبريد أو الصوت غير المعتاد وحدّد إن كان المطلوب صيانة أم نقلًا.',
      estimate:
        'للنقل، راجع طول الأنابيب المشمول وسعر المتر الإضافي. للصيانة، اسأل عن أجرة الفحص وتكلفة التنظيف قبل الموافقة على تبديل قطع.',
      example:
        'مكيّف سبليت في الحمدانية يبرّد لفترة قصيرة ثم يتوقف. الوحدة الخارجية على الشرفة. أريد معرفة أجرة الكشف أولًا.',
    },
    en: {
      city: 'Aleppo',
      service: 'AC technician',
      overview:
        'Does your appliance need a home visit or a move across Aleppo? Find out what a quote covers for removal, delivery and fitting.',
      request:
        'Describe how your AC is running and where the outdoor unit sits. Compare Aleppo technicians’ quotes for inspection, parts and installation.',
      visit:
        'For a visit in Al-Hamdaniya, specify the nearest part of the housing complex. Include the floor and lift access if equipment needs moving.',
      compare:
        'For a move across Aleppo, name both neighbourhoods. Ask for transport, removal and installation as separate items.',
      question: 'What should the technician know before visiting?',
      details:
        'Describe the AC type, capacity if known, and location of the outdoor unit. Mention weak cooling or unusual noise and whether you need maintenance or relocation.',
      estimate:
        'For relocation, compare included pipe length and the rate per extra metre. For maintenance, check inspection and cleaning fees before agreeing to any replacement parts.',
      example:
        'My split AC in Al-Hamdaniya cools briefly and then stops. The outdoor unit is on the balcony. I would like an inspection fee first.',
    },
  },
  {
    slug: 'homs',
    catalogCity: 'Homs',
    category: 'cleaning',
    ar: {
      city: 'حمص',
      service: 'تنظيف منازل',
      overview:
        'قبل الانتقال إلى منزل جديد في حمص، رتّب مواعيد التنظيف والنقل وتحقّق من كلفة تحريك الأثاث وعدد ساعات العمل.',
      request:
        'حدّد مساحة منزلك في حمص والغرف المطلوب تنظيفها. قارن كلفة التنظيف الدوري أو التنظيف بعد الدهان مع المواد والمعدات.',
      visit:
        'عند تجهيز منزل في الوعر قبل الانتقال، حدّد موعد استلام المفتاح وموعد وصول الأثاث. اترك وقتًا بين انتهاء العمل ووصول فريق النقل.',
      compare:
        'للمنازل المفروشة، اتفق على ما يحتاج إلى تحريك ومن يتولاه. عند مقارنة عرض بالساعة بعرض مقطوع، راجع عدد العاملين والمدة المتوقعة.',
      question: 'كيف أصف المساحة المطلوبة للتنظيف؟',
      details:
        'اكتب المساحة التقريبية وعدد الغرف والحمامات. فرّق بين تنظيف دوري وتنظيف بعد الدهان، وحدّد إن كنت تريد الزجاج أو الشرفات أو داخل الخزائن.',
      estimate:
        'اسأل إن كان الفريق يُحضر المعدات ومواد التنظيف، وهل تُحسب النوافذ وإزالة بقايا الدهان ضمن السعر أم بشكل منفصل.',
      example:
        'شقة فارغة في الوعر مساحتها نحو ٩٠ مترًا مربعًا، فيها غرفتان وشرفة. أريد تنظيفًا قبل السكن يشمل زجاج النوافذ.',
    },
    en: {
      city: 'Homs',
      service: 'Home cleaning',
      overview:
        'Moving into a new home in Homs? Coordinate cleaning with delivery, check furniture handling fees and compare the estimated hours.',
      request:
        'Estimate the floor area of your home in Homs and list the rooms to be cleaned. Compare routine or post-paint cleaning, including supplies.',
      visit:
        'For a move into Al-Waer, plan around key collection and furniture delivery. Allow time between cleaning and the arrival of the movers.',
      compare:
        'For a furnished home, agree on who will move furniture. Compare hourly and fixed offers using the proposed crew size and duration.',
      question: 'How do I describe the area to clean?',
      details:
        'Estimate floor area and count rooms and bathrooms. Distinguish routine cleaning from post-paint work. Specify windows, balconies and the inside of cabinets.',
      estimate:
        'Ask whether the crew brings supplies and equipment. Check whether window cleaning and paint residue removal are included.',
      example:
        'An empty flat in Al-Waer, about 90 square metres with two rooms and a balcony. I need move-in cleaning including window glass.',
    },
  },
  {
    slug: 'latakia',
    catalogCity: 'Latakia',
    category: 'carpentry',
    ar: {
      city: 'اللاذقية',
      service: 'نجار',
      overview:
        'لتجهيز منزل في اللاذقية، ابدأ بمقاسات المدخل والقطع الكبيرة. راجع مواعيد القياس والنقل والتركيب قبل تثبيت الطلب.',
      request:
        'تحتاج نجارًا في اللاذقية لإصلاح قطعة أو تفصيل خزانة؟ جهّز المقاسات الأولية وقارن نوع الخشب والمفصلات والتشطيب.',
      visit:
        'إذا كان التسليم إلى شقة في حي الزراعة، اذكر عرض المدخل وتوفّر مصعد. للقطع الكبيرة، اسأل إن كان التجميع يتم في الورشة أم داخل المنزل.',
      compare:
        'ميّز بين موعد أخذ القياسات وموعد التسليم. تأكد من عدد الزيارات الذي يشمله السعر ومن يتحمّل النقل بين الورشة والمنزل.',
      question: 'ما الذي يحتاجه النجار لإعداد عرض أولي؟',
      details:
        'حدّد إن كانت القطعة جديدة أم تحتاج إلى إصلاح. أضف المقاسات التقريبية وصورة للموضع. للخزائن، اذكر عدد الأبواب والرفوف وطريقة الفتح.',
      estimate:
        'قارن نوع الخشب وسماكته والتشطيب والمفصلات. اطلب تثبيت القياسات النهائية قبل البدء بالتصنيع.',
      example:
        'أريد خزانة بعرض مترين في حي الزراعة بثلاثة أبواب ورفوف داخلية. هل يشمل السعر القياس والتركيب والنقل؟',
    },
    en: {
      city: 'Latakia',
      service: 'Carpenter',
      overview:
        'Furnishing a home in Latakia? Measure access for larger items and plan separate appointments for measurement, delivery and assembly.',
      request:
        'Looking for a carpenter in Latakia for a repair or a new wardrobe? Prepare rough measurements and compare wood, hinges and finishes.',
      visit:
        'For delivery to a flat in Al-Ziraa, note entrance width and lift access. Ask whether large items are assembled at the workshop or in your home.',
      compare:
        'Distinguish the measuring appointment from delivery. Confirm the number of visits and who pays for transport from the workshop.',
      question: 'What does a carpenter need for an initial quote?',
      details:
        'Specify a new piece or a repair. Include approximate dimensions and a photo of the space. For wardrobes, count doors and shelves and describe how the doors should open.',
      estimate:
        'Compare wood type and thickness, finish and hinges. Agree on final measurements before fabrication.',
      example:
        'I need a two-metre wardrobe in Al-Ziraa with three doors and internal shelves. Does the price include measurement, fitting and delivery?',
    },
  },
  {
    slug: 'hama',
    catalogCity: 'Ḩamāh',
    category: 'plumbing',
    ar: {
      city: 'حماة',
      service: 'تمديدات صحية',
      overview:
        'للصيانة في مبنى مشترك بحماة، حدّد أولًا من ينسّق الدخول واسأل عن كلفة التشطيب إذا كان الإصلاح يتطلب فتح الجدار.',
      request:
        'لكشف تسرّب أو تركيب مغسلة في حماة، اذكر مكان المشكلة وراجع مع المهني أجرة الكشف والوصلات وما يلزم بعد التركيب.',
      visit:
        'لعمل في بناء مشترك في حي الحاضر، وضّح إن كان موضع العمل داخل منزلك أم في جزء مشترك يحتاج تنسيقًا مع الجيران أو مسؤول البناء.',
      compare:
        'اتفق على موعد المعاينة ومن سيتابع إعادة البلاط أو الدهان إذا لزم الأمر. اطلب تقديرًا مستقلًا لكل مرحلة حتى لا تختلط كلفة التشطيب بأجرة الإصلاح.',
      question: 'كيف أصف تسريبًا أو طلب تركيب؟',
      details:
        'اذكر مكان ظهور الماء، ومتى تلاحظه، وهل يتكرر عند استعمال المغسلة أو المجلى. للتركيب، عدّد القطع الجديدة وبيّن ما اشتريته منها.',
      estimate:
        'اسأل عن أجرة الكشف وسعر الوصلات وما إذا كان العرض يشمل فك القطع القديمة واختبار العمل بعد التركيب.',
      example:
        'يظهر ماء تحت مجلى المطبخ في منزل بحي الحاضر بعد الغسيل. أحتاج إلى كشف وتقدير ثمن القطع قبل تبديلها.',
    },
    en: {
      city: 'Hama',
      service: 'Plumbing',
      overview:
        'For maintenance in a shared building in Hama, arrange access and check the cost of restoring the finish if repairs involve opening a wall.',
      request:
        'For a leak or a new basin in Hama, describe the location and compare inspection, fittings and follow-up work with your plumber.',
      visit:
        'For an apartment building in Al-Hader, clarify whether the work is inside your flat or in a shared area requiring arrangements with neighbours or the building manager.',
      compare:
        'Plan an inspection and ask who will restore tiles or paint if needed. Request a separate estimate for each stage to distinguish finishing from repair costs.',
      question: 'How do I describe a leak or an installation?',
      details:
        'Note where water appears, when you see it and whether it follows use of a sink or basin. For installation, list new fixtures and those you already have.',
      estimate:
        'Check the visit fee and fittings cost. Ask whether the price includes removal of old fixtures and testing after installation.',
      example:
        'Water appears under the kitchen sink in my Al-Hader home after washing up. I need an inspection and a parts estimate before replacement.',
    },
  },
  {
    slug: 'tartus',
    catalogCity: 'Ţarţūs',
    category: 'appliance-repair',
    ar: {
      city: 'طرطوس',
      service: 'صيانة أجهزة منزلية',
      overview:
        'هل يحتاج جهازك في طرطوس إلى زيارة منزلية أم نقل إلى الورشة؟ اسأل عن موعد استعادته وتكلفة نقله قبل بدء العمل.',
      request:
        'دوّن طراز الجهاز ورمز الخطأ لتحضير طلب الصيانة في طرطوس. راجع ثمن القطعة والضمان وكلفة المعاينة المنزلية.',
      visit:
        'إذا كان الجهاز في حي الغمقة الشرقية، وضّح سهولة الوصول إلى البناء وإمكان نقل الجهاز. اسأل إن كانت المعاينة في المنزل أم في الورشة.',
      compare:
        'عند الحاجة إلى ورشة، راجع كلفة النقل ذهابًا وإيابًا وموعد الإرجاع. اتفق على كيفية إبلاغك بالسعر النهائي قبل تنفيذ الإصلاح.',
      question: 'ما المعلومات المهمة عن الجهاز؟',
      details:
        'اذكر نوع الجهاز والشركة والطراز إن توفر، وما يحدث عند الاستخدام. أضف رمز الخطأ الظاهر على الشاشة، وتجنّب تصوير بيانات شخصية أو أرقام تسلسلية.',
      estimate:
        'قارن أجرة الفحص والعمل وثمن القطعة البديلة. اسأل عن نوع القطعة ومدة الضمان إن وُجد، وهل تُخصم أجرة الكشف من كلفة الإصلاح.',
      example:
        'غسالة في الغمقة الشرقية تتوقف قبل العصر. أريد عرضًا يوضح أجرة المعاينة في المنزل وتكلفة النقل إن احتاجت إلى الورشة.',
    },
    en: {
      city: 'Tartus',
      service: 'Appliance repair',
      overview:
        'Does the appliance in your Tartus home need a visit or a trip to a workshop? Ask about transport costs and return dates before work starts.',
      request:
        'Include the model and error code when requesting an appliance repair in Tartus. Check the cost of parts, warranty terms and home inspection fees.',
      visit:
        'For an appliance in East Al-Ghamqa, describe building access and whether it can be moved. Ask whether the inspection takes place at home or in a workshop.',
      compare:
        'If a workshop is needed, check two-way transport and the return date. Agree on how the final price will be confirmed before repair.',
      question: 'Which appliance details matter?',
      details:
        'Include the appliance type, brand and model if known. Describe when the problem happens and any displayed error code. Keep personal details and serial numbers out of photos.',
      estimate:
        'Compare inspection, labour and part costs. Ask about the replacement part, any warranty and whether the inspection fee counts towards the repair.',
      example:
        'My washing machine in East Al-Ghamqa stops before spinning. Please quote the home visit and transport if a workshop is needed.',
    },
  },
];

type LocalDocument = SearchPage & {
  catalogCity?: string;
  category?: string;
};

export function localPages(ar: boolean): LocalDocument[] {
  const title = (heading: string) => heading + (ar ? ' | بأمرك' : ' | BAmrak');
  const index = ar ? 'دليل الخدمات المنزلية في سوريا' : 'Home services by city in Syria';
  const pages: LocalDocument[] = [
    {
      path: '/cities',
      title: title(index),
      heading: index,
      description: ar
        ? 'اختر مدينتك واقرأ أمثلة لطلبات الصيانة والتنظيف، ثم راجع دليل المهنيين وقارن بنود العرض قبل الحجز.'
        : 'Choose a city, see example repair and cleaning requests, then browse the directory and compare quotes before booking.',
      sections: [
        {
          heading: ar ? 'هل تشمل الخدمة حيّي؟' : 'Is my neighbourhood covered?',
          text: ar
            ? 'هذه أدلة تساعدك على إعداد الطلب. تختلف التغطية بحسب موقع العمل ونطاق كل مهني ومواعيده. تأكّد من إمكانية الوصول إلى حيّك قبل الحجز.'
            : 'These guides help you prepare a request. Coverage depends on the work location, professional’s service radius and schedule. Confirm access to your neighbourhood before booking.',
        },
      ],
      links: [],
    },
  ];
  for (const guide of guides) {
    const copy = ar ? guide.ar : guide.en;
    const { city, service } = copy;
    const path = '/cities/' + guide.slug;
    const servicePath = path + '/' + guide.category;
    const cityHeading = ar ? 'خدمات منزلية في ' + city : 'Home services in ' + city;
    const serviceHeading = service + (ar ? ' في ' : ' in ') + city;
    const local = { city, catalogCity: guide.catalogCity };
    pages[0].links.push({ href: path, label: cityHeading });
    pages.push(
      {
        ...local,
        path,
        title: title(cityHeading),
        heading: cityHeading,
        description: copy.overview,
        sections: [
          { heading: ar ? 'كيف أرتّب الزيارة؟' : 'Planning the visit', text: copy.visit },
          { heading: ar ? 'ماذا أقارن بين العروض؟' : 'Comparing offers', text: copy.compare },
          {
            heading: ar ? 'هل يتوفر مهني في حيّي؟' : 'Is my area covered?',
            text: ar
              ? 'يعرض الدليل مهنيين من المدينة. تختلف حدود التغطية ومواعيد الزيارة لكل مهني، لذا تأكّد من وصوله إلى حيّك قبل الحجز.'
              : 'The directory lists professionals by city. Coverage and schedules vary by professional. Confirm your neighbourhood is served before booking.',
          },
        ],
        links: [
          { href: servicePath, label: serviceHeading },
          { href: '/#services', label: ar ? 'كل الخدمات' : 'All services' },
          { href: '/cities', label: index },
        ],
      },
      {
        ...local,
        path: servicePath,
        category: guide.category,
        service,
        title: title(serviceHeading),
        heading: serviceHeading,
        description: copy.request,
        sections: [
          { heading: copy.question, text: copy.details },
          { heading: ar ? 'كيف أراجع السعر؟' : 'How do I check the price?', text: copy.estimate },
          {
            heading: ar ? 'مثال لطلب يمكنك تعديله' : 'Example request to adapt',
            text: copy.example,
          },
        ],
        links: [
          { href: path, label: cityHeading },
          { href: '/services/' + guide.category, label: ar ? 'تفاصيل الخدمة' : 'Service details' },
          { href: '/cities', label: index },
        ],
      },
    );
  }
  return pages;
}
