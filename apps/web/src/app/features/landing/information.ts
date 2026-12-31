import { socialProfiles, type SearchPage } from './search-identity';

export function informationPages(ar: boolean): SearchPage[] {
  const brand = ar ? ' | بأمرك' : ' | BAmrak';
  const home = { href: '/#services', label: ar ? 'اختر خدمة' : 'Choose a service' };
  const cities = { href: '/cities', label: ar ? 'دليل المدن' : 'City guides' };
  const guides = { href: '/guides', label: ar ? 'المدوّنة والأدلة' : 'Blog and guides' };
  const faq = { href: '/faq', label: ar ? 'الأسئلة الشائعة' : 'FAQ' };
  const contact = { href: '/legal/contact', label: ar ? 'تواصل معنا' : 'Contact us' };
  const about = { href: '/about', label: ar ? 'من نحن' : 'About us' };
  const press = { href: '/press', label: ar ? 'المركز الإعلامي' : 'Press room' };
  const identity = ar
    ? 'بأمرك (BAmrak) منصة رقمية سورية تربط أصحاب المنازل بمهنيي الصيانة والخدمات المنزلية عبر bamrak.com. يمكنك وصف العمل ومقارنة العروض واختيار المهني ومتابعة الحجز.'
    : 'BAmrak is a Syrian home services marketplace. At bamrak.com, households can describe a job, compare offers from professionals, choose a provider and follow a booking.';
  function page(
    item: typeof about,
    heading: string,
    description: string,
    sections: string[][],
    links: SearchPage['links'],
  ): SearchPage {
    return {
      path: item.href,
      title: heading + brand,
      heading,
      description,
      sections: sections.map(([heading, text]) => ({ heading, text })),
      links,
    };
  }
  return [
    page(
      about,
      ar ? 'ما هي منصة بأمرك؟' : 'What is BAmrak?',
      identity,
      ar
        ? [
            [
              'كيف تختار المهني؟',
              'اختر التخصص وأضف صورًا توضح المشكلة من دون إظهار وجوه أو أوراق شخصية. عند ورود عروض، راجع الأعمال السابقة ونطاق العمل وموعد الزيارة قبل تأكيد الحجز.',
            ],
            [
              'هل أنت مهني؟',
              'حدّد تخصصاتك ومناطق عملك وأوقاتك وأرفق نماذج من أعمالك. بعد مراجعة ملفك واعتماده يمكنك الاطلاع على الطلبات المناسبة وتقديم عرضك.',
            ],
            [
              'أين تعمل المنصة؟',
              'نركّز على الخدمات المنزلية في سوريا. يتغيّر توفر المهنيين من حي إلى آخر بحسب نطاق العمل والتخصص والمواعيد. راجع الدليل عند التخطيط للزيارة.',
            ],
          ]
        : [
            [
              'How do I choose a professional?',
              'Pick a trade and add a photo without personal documents or faces in view. Compare previous work, scope and availability before confirming.',
            ],
            [
              'Do you offer a service?',
              'Specify your specialties, area and schedule and share work samples. After profile review and approval, you can respond to suitable requests.',
            ],
            [
              'Where is it available?',
              'BAmrak focuses on home services in Syria. Coverage depends on the neighbourhood, trade and schedule. Check the directory before arranging a visit.',
            ],
          ],
      [
        home,
        cities,
        { href: '/explore/pro', label: ar ? 'الانضمام كمهني' : 'Join as a professional' },
        faq,
        press,
        contact,
        ...socialProfiles,
      ],
    ),
    page(
      guides,
      ar ? 'مدوّنة بأمرك' : 'BAmrak journal',
      ar
        ? 'أفكار للبيت السوري، من أول خطوة في الصيانة إلى اختيار الألوان ومقارنة عروض المهنيين.'
        : 'Ideas for Syrian homes, from planning a repair to choosing colours and comparing professional quotes.',
      ar
        ? [
            [
              'كيف أصف العطل؟',
              'ابدأ بما تلاحظه ووقت ظهوره. بدلًا من «المكيف معطّل»، اكتب «المكيف يعمل لكن الهواء لا يبرد منذ أمس، والمشكلة في غرفة واحدة». أضف النوع وصورة الملصق بعد إخفاء الرقم التسلسلي إن أمكن.',
            ],
            [
              'كيف أقارن عرضين مختلفين؟',
              'دوّن لكل عرض أجرة العمل وثمن المواد والنقل وتكلفة الكشف. إذا شمل عرض الدهان المواد واستثناها الآخر فاطلب تفصيلًا للكمية والنوع وعدد الطبقات قبل مقارنة الإجماليين.',
            ],
            [
              'كيف أجهّز الزيارة؟',
              'اتفق على موعد الوصول والمدة المتوقعة، واذكر الطابق وتوفر المصعد وحاجة العمل إلى إذن دخول. إذا تغيّر نطاق العمل بعد المعاينة، راجع السعر الجديد والمدة قبل الموافقة.',
            ],
          ]
        : [
            [
              'Describe the symptom',
              'Give a start time and a specific observation. For example, “The AC runs but has blown warm air since yesterday in one room.” Include the model or a photo of its label with the serial number covered.',
            ],
            [
              'Compare like for like',
              'Separate labour, materials, transport and inspection fees. If only one paint quote includes materials, ask for the amount, paint type and number of coats before comparing totals.',
            ],
            [
              'Plan the visit',
              'Agree on arrival and duration. Mention the floor, lift access and entry restrictions. Review revised costs and timing before agreeing to any work added after inspection.',
            ],
          ],
      [
        home,
        cities,
        { href: '/tools', label: ar ? 'حاسبات الدهان والبلاط' : 'Paint and tile calculators' },
        faq,
      ],
    ),
    page(
      faq,
      ar ? 'أسئلة شائعة عن الطلب والحجز' : 'Request and booking FAQ',
      ar
        ? 'إجابات للعملاء والمهنيين عن الحساب والأسعار وتوفر الخدمات المنزلية في سوريا.'
        : 'Answers about accounts, pricing and home service availability in Syria.',
      ar
        ? [
            [
              'هل أحتاج إلى حساب لبدء الطلب؟',
              'يمكنك اختيار الخدمة وكتابة التفاصيل قبل التسجيل. تحتاج إلى تأكيد حسابك عند إرسال الطلب لتتمكن من متابعة العروض.',
            ],
            [
              'هل ألتزم بالدفع عند نشر طلب؟',
              'نشر طلبك لا يُلزمك بقبول عرض. راجع أجرة الكشف والمواد والنقل والسعر النهائي مع المهني قبل الحجز.',
            ],
            [
              'ما الفرق بين السعر بالساعة والسعر الإجمالي؟',
              'عند التسعير بالساعة تعتمد الأجرة على مدة العمل. اطلب تقديرًا للوقت. وعند التسعير الإجمالي تأكد مما يشمله المبلغ وما يُحتسب بشكل منفصل.',
            ],
            [
              'ماذا أفعل إن لم تظهر ملفات في مدينتي؟',
              'تحقّق من اسم المدينة والتخصص، ثم وسّع بحثك في الدليل. يمكنك وصف المهمة في طلب عام عند توفر الخيار. وصول العروض يعتمد على توفر مهنيين ضمن نطاقك.',
            ],
            [
              'متى أستطيع تقديم عروض كمهني؟',
              'أكمل ملفك وأرسله للمراجعة. بعد الاعتماد تظهر الطلبات المناسبة وفق التخصص ونطاق العمل وشروط الباقة.',
            ],
          ]
        : [
            [
              'Can I start as a guest?',
              'Yes. Choose a service and describe the job first. Verify your account when submitting to follow your offers.',
            ],
            [
              'Does posting commit me to an offer?',
              'No. Confirm visit fees, parts, transport and the final price before booking.',
            ],
            [
              'Hourly or fixed price?',
              'Hourly quotes depend on time spent, so ask for a duration estimate. With a fixed quote, check what the price covers and what costs extra.',
            ],
            [
              'Why are there no profiles in my city?',
              'Check the spelling and specialty, then broaden the directory search. You can describe your job in a general request if available. Responses depend on local coverage.',
            ],
            [
              'When can I send quotes?',
              'Submit your professional profile for review. After approval, relevant jobs depend on specialty, coverage and plan conditions.',
            ],
          ],
      [guides, home, contact],
    ),
    page(
      press,
      ar ? 'المركز الإعلامي لمنصة بأمرك' : 'BAmrak press room',
      ar
        ? 'تعريف مختصر للنشر، وشعار بأمرك، وروابط القنوات الرسمية وطلبات التواصل الإعلامي.'
        : 'A short media introduction, brand mark, official channels and contact details.',
      ar
        ? [
            ['نبذة للنشر', identity],
            [
              'كيف يُكتب الاسم؟',
              'الاسم العربي «بأمرك» والاسم اللاتيني BAmrak. عند التعريف الأول نستخدم «بأمرك للخدمات المنزلية في سوريا» مع رابط الموقع الرسمي https://bamrak.com/.',
            ],
            [
              'للتقارير والمقابلات',
              'لترتيب عرض توضيحي أو الاستفسار عن التغطية في مدينة محددة، أرسل اسم الجهة الإعلامية وموضوع التقرير وموعد النشر عبر صفحة التواصل. اطلب موافقة أصحاب التجارب قبل نشر صورهم أو تفاصيل طلباتهم.',
            ],
          ]
        : [
            ['For publication', identity],
            [
              'Brand spelling',
              'Use بأمرك in Arabic and BAmrak in English. On first mention, include “home services in Syria” and the official link https://bamrak.com/.',
            ],
            [
              'Interviews and reporting',
              'For a walkthrough or local coverage enquiries, send your outlet, reporting topic and deadline via the contact page. Obtain consent before publishing customer photos or requests.',
            ],
          ],
      [
        { href: '/bamrak/mark.svg', label: ar ? 'الشعار الرسمي (SVG)' : 'Official logo (SVG)' },
        contact,
        about,
        ...socialProfiles,
      ],
    ),
  ];
}
