import { isWhatsAppOtpTemplate, renderWhatsAppOtp } from './whatsapp-otp';

describe('BAmrak linked-device OTP copy', () => {
  it.each([
    ['auth.registration_otp', 'إكمال التسجيل', 'sign-up'],
    ['auth.login_otp', 'تسجيل الدخول', 'sign-in'],
    ['auth.password_reset_otp', 'استعادة كلمة المرور', 'password reset'],
    ['auth.phone_verification_otp', 'تأكيد رقم الهاتف', 'phone verification'],
  ] as const)('identifies %s and isolates one copyable code', (template, ar, en) => {
    const message = renderWhatsAppOtp('001234', { template, minutes: 7 });
    expect(message.split('\n')[0]).toBe(`*بأمرك · رمز ${ar}*`);
    expect(message).toContain(`BAmrak ${en} code · 7 min`);
    expect(message).toContain('7 دقائق من وقت الطلب');
    expect(message).toMatch(/^001234$/m);
    expect(message.match(/[0-9]{6}/g)).toEqual(['001234']);
    expect(message).not.toMatch(/https?:|@|Home Services/);
  });

  it('does not guess a purpose or lifetime for a code without context', () => {
    const message = renderWhatsAppOtp('000000');
    expect(message).toContain('*بأمرك · رمز التحقق*');
    expect(message).toMatch(/^000000$/m);
    expect(message).not.toMatch(/دقائق|min/);
  });

  it.each(['auth.email_contact_otp', 'auth.password_reset', 'toString', '__proto__'])(
    'does not allow %s as a WhatsApp code',
    (template) => expect(isWhatsAppOtpTemplate(template)).toBe(false),
  );
});
