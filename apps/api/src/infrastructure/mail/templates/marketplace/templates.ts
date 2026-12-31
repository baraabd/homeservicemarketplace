import { mailThemes, renderEmail, type MailLocale as Locale } from '../email-layout';
import { singleLine } from '../escape';

export type MarketplaceEvent = 'registered' | 'published' | 'bidReceived' | 'bidAccepted';
export type MarketplaceAudience = 'customer' | 'provider' | 'admin';

export interface MarketplaceMessageInput {
  event: MarketplaceEvent;
  audience: MarketplaceAudience;
  /** Only for staff observing another account's registration, never a welcome. */
  registeredAs?: MarketplaceAudience;
  locale?: Locale;
  /** Absolute app URL built by the server, or null when no origin is configured. */
  url: string | null;
}

type Copy = { heading: string; body: string; action: string };
type Translations = Record<Locale, Copy>;

// Keep customer names, quotes and other case details behind the authenticated link.
const messages: Record<MarketplaceEvent, Partial<Record<MarketplaceAudience, Translations>>> = {
  registered: {
    customer: {
      ar: {
        heading: 'أهلًا بك في «بأمرك»',
        body: 'اختر الخدمة التي تحتاجها في منزلك وانشر طلبك. يمكنك بعدها مقارنة العروض واختيار المهني المناسب لك.',
        action: 'استكشف الخدمات',
      },
      en: {
        heading: 'Welcome to BAmrak',
        body: 'Choose a home service and post your request. You can then compare offers and choose the right professional for you.',
        action: 'Explore services',
      },
    },
    provider: {
      ar: {
        heading: 'أهلًا بك في وضع المهني في «بأمرك»',
        body: 'أضف خدماتك ومناطق عملك. بعد اعتماد ملفك، يمكنك تقديم عروض على الطلبات المناسبة.',
        action: 'أكمل ملفك المهني',
      },
      en: {
        heading: 'Welcome to your professional profile on BAmrak',
        body: 'Add your services and work area to your profile. Once your account is approved, you can send offers on matching requests.',
        action: 'Complete your profile',
      },
    },
    admin: {
      ar: {
        heading: 'أهلًا بك في فريق «بأمرك»',
        body: 'من لوحة الإدارة يمكنك متابعة نشاط المنصة واستخدام الأدوات المتاحة لك حسب صلاحياتك.',
        action: 'فتح لوحة الإدارة',
      },
      en: {
        heading: 'Welcome to the BAmrak team',
        body: 'Open your dashboard to follow activity on the platform and access the tools available to your role.',
        action: 'Open dashboard',
      },
    },
  },
  published: {
    customer: {
      ar: {
        heading: 'نُشر طلبك بنجاح',
        body: 'أصبح بإمكان المهنيين تقديم عروضهم على طلبك. سنخبرك عند وصول عرض جديد.',
        action: 'عرض طلبي',
      },
      en: {
        heading: 'Your request is live',
        body: 'Professionals can now send you offers. We’ll let you know when a new one arrives.',
        action: 'View my request',
      },
    },
    admin: {
      ar: {
        heading: 'نشر عميل طلب خدمة جديدًا',
        body: 'الطلب مفتوح الآن لاستقبال العروض. يمكنك مراجعة تفاصيله ومتابعة حالته من لوحة الإدارة.',
        action: 'مراجعة الطلب',
      },
      en: {
        heading: 'A customer posted a new request',
        body: 'The request is open for offers. You can review its details and track its status in the dashboard.',
        action: 'Review request',
      },
    },
  },
  bidReceived: {
    customer: {
      ar: {
        heading: 'وصلك عرض جديد',
        body: 'أرسل لك أحد المهنيين عرضًا على طلبك. اطّلع على السعر وتفاصيل الخدمة قبل اتخاذ قرارك.',
        action: 'استعراض العرض',
      },
      en: {
        heading: 'You have a new offer',
        body: 'A professional sent you an offer for your request. Check the price and service details before you decide.',
        action: 'View offer',
      },
    },
    admin: {
      ar: {
        heading: 'عرض جديد على طلب خدمة',
        body: 'قدّم أحد المهنيين عرضًا على طلب عميل. يمكنك مراجعة العرض والطلب المرتبط به من لوحة الإدارة.',
        action: 'مراجعة العرض',
      },
      en: {
        heading: 'A professional submitted an offer',
        body: 'You can review the offer alongside the customer’s request in the dashboard.',
        action: 'Review offer',
      },
    },
  },
  bidAccepted: {
    customer: {
      ar: {
        heading: 'تم إنشاء حجزك',
        body: 'قبلت عرض المهني. افتح الحجز لمراجعة التفاصيل والتواصل معه لتنسيق الخدمة.',
        action: 'عرض حجزي',
      },
      en: {
        heading: 'Your booking is ready',
        body: 'You accepted the offer. Open your booking to review the details and coordinate with the professional.',
        action: 'View my booking',
      },
    },
    provider: {
      ar: {
        heading: 'قبِل العميل عرضك',
        body: 'لديك حجز جديد. راجع تفاصيله وتواصل مع العميل لتنسيق تنفيذ الخدمة.',
        action: 'فتح الحجز الجديد',
      },
      en: {
        heading: 'The customer accepted your offer',
        body: 'You have a new booking. Review the details and contact the customer to coordinate the work.',
        action: 'Open new booking',
      },
    },
    admin: {
      ar: {
        heading: 'حجز جديد بعد قبول العرض',
        body: 'قبِل العميل عرض المهني. يمكنك متابعة تفاصيل الحجز وحالته من لوحة الإدارة.',
        action: 'متابعة الحجز',
      },
      en: {
        heading: 'A customer accepted an offer',
        body: 'A booking was created for the customer and the professional. You can track its status in the dashboard.',
        action: 'Track booking',
      },
    },
  },
};

