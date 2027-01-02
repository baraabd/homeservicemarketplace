import { BriefcaseBusiness, Wrench } from 'lucide-react';
import { useState } from 'react';

const audiences = [
  { id: 'customer', Icon: Wrench, ar: 'للعميل', en: 'Customers' },
  { id: 'professional', Icon: BriefcaseBusiness, ar: 'للمهني', en: 'Professionals' },
] as const;

type Audience = (typeof audiences)[number]['id'];

const guidance = {
  ar: {
    customer: [
      {
        heading: 'قبل الحجز',
        text: 'صِف المشكلة بدقة. عند مقارنة العروض، اسأل عمّا يشمله السعر، بما فيه الكشف والمواد وأجرة العمل.',
      },
      {
        heading: 'قبل أي تكلفة إضافية',
        text: 'إذا ظهر عطل آخر، اطلب توضيح التكلفة الجديدة واتّفق عليها مع المهني قبل أن يبدأ العمل الإضافي.',
      },
    ],
    professional: [
      {
        heading: 'عند تقديم العرض',
        text: 'وضّح ما يشمله السعر وما يحتاج إلى معاينة. حدّد أجرة الكشف وتكلفة المواد ووقت الزيارة كلما أمكن.',
      },
      {
        heading: 'إذا تغيّر العمل',
        text: 'اشرح السبب للعميل، وخذ موافقته على التكاليف الجديدة قبل المتابعة. إذا تأخرت عن الموعد فأبلغه مبكرًا.',
      },
    ],
    privacy: {
      heading: 'احترام الخصوصية',
      text: 'دوّن تفاصيل الاتفاق في محادثة الطلب. لا تشارك رمز الدخول مع أي شخص، واستأذن قبل تصوير المنزل أو نشر الصور.',
    },
  },
  en: {
    customer: [
      {
        heading: 'Before booking',
        text: 'Describe the problem clearly. When comparing quotes, ask whether the price covers the inspection, materials and labor.',
      },
      {
        heading: 'Before agreeing to extra costs',
        text: 'If another issue comes up, ask the professional to explain the new costs. Agree on the price before any extra work starts.',
      },
    ],
    professional: [
      {
        heading: 'When preparing a quote',
        text: 'Explain what the price covers and what needs an inspection. Include the inspection fee, material costs and visit time whenever possible.',
      },
      {
        heading: 'If the job changes',
        text: 'Explain why and get the customer’s approval for any new costs before continuing. If you’re running late, let them know as soon as possible.',
      },
    ],
    privacy: {
      heading: 'Respect privacy',
      text: 'Record your agreement in the request chat. Keep your sign-in code private. Ask permission before photographing a home or sharing photos.',
    },
  },
};

type GuideProps = { ar: boolean; onSupport: () => void };

export function ResponsibleUseGuide({ ar, onSupport }: GuideProps) {
  const [audience, setAudience] = useState<Audience>('customer');
  const lang = ar ? 'ar' : 'en';
  const tips = guidance[lang];

  return (
    <div className="space-y-4">
      <div
        role="group"
        aria-label={ar ? 'اختر صفتك' : 'Choose your role'}
        className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-slate-700"
      >
        {audiences.map(({ id, Icon, ...label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={audience === id}
            onClick={() => setAudience(id)}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-blue-600 aria-pressed:bg-white aria-pressed:text-blue-800 aria-pressed:shadow-sm"
          >
            <Icon aria-hidden size={18} />
            {label[lang]}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="space-y-4">
        {[...tips[audience], tips.privacy].map(({ heading, text }) => (
          <section key={heading}>
            <h3 className="mb-1 text-lg font-bold">{heading}</h3>
            <p className="text-base leading-relaxed">{text}</p>
          </section>
        ))}
      </div>
      <button
        type="button"
        onClick={onSupport}
        className="min-h-11 rounded-xl bg-blue-700 px-5 py-2 font-bold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        {ar ? 'الدعم والمساعدة' : 'Help and support'}
      </button>
    </div>
  );
}
