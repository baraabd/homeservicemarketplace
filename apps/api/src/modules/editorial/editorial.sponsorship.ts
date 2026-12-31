import {
  ARTICLE_SPONSOR_LIMITS,
  isArticleSponsorUrl,
  type ArticleSponsor,
} from '@homeservicemarketplace/contracts';
import { z } from 'zod';

const copy = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !/[<>\p{Cc}\p{Cf}\p{Cs}]/u.test(value));

export const sponsorSchema = z
  .strictObject({
    name: copy(2, ARTICLE_SPONSOR_LIMITS.name),
    text: copy(8, ARTICLE_SPONSOR_LIMITS.text),
    cta: copy(2, ARTICLE_SPONSOR_LIMITS.cta),
    url: z.string().trim().max(ARTICLE_SPONSOR_LIMITS.url).refine(isArticleSponsorUrl),
    position: z.enum(['mid', 'end']),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
  })
  .refine((value) => value.startDate <= value.endDate);

// Pin every creative to the exact approved revision. Fail closed if a newer
// or earlier API writes a live snapshot without a matching creative.
const snapshot = z.strictObject({
  revision: z.int().positive(),
  placement: sponsorSchema,
});

const calendarDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Damascus',
  dateStyle: 'short',
});

export function activeSponsor(
  raw: unknown,
  revision: number | null,
  now: Date,
): ArticleSponsor | null {
  if (!raw) return null;
  const parsed = snapshot.safeParse(raw);
  if (!parsed.success || parsed.data.revision !== revision) return null;
  const today = calendarDay.format(now);
  const ad = parsed.data.placement;
  return ad.startDate <= today && today <= ad.endDate ? ad : null;
}