const registrationHeadings: Record<MarketplaceAudience, Record<Locale, string>> = {
  customer: { ar: 'انضمّ عميل جديد', en: 'A new customer joined' },
  provider: { ar: 'انضمّ مهني جديد', en: 'A new professional joined' },
  admin: { ar: 'أُنشئ حساب إداري جديد', en: 'A new admin account was created' },
};

function copyFor({ event, audience, registeredAs }: MarketplaceMessageInput): Translations {
  if (registeredAs) {
    if (event !== 'registered' || audience !== 'admin')
      throw new Error('Invalid registration alert');
    const heading = registrationHeadings[registeredAs];
    return {
      ar: {
        heading: heading.ar,
        body: 'يمكنك مراجعة حالة الحساب الجديد من قسم المستخدمين في لوحة الإدارة.',
        action: 'إدارة المستخدمين',
      },
      en: {
        heading: heading.en,
        body: 'You can review the new account’s status in the Users section of your dashboard.',
        action: 'Manage users',
      },
    };
  }
  const translations = messages[event][audience];
  if (!translations) throw new Error('Unsupported marketplace notification audience');
  return translations;
}

const fallback = {
  ar: 'سجّل الدخول إلى «بأمرك» للاطّلاع على التفاصيل.',
  en: 'Sign in to BAmrak to see the details.',
};

function appLink(value: string | null): string | null {
  if (!value || singleLine(value) !== value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  return url.href;
}

export function renderMarketplaceMessage(input: MarketplaceMessageInput) {
  const { audience, locale = 'ar' } = input;
  const { heading, body, action } = copyFor(input)[locale];
  const url = appLink(input.url);
  const welcome = input.event === 'registered' && !input.registeredAs;
  const whatsappBody = `${heading}. ${body}`;
  const target = url ? `${action}\n${url}` : fallback[locale];
  return {
    ...renderEmail({
      audience,
      locale,
      heading,
      body,
      action: url ? { label: action, url } : undefined,
      footer: url ? undefined : fallback[locale],
    }),
    whatsapp: `${welcome ? '' : `*${mailThemes[audience][locale]}*\n`}${whatsappBody}\n\n${target}`,
    whatsappBody,
  };
}
