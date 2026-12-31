import type { SearchPage } from './search-identity';

export function appGuides(ar: boolean): SearchPage[] {
  return [
    {
      path: '/apps/customer',
      title: ar
        ? 'وضع العميل في تطبيق بأمرك | طلب خدمات منزلية في سوريا'
        : 'BAmrak for customers | Home services in Syria',
      heading: ar ? 'وضع العميل في تطبيق بأمرك' : 'BAmrak for customers',
      description: ar
        ? 'صِف العمل في منزلك، واستقبل عروض المهنيين وقارن بينها قبل تأكيد الحجز. يمكنك البدء من متصفّح الهاتف.'
        : 'Describe the job at home and compare quotes before booking. Start in your mobile browser.',
      sections: ar
        ? [
            {
              heading: 'ماذا أكتب في الطلب؟',
              text: 'اذكر نوع العمل وعدد القطع والموعد المناسب. مثال من حلب، «لديّ مكيّف سبليت يعمل دون تبريد. أحتاج معاينة بعد الظهر. ما أجرة الكشف؟» تجنّب إظهار عنوانك أو وثائقك في الصور.',
            },
            {
              heading: 'كيف أقارن بين عرضين؟',
              text: 'تحقّق من أجور الزيارة والمواد والنقل ومدة التنفيذ. إذا شمل أحد العرضين القطع، اطلب من صاحب العرض الآخر توضيح تكلفتها قبل المقارنة.',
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
              heading: 'Compare like for like',
              text: 'Ask about travel, parts, labour and timing. If only one quote includes parts, confirm the missing costs before deciding.',
            },
            {
              heading: 'Confirm your booking',
              text: 'Browse first and verify your account when submitting. Review terms and timing before accepting. Follow the booking from your account. Offers depend on local availability.',
            },
          ],
      links: [
        { href: '/cities', label: ar ? 'اختر مدينتك' : 'Find your city' },
        { href: '/guides', label: ar ? 'دليل اختيار العرض' : 'Compare offers' },
        { href: '/apps/professional', label: ar ? 'تعمل في الصيانة؟' : 'Are you a professional?' },
      ],
    },
    {
      path: '/apps/professional',
      title: ar
        ? 'وضع المهني في تطبيق بأمرك | خدمات وصيانة في سوريا'
        : 'BAmrak for professionals | Home repair work in Syria',
      heading: ar ? 'وضع المهني في تطبيق بأمرك' : 'BAmrak for professionals',
      description: ar
        ? 'أضف ملفًا مهنيًا إلى حسابك في بأمرك. حدّد تخصصك ومنطقة عملك وساعاتك ثم أرسل ملفّك للمراجعة. يمكنك التبديل بين الوضعين من ملفك الشخصي.'
        : 'Add a professional profile to your BAmrak account. Choose your specialty, area and hours, then submit for review. Switch roles from your profile.',
      sections: ar
        ? [
            {
              heading: 'كيف أجهّز ملفي؟',
              text: 'اختر الخدمات التي تنفّذها فعليًا. اضبط نقطة العمل والساعات المتاحة، وأرفق صور أعمالك بإذن أصحابها. استخدم قسم التحقق وحده لرفع وثائق الهوية.',
            },
            {
              heading: 'متى أستطيع تقديم عرض؟',
              text: 'بعد مراجعة الملف واعتماده، تظهر الفرص وفق تخصصك ونطاق العمل وشروط باقتك. حدّد أجرة العمل والقطع والمدة في كل عرض. التسجيل لا يضمن وصول طلبات.',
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
              text: 'After approval, opportunities depend on your skills, service area and plan. Quote labour, parts and time separately. Registration does not guarantee jobs.',
            },
            {
              heading: 'Manage privacy',
              text: 'Preview what customers can see. Opting into a public page for search engines is a separate choice from submitting your application.',
            },
          ],
      links: [
        { href: '/tools', label: ar ? 'أدوات المهني' : 'Professional tools' },
        { href: '/faq', label: ar ? 'الأسئلة الشائعة' : 'FAQ' },
        { href: '/apps/customer', label: ar ? 'تحتاج إلى خدمة؟' : 'Need a service?' },
      ],
    },
  ];
}
