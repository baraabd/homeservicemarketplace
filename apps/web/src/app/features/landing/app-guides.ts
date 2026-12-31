import type { SearchPage } from './search-identity';

export function appGuides(ar: boolean): SearchPage[] {
  return [
    {
      path: '/apps/customer',
      title: ar
        ? 'وضع العميل في تطبيق بأمرك | اطلب خدمات منزلية في سوريا'
        : 'BAmrak for customers | Request home services in Syria',
      heading: ar ? 'وضع العميل في تطبيق بأمرك' : 'BAmrak for customers',
      description: ar
        ? 'هل تحتاج إلى فني تكييف في حلب أو كهربائي في دمشق؟ اختر الخدمة في تطبيق بأمرك (BAmrak) في سوريا، وصِف العطل وقارن عروض المهنيين قبل الحجز.'
        : 'Need AC repair in Aleppo or an electrician in Damascus? Choose a home service in Syria with BAmrak, describe the job and compare quotes before booking.',
      sections: ar
        ? [
            {
              heading: 'ماذا أكتب في الطلب؟',
              text: 'اذكر نوع العمل وعدد القطع والموعد المناسب. مثال من حلب، «لديّ مكيّف سبليت يعمل دون تبريد. أحتاج معاينة بعد الظهر. ما أجرة الكشف؟» تجنّب إظهار عنوانك أو وثائقك في الصور.',
            },
            {
              heading: 'هل يشمل عرض الصيانة أجرة الكشف؟',
              text: 'قد يشمل عرضٌ زيارة الفني فقط، ويشمل آخر الكشف والإصلاح. اسأل إن كانت أجرة الكشف تُخصم عند تنفيذ العمل، واطلب تقديرًا منفصلًا للقطع والنقل قبل مقارنة الإجماليين.',
            },
            {
              heading: 'متى ألتزم بالحجز؟',
              text: 'تستطيع تصفّح الخدمات أولًا ثم تأكيد حسابك عند إرسال الطلب. راجع العرض والموعد قبل القبول، وتابع الحجز من حسابك. يعتمد وصول العروض على توافر المهنيين في منطقتك.',
            },
          ]
        : [
            {
              heading: 'Describe the job',
              text: 'Include the task, quantity and preferred time. For example, “My split AC runs without cooling. Can you inspect it after noon? What is the visit fee?” Keep addresses and documents out of photos.',
            },
            {
              heading: 'Does the quote include the inspection?',
              text: 'One quote may cover a visit while another includes the repair. Ask if the inspection fee counts towards the repair bill and check parts and travel costs before comparing totals.',
            },
            {
              heading: 'Confirm your booking',
              text: 'Browse first and verify your account when submitting. Review terms and timing before accepting. Follow the booking from your account. Offers depend on local availability.',
            },
          ],
      links: [
        {
          href: '/cities/aleppo/ac-repair',
          label: ar ? 'اطلب صيانة مكيّف في حلب' : 'Request AC repair in Aleppo',
        },
        {
          href: '/cities/damascus/electrical',
          label: ar ? 'اطلب كهربائيًا في دمشق' : 'Request an electrician in Damascus',
        },
        { href: '/cities', label: ar ? 'اختر مدينتك' : 'Find your city' },
        { href: '/guides', label: ar ? 'دليل اختيار العرض' : 'Compare offers' },
        { href: '/apps/professional', label: ar ? 'تعمل في الصيانة؟' : 'Are you a professional?' },
      ],
    },
    {
      path: '/apps/professional',
      title: ar
        ? 'وضع المهني في تطبيق بأمرك | التسجيل وتقديم العروض في سوريا'
        : 'BAmrak for professionals | Register and quote for work in Syria',
      heading: ar ? 'وضع المهني في تطبيق بأمرك' : 'BAmrak for professionals',
      description: ar
        ? 'تعمل في الصيانة أو الخدمات المنزلية في سوريا؟ أضف ملفًا مهنيًا إلى حسابك في بأمرك (BAmrak)، وحدّد تخصصك ومنطقة عملك، وتعرّف على طريقة تقديم عرض سعر بعد اعتماد ملفك.'
        : 'Work in home services in Syria? Add a professional profile to your BAmrak account, choose your trade and service area, and learn how to quote for work once your profile is approved.',
      sections: ar
        ? [
            {
              heading: 'كيف أجهّز ملفي؟',
              text: 'اختر الخدمات التي تنفّذها فعليًا. اضبط نقطة العمل والساعات المتاحة، وأرفق صور أعمالك بإذن أصحابها. استخدم قسم التحقق وحده لرفع وثائق الهوية.',
            },
            {
              heading: 'متى أستطيع تقديم عرض؟',
              text: 'بعد مراجعة الملف واعتماده، تظهر الفرص وفق تخصصك ونطاق العمل وشروط باقتك. التسجيل لا يضمن وصول طلبات.',
            },
            {
              heading: 'كيف أكتب عرض سعر واضحًا؟',
              text: 'لتركيب إنارة مثلًا، حدّد عدد الوحدات ووقت التنفيذ ومن يشتري القطع. يمكنك كتابة «يشمل العرض فكّ وحدتين وتركيب بديلتين يقدّمهما العميل خلال زيارة واحدة. أتفق معك على أي تمديد إضافي قبل بدء العمل». احسب صافي العرض بعد خصم النقل والمواد.',
            },
            {
              heading: 'كيف أحمي خصوصيتي؟',
              text: 'راجع البيانات الظاهرة للعملاء في معاينة ملفك. موافقتك على ظهور صفحة عامة في محركات البحث اختيارية ومنفصلة عن تقديم الملف للمراجعة.',
            },
          ]
        : [
            {
              heading: 'Prepare your profile',
              text: 'Select work you perform, set your area and schedule and share work photos with permission. Upload identity documents only through verification.',
            },
            {
              heading: 'When can I send offers?',
              text: 'After approval, opportunities depend on your skills, service area and plan. Registration does not guarantee jobs.',
            },
            {
              heading: 'How do I write a clear quote?',
              text: 'For a lighting job, specify who supplies the fixtures and when you can finish. For example, “I can remove two lights and install your replacements in one visit. We’ll agree on the cost of any extra wiring before I start.” Deduct materials and travel to estimate your net earnings.',
            },
            {
              heading: 'Manage privacy',
              text: 'Preview what customers can see. Opting into a public page for search engines is a separate choice from submitting your application.',
            },
          ],
      links: [
        { href: '/tools', label: ar ? 'احسب صافي عرض السعر' : 'Estimate your net earnings' },
        { href: '/faq', label: ar ? 'الأسئلة الشائعة' : 'FAQ' },
        { href: '/apps/customer', label: ar ? 'تحتاج إلى خدمة؟' : 'Need a service?' },
      ],
    },
  ];
}
