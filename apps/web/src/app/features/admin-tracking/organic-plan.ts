import type { OrganicPostInput } from '@homeservicemarketplace/contracts';

// Reusable examples for the Syrian audience. These are drafts, not testimonials.
export const organicPlan = [
  [
    'طلب كهربائي بدمشق',
    'الضو مقطوع بغرفة وحدة؟ اكتب شو صار وإيمتى بلّش بطلبك على بأمرك.',
    '/cities/damascus/electrical',
    'طلبات كهرباء منشورة',
  ],
  [
    'بطاقة مهني من حلب',
    'مهني بحلب؟ عرّفنا بشغلك واختار المناطق اللي فيك توصلها.',
    '/apps/professional',
    'بدء تسجيل المهنيين',
  ],
  [
    'معاينة مدفأة بدمشق',
    'بدك حدا يعاين المدفأة؟ اذكر نوعها واسأل قديش أجرة الزيارة.',
    '/services/heaters',
    'طلبات معاينة منشورة',
  ],
  [
    'صافي عرض الدهّان بحلب',
    'قبل ما تبعت عرضك، احسب شو بيضلّك بعد حق الدهان والمواصلات.',
    '/tools',
    'عروض أسعار مرسلة',
  ],
  [
    'تنظيف بيت قبل السكن بحلب',
    'البيت فاضي ولا مفروش؟ اكتب عدد الغرف وإذا بدك الشبابيك كمان.',
    '/cities/aleppo',
    'طلبات تنظيف منشورة',
  ],
  [
    'صور أعمال نجّار بدمشق',
    'نجّار بالشام؟ فرجينا شغلك بعد إذن صاحبه ومن دون ما يبيّن عنوانه.',
    '/apps/professional',
    'ملفات أُرسلت للمراجعة',
  ],
  [
    'تمييز عرضي دهان لنفس البيت',
    'واحد حاسب المواد والتاني بس أجرة إيد؟ قارن العرضين بند بند.',
    '/guides',
    'عروض مقبولة',
  ],
  [
    'تحديد مواعيد العمل بحلب',
    'عندك وقت بعد الضهر بس؟ حدّد ساعات شغلك بملفّك قبل ما تقدّم عرض.',
    '/faq',
    'إكمال بيانات الدوام',
  ],
  [
    'تسرّب مي تحت المجلى بدمشق',
    'المي بتنقّط طول الوقت ولا بس وقت الغسيل؟ اذكر هالتفصيل بطلبك.',
    '/services/plumbing',
    'طلبات صحية منشورة',
  ],
  [
    'عرض تنجيد كنبايات بحلب',
    'بتنجّد كنبايات؟ وضّح بعرضك إذا السعر بيشمل الإسفنج والنقل.',
    '/services/upholstery',
    'عروض تنجيد مرسلة',
  ],
  [
    'صيانة مكيّف بحلب قبل الصيف',
    'المكيّف ما عم يبرّد؟ اذكر الموديل ومكان الوحدة الخارجية بطلبك.',
    '/cities/aleppo/ac-repair',
    'طلبات تكييف منشورة',
  ],
  [
    'أول عرض لمهني جديد بدمشق',
    'عم تجهّز أول عرض؟ اكتب شو رح تعمل وشو شامل السعر وإيمتى فيك تجي.',
    '/apps/professional',
    'مهنيون أرسلوا أول عرض',
  ],
  [
    'تأكيد الحجز بين العميل والمهني',
    'اتفقتوا عالسعر؟ راجعوا الموعد والمواد وأجرة الكشف قبل تأكيد الحجز.',
    '/apps/customer',
    'حجوزات مؤكدة',
  ],
] as const satisfies readonly (readonly [
  string,
  string,
  OrganicPostInput['destination'],
  string,
])[];

export function campaignKey(week: number) {
  return 'bamrak_w' + String(week).padStart(2, '0');
}

export function postAddress({ week, channel, destination }: OrganicPostInput) {
  const url = new URL(destination, 'https://bamrak.com');
  url.search = new URLSearchParams({
    utm_source: channel,
    utm_medium: 'organic_social',
    utm_campaign: campaignKey(week),
  }).toString();
  return url.href;
}
