import { useState } from 'react';
import { useLang } from '../../i18n/LanguageContext';

export function JourneyGuide() {
  const ar = useLang().lang === 'ar';
  const [pro, setPro] = useState(false);
  const steps = pro
    ? [
        ar
          ? 'أنشئ ملفك وحدّد تخصصاتك ومنطقة عملك وأرسل بياناتك للمراجعة.'
          : 'Create your profile, choose specialties and coverage, then submit it for review.',
        ar
          ? 'بعد الاعتماد، راجع تفاصيل الطلبات وأرسل عرضك مع السعر ومدة التنفيذ.'
          : 'Once approved, review requests and send your price and estimated work duration.',
        ar
          ? 'تابع حالة العرض والحجز، ونسّق التنفيذ مع العميل.'
          : 'Track offer and booking status, then coordinate the job with the customer.',
      ]
    : [
        ar
          ? 'اختر الخدمة وأضف التفاصيل والصور والموقع. أكّد حسابك عند الإرسال.'
          : 'Choose a service, describe the job, add photos and location. Verify your account when sending.',
        ar
          ? 'قارن عروض المهنيين وأعمالهم وتقييماتهم. راجع إن كان السعر بالساعة أو لكامل العمل.'
          : 'Compare offers, portfolios and reviews. Check whether each price is hourly or for the whole job.',
        ar
          ? 'أكّد العرض المناسب وتابع حالة الحجز من حسابك.'
          : 'Confirm the right offer and follow the booking in your account.',
      ];
  const faq = ar
    ? [
        [
          'هل توجد أسعار ثابتة؟',
          'يحدّد كل مهني سعره بناءً على تفاصيل طلبك. نشر الطلب لا يُلزمك بقبول أي عرض.',
        ],
        [
          'هل يمكنني طلب عرض من مهني محدّد؟',
          'نعم، افتح ملفه في الدليل واختر طلب عرض خاص عند توفر الخيار. يمكنك مراجعة عرضه قبل تأكيد الحجز.',
        ],
        [
          'هل أحتاج إلى حساب مهني منفصل؟',
          'لا. من ملفك الشخصي اختر «انضم كمهني بنفس الحساب» وأكمل طلبك للمراجعة. يمكنك متابعة طلباتك كعميل.',
        ],
      ]
    : [
        [
          'Are prices fixed?',
          'Each professional prices your specific request. Posting does not commit you to an offer.',
        ],
        [
          'Can I ask one professional for a quote?',
          'Open their directory profile and choose a private quote when available. Review their offer before confirming a booking.',
        ],
        [
          'Do I need a separate professional account?',
          'No. Select “Become a professional with this account” in your profile and submit your details for review. Your customer requests stay with you.',
        ],
      ];
  return (
    <section id="how" className="bm-wrap bm-section bm-guide">
      <div>
        <h2>{ar ? 'كيف يعمل بأمرك؟' : 'How BAmrak works'}</h2>
        <div className="bm-tabs">
          <button aria-pressed={!pro} onClick={() => setPro(false)}>
            {ar ? 'للعميل' : 'Customers'}
          </button>
          <button aria-pressed={pro} onClick={() => setPro(true)}>
            {ar ? 'للمهني' : 'Professionals'}
          </button>
        </div>
        <ol>
          {steps.map((step, i) => (
            <li key={step}>
              <b>{i + 1}</b>
              {step}
            </li>
          ))}
        </ol>
      </div>
      <div>
        <h2>{ar ? 'الأسئلة الشائعة' : 'Common questions'}</h2>
        {faq.map(([title, answer]) => (
          <details key={title}>
            <summary>{title}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
