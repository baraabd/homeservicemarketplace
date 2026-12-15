import { containsExternalContact, publicJobText } from '@homeservicemarketplace/contracts';
import { assertInAppMessage, publicMarketplaceText } from './marketplace-contact';

describe('marketplace contact policy', () => {
  it.each([
    '+963 (912) 345-678',
    'تواصل معي ٠٩١٢ ٣٤٥ ٦٧٨',
    '۰۹۱۲-۳۴۵-۶۷۸',
    '0٥۰\u200b1\u200f2\n345–67',
    '０５０１２３４５６７',
    'هاتف 1234567',
    '٠٩١٢٣٤٥٦٧٨ ل.س',
    '+963 912 345 678 SYP',
    'للتواصل واتس آب',
    'أرسلها بالوَاتْسَـاب',
    'Whats App',
    'wa.me/test',
    'wa.link/test',
    'wa . me/test',
    'whatsapp://send',
    'tel:123',
    'sms:456',
    'contact@example.test',
    'www.example.test',
    'https://example.test/contact',
  ])('does not publish or accept external contact %j', (body) => {
    expect(containsExternalContact(body)).toBe(true);
    expect(containsExternalContact(publicJobText(body) ?? '')).toBe(false);
    expect(publicMarketplaceText(body)).toBeNull();
    expect(() => assertInAppMessage(body)).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_ERROR',
        status: 400,
        details: { reason: 'EXTERNAL_CONTACT' },
      }),
    );
  });

  it.each(['', '   ', '\u200b\u200f', 'ـَــ'])('refuses invisible text %j', (body) => {
    expect(publicMarketplaceText(body)).toBeNull();
    expect(() => assertInAppMessage(body)).toThrow(expect.objectContaining({ status: 400 }));
  });

  it.each([
    'نحتاج ٢٥ مترًا من المواسير و٣ وصلات',
    'ممتاز، وصل في الموعد',
    'السعر ١٬٠٠٠٬٠٠٠ ل.س',
    'SYP 1000000',
    '300,000.00 SYP',
    '5000 – 7500 ريال',
    '2026-12-15 09:00',
    'غدًا ١٥/١٢/٢٠٢٦ الساعة ١١',
    'Available 2026-12-15 at 10:30',
    'Can you check the telephone line?',
    'ما طول واتساع الصالة؟',
    '👍',
  ])('preserves ordinary work details %j', (body) => {
    expect(containsExternalContact(body)).toBe(false);
    expect(() => assertInAppMessage(body)).not.toThrow();
    expect(publicJobText(body)).toBe(body);
    expect(publicMarketplaceText(' ' + body + ' ')).toBe(body);
  });

  it('preserves the quoted price in a description with a phone number', () => {
    expect(publicJobText('السعر ١٬٠٠٠٬٠٠٠ ل.س رقم ٠٩١٢٣٤٥٦٧٨')).toBe('السعر ١٬٠٠٠٬٠٠٠ ل.س رقم …');
  });

  it('omits absent optional profile fields', () => {
    expect(publicMarketplaceText(undefined)).toBeNull();
    expect(publicMarketplaceText(null)).toBeNull();
  });
});
