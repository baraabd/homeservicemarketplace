// The public selector only needs link labels and routes. Keep document bodies
// in legal-documents.copy so they load with the legal and consent screens.
export type LegalPageId = 'terms' | 'privacy' | 'operator' | 'contact' | 'subscriptions';
export type LegalLang = 'en' | 'ar';

export const LEGAL_PAGE_IDS: readonly LegalPageId[] = [
  'terms',
  'privacy',
  'operator',
  'contact',
  'subscriptions',
];

export const LEGAL_PAGE_TITLES: Readonly<Record<LegalPageId, Readonly<Record<LegalLang, string>>>> =
  {
    terms: { en: 'Terms of Service', ar: 'شروط الخدمة' },
    privacy: { en: 'Privacy Notice', ar: 'إشعار الخصوصية' },
    operator: { en: 'Operator', ar: 'المشغّل' },
    contact: { en: 'Contact', ar: 'تواصل معنا' },
    subscriptions: { en: 'Provider subscriptions', ar: 'اشتراكات المزوّدين' },
  };

export function isLegalPageId(value: string | undefined): value is LegalPageId {
  return value !== undefined && (LEGAL_PAGE_IDS as readonly string[]).includes(value);
}

/** Public route of a policy page; equals the server registry `path`. */
export function legalPath(id: LegalPageId): string {
  return `/legal/${id}`;
}
