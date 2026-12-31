import {
  ARTICLE_SLUG,
  isArticleSponsorUrl,
  type ArticleSponsor,
  type EditorialDocument,
} from '@homeservicemarketplace/contracts';

export const newDraft: EditorialDocument = {
  slug: '',
  version: 0,
  stage: 'draft',
  live: false,
  title: '',
  summary: '',
  body: '',
  category: 'planning',
  sponsor: null,
};

export type DraftPatch = Partial<
  Pick<EditorialDocument, 'slug' | 'title' | 'summary' | 'body' | 'category' | 'sponsor'>
>;

export function hasEdits(draft: EditorialDocument, saved: EditorialDocument) {
  const fields = ['slug', 'title', 'summary', 'body', 'category'] as const;
  if (fields.some((key) => draft[key] !== saved[key])) return true;
  const { sponsor } = draft;
  if (!sponsor || !saved.sponsor) return Boolean(sponsor) !== Boolean(saved.sponsor);
  return (Object.keys(sponsor) as (keyof ArticleSponsor)[]).some(
    (key) => sponsor[key] !== saved.sponsor?.[key],
  );
}

export function sponsorUrlValid(sponsor: ArticleSponsor) {
  return isArticleSponsorUrl(sponsor.url.trim());
}

export function dateOrderInvalid({ startDate, endDate }: ArticleSponsor) {
  return Boolean(startDate && endDate && startDate > endDate);
}

export function unsafeAdCopy({ name, text, cta }: ArticleSponsor) {
  return [name, text, cta].some((value) => /[<>\p{Cc}\p{Cf}\p{Cs}]/u.test(value.trim()));
}

export function readyToSave({ slug, title, summary, body, sponsor }: EditorialDocument) {
  if (!ARTICLE_SLUG.test(slug) || !title.trim() || !summary.trim() || !body.trim()) return false;
  return (
    !sponsor ||
    (!unsafeAdCopy(sponsor) &&
      sponsor.name.trim().length >= 2 &&
      sponsor.cta.trim().length >= 2 &&
      sponsor.text.trim().length >= 8 &&
      sponsorUrlValid(sponsor) &&
      Boolean(sponsor.startDate && sponsor.endDate) &&
      !dateOrderInvalid(sponsor))
  );
}
