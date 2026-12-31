import { renderMarketplaceMessage } from './templates';

const url = 'https://bamrak.example/home/requests/r1/bids/b1';
const offer = { event: 'bidReceived', audience: 'customer', url } as const;

describe('marketplace messages', () => {
  it.each([
    ['ar', 'بأمرك'],
    ['en', 'BAmrak'],
  ] as const)('uses the same app name for both sides of a booking in %s', (locale, brand) => {
    for (const audience of ['customer', 'provider'] as const) {
      const message = renderMarketplaceMessage({ event: 'bidAccepted', audience, locale, url });
      expect(message.html).toContain(`>${brand}</p>`);
      expect(message.whatsapp.startsWith(`*${brand}*\n`)).toBe(true);
    }
  });

  it.each([
    ['registered', 'customer', 'استكشف الخدمات'],
    ['registered', 'provider', 'أكمل ملفك المهني'],
    ['registered', 'admin', 'فتح لوحة الإدارة'],
    ['published', 'customer', 'عرض طلبي'],
    ['published', 'admin', 'مراجعة الطلب'],
    ['bidReceived', 'customer', 'استعراض العرض'],
    ['bidReceived', 'admin', 'مراجعة العرض'],
    ['bidAccepted', 'customer', 'عرض حجزي'],
    ['bidAccepted', 'provider', 'فتح الحجز الجديد'],
    ['bidAccepted', 'admin', 'متابعة الحجز'],
  ] as const)('guides %s / %s to the right action in both channels', (event, audience, action) => {
    const { subject, html, text, whatsapp, whatsappBody } = renderMarketplaceMessage({
      event,
      audience,
      url,
    });
    expect(subject).toMatch(/^\p{Script=Arabic}/u);
    expect(subject).not.toMatch(/[a-z]/i);
    expect(subject).not.toContain(url);
    expect(html).toContain('<html lang="ar" dir="rtl"');
    expect(html).not.toContain('lang="en"');
    expect(html.split(url)).toHaveLength(2);
    expect(text.split(url)).toHaveLength(2);
    expect(html).toContain(`href="${url}"`);
    expect(html).toContain(`>${action}</a>`);
    expect(html).not.toMatch(/<(?:img|script|form)\b/i);
    expect(text).toContain(`${action}\n${url}`);
    expect(whatsapp.endsWith(`${action}\n${url}`)).toBe(true);
    expect(whatsapp.split(url)).toHaveLength(2);
    expect(whatsappBody).not.toMatch(/https?:|[\r\n]/);
    expect(whatsapp).toContain(whatsappBody);
  });

  it.each([
    ['customer', 'عميل جديد'],
    ['provider', 'مهني جديد'],
    ['admin', 'حساب إداري جديد'],
  ] as const)('alerts staff to a new %s without sending them a welcome', (registeredAs, role) => {
    const message = renderMarketplaceMessage({
      event: 'registered',
      audience: 'admin',
      registeredAs,
      url: 'https://bamrak.example/admin/users',
    });
    expect(message.subject).toContain(role);
    expect(message.whatsapp).toContain('إدارة المستخدمين');
    expect(message.text).not.toContain('Welcome');
  });

  it('uses only the preferred language in both email and WhatsApp', () => {
    const message = renderMarketplaceMessage({ ...offer, locale: 'en' });
    expect(message.html).toContain('<html lang="en" dir="ltr">');
    expect(message.text.indexOf('You have a new offer')).toBe(0);
    expect(message.subject + message.text + message.html).not.toMatch(/\p{Script=Arabic}/u);
    expect(message.whatsapp).toContain('View offer');
    expect(message.whatsapp).not.toMatch(/\p{Script=Arabic}/u);
  });

  it('escapes the action URL in the HTML attribute without mangling the text link', () => {
    const message = renderMarketplaceMessage({ ...offer, url: url + '?a=1&b=2' });
    expect(message.html).toContain(`href="${url}?a=1&amp;b=2"`);
    expect(message.whatsapp).toContain(url + '?a=1&b=2');
  });

  it.each([null, 'not a URL', 'javascript:alert(1)', 'https://user@evil.example', url + '\nspoof'])(
    'keeps the message useful without an eligible app URL (%s)',
    (url) => {
      const message = renderMarketplaceMessage({ ...offer, url });
      expect(message.html).not.toContain('href=');
      expect(message.text).toContain('سجّل الدخول');
      expect(renderMarketplaceMessage({ ...offer, url, locale: 'en' }).text).toContain(
        'Sign in to BAmrak',
      );
      expect(message.whatsapp).toContain('سجّل الدخول');
      expect(message.whatsapp).not.toMatch(/https?:|javascript:|spoof/);
    },
  );

  it('refuses to render a message intended for a different recipient', () => {
    expect(() => renderMarketplaceMessage({ ...offer, audience: 'provider' })).toThrow();
    expect(() => renderMarketplaceMessage({ ...offer, registeredAs: 'provider' })).toThrow();
  });
});
