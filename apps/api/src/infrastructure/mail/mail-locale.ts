import type { PrismaTx } from '@homeservicemarketplace/database';

export type MailLocale = 'ar' | 'en';

export function mailLocale(value: unknown): MailLocale | undefined {
  return value === 'en' || value === 'ar' ? value : undefined;
}

/** Persist only after the account has proved its identity. An anonymous
 * challenge or recovery request may choose its own copy, never future mail. */
export async function saveMailLocale(
  tx: Pick<PrismaTx, 'userMailPreference'>,
  userId: string,
  locale: MailLocale,
): Promise<void> {
  await tx.userMailPreference.upsert({
    where: { userId },
    create: { userId, locale },
    update: { locale },
  });
}
