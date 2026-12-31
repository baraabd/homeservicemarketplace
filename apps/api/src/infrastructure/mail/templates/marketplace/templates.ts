import { escapeHtml, singleLine } from '../escape';

export type MarketplaceEvent = 'registered' | 'published' | 'bidReceived' | 'bidAccepted';
export type MarketplaceAudience = 'customer' | 'provider' | 'admin';
type Locale = 'ar' | 'en';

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

// Dark variants of the app accents keep white button text legible.
const themes = {
  customer: { accent: '#a43e05', ar: 'بأمرك', en: 'BAmrak' },
  provider: { accent: '#4338ca', ar: 'بأمرك', en: 'BAmrak' },
  admin: { accent: '#334155', ar: 'بأمرك للإدارة', en: 'BAmrak Admin' },
};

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
  const translations = copyFor(input);
  const primary = translations[locale];
  const secondary = locale === 'ar' ? 'en' : 'ar';
  const theme = themes[audience];
  const url = appLink(input.url);
  const subject = `${primary.heading} · ${translations[secondary].heading}`;
  const welcome = input.event === 'registered' && !input.registeredAs;
  const whatsappBody = `${primary.heading}. ${primary.body}`;

  function textBlock(lang: Locale) {
    const { heading, body, action } = translations[lang];
    return [heading, body, url ? `${action}\n${url}` : fallback[lang]].join('\n\n');
  }

  function htmlBlock(lang: Locale) {
    const { heading, body, action } = translations[lang];
    const main = lang === locale;
    const tag = main ? 'h1' : 'h2';
    const button = main
      ? `background:${theme.accent};color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px`
      : `color:${theme.accent};text-decoration:underline;padding:10px 0`;
    const link = url
      ? `<a href="${escapeHtml(url)}" style="display:inline-block;font-size:16px;line-height:24px;font-weight:bold;${button}">${escapeHtml(action)}</a>`
      : escapeHtml(fallback[lang]);
    return `<div lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" style="text-align:${lang === 'ar' ? 'right' : 'left'};font-family:Tahoma,Arial,sans-serif;color:#334155">
      ${main && !welcome ? `<p style="margin:0 0 18px;font-size:18px;font-weight:bold;color:${theme.accent}">${escapeHtml(theme[lang])}</p>` : ''}
      <${tag} style="margin:0 0 10px;color:#0f172a;font-size:${main ? 24 : 19}px;line-height:1.45;text-wrap:balance">${escapeHtml(heading)}</${tag}>
      <p style="margin:0 0 ${main ? 22 : 6}px;font-size:16px;line-height:1.8;text-wrap:pretty">${escapeHtml(body)}</p>
      ${link}
    </div>`;
  }

  // Bilingual mail follows the existing delivery contract. WhatsApp has one
  // concise message and the URL on its own line so RTL text cannot obscure it.
  const html = `<!doctype html>
<html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(primary.body)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;border-top:5px solid ${theme.accent}">
      <tr><td style="padding:26px 24px">${htmlBlock(locale)}</td></tr>
      <tr><td style="padding:20px 24px;border-top:1px solid #e2e8f0">${htmlBlock(secondary)}</td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  return {
    subject,
    html,
    text: `${textBlock(locale)}\n\n----\n\n${textBlock(secondary)}\n`,
    whatsapp: `${welcome ? '' : `*${theme[locale]}*\n`}${whatsappBody}\n\n${url ? `${primary.action}\n${url}` : fallback[locale]}`,
    whatsappBody,
  };
}
