import type { MailLocale } from '../mail-locale';
import { escapeHtml, singleLine } from './escape';

export type { MailLocale } from '../mail-locale';

// Darker brand accents preserve contrast with white button text.
export const mailThemes = {
  customer: { accent: '#a43e05', tint: '#fff5ed', ar: 'بأمرك', en: 'BAmrak' },
  provider: { accent: '#4338ca', tint: '#eef2ff', ar: 'بأمرك للمهنيين', en: 'BAmrak Pro' },
  admin: { accent: '#33415c', tint: '#f1f5f9', ar: 'بأمرك للإدارة', en: 'BAmrak Admin' },
};

type Content = {
  locale: MailLocale;
  audience?: keyof typeof mailThemes;
  heading: string;
  body: string;
  footer?: string;
} & ({ code: string; action?: never } | { action?: { label: string; url: string }; code?: never });

/** One plain-text alternative and one equivalent, self-contained HTML alternative.
 * Keep the code in a single LTR text node so mobile users can select all digits.
 * Only static copy goes in the subject, title and first line of the message. */
export function renderEmail(content: Content) {
  const { locale, action, code, footer } = content;
  const theme = mailThemes[content.audience ?? 'customer'];
  const direction = locale === 'ar' ? 'rtl' : 'ltr';
  const align = locale === 'ar' ? 'right' : 'left';
  const subject = singleLine(content.heading);
  const body = singleLine(content.body);
  const text = [subject, body];
  let focus = '';
  if (code) {
    text.push(locale === 'ar' ? `رمزك هو ${code}` : `Your code is ${code}`);
    focus = `<p dir="ltr" style="margin:20px 0 0;padding:16px 4px;background-color:${theme.tint};border:1px solid #d9e1eb;border-radius:12px;color:#0f172a;text-align:center;font:bold 28px/36px Consolas,monospace;letter-spacing:3px;white-space:nowrap;user-select:all">${escapeHtml(code)}</p>`;
  } else if (action) {
    text.push(`${singleLine(action.label)}\n${action.url}`);
    focus = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding-top:22px">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${theme.accent}" style="border-radius:10px;mso-padding-alt:12px 20px">
        <a href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 20px;color:#ffffff;background-color:${theme.accent};border-radius:10px;text-decoration:none;font-size:16px;font-weight:bold;line-height:24px">${escapeHtml(action.label)}</a>
      </td></tr></table>
    </td></tr></table>`;
  }
  if (footer) text.push(singleLine(footer));
  const html = `<!doctype html>
<html lang="${locale}" dir="${direction}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background-color:#f1f5f9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:24px 12px">
  <!--[if mso]><table role="presentation" width="540" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:540px;background-color:#ffffff;border-radius:16px;border-top:5px solid ${theme.accent}">
    <tr><td dir="${direction}" align="${align}" style="padding:26px 22px;text-align:${align};font-family:Tahoma,Arial,sans-serif;color:#33415c">
      <p style="margin:0 0 18px;font-size:17px;font-weight:bold;line-height:1.55;color:${theme.accent}">${escapeHtml(theme[locale])}</p>
      <h1 style="margin:0 0 10px;color:#0f172a;font-size:23px;line-height:1.45;text-wrap:balance">${escapeHtml(subject)}</h1>
      <p style="margin:0;font-size:16px;line-height:1.8;overflow-wrap:anywhere">${escapeHtml(body)}</p>
      ${focus}
      ${footer ? `<p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #e2e8f0;color:#475569;font-size:14px;line-height:1.7">${escapeHtml(footer)}</p>` : ''}
    </td></tr>
  </table>
  <!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
  return { subject, html, text: `${text.join('\n\n')}\n` };
}
