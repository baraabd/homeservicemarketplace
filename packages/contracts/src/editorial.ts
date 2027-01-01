export const ARTICLE_LIMITS = {
  slug: 96,
  title: 110,
  summary: 200,
  body: 16000,
} as const;

export const ARTICLE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const ARTICLE_PAGE_SIZE = 20;
export const GUIDES_PER_PAGE = 7;
export const ARTICLE_SEARCH_LIMIT = 80;
export const ARTICLE_CATEGORIES = [
  'maintenance',
  'decor',
  'cleaning',
  'planning',
  'professional',
] as const;
export type ArticleCategory = (typeof ARTICLE_CATEGORIES)[number];
export const ARTICLE_CATEGORY_LABELS = {
  maintenance: { ar: 'صيانة', en: 'Maintenance' },
  decor: { ar: 'ديكور', en: 'Décor' },
  cleaning: { ar: 'تنظيف', en: 'Cleaning' },
  planning: { ar: 'تخطيط وميزانية', en: 'Planning & budget' },
  professional: { ar: 'للمهنيين', en: 'For professionals' },
} as const satisfies Record<ArticleCategory, { ar: string; en: string }>;

export const ARTICLE_SPONSOR_LIMITS = { name: 60, text: 180, cta: 36, url: 512 } as const;

export type ArticleSponsor = {
  name: string;
  text: string;
  cta: string;
  url: string;
  startDate: string;
  endDate: string;
  position: 'mid' | 'end';
};

// Direct, reviewed links only. The server never fetches advertiser content or
// accepts a tracking pixel, redirect endpoint, script, iframe or HTML creative.
export function isArticleSponsorUrl(value: string) {
  if (
    value.length > ARTICLE_SPONSOR_LIMITS.url ||
    !/^https:\/\/[^/]/iu.test(value) ||
    /[\s\p{Cc}\p{Cf}\\<>"']/u.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    const host = url.hostname;
    const labels = host.split('.');
    return (
      !url.username &&
      !url.password &&
      !url.port &&
      host.length <= 253 &&
      labels.length >= 2 &&
      labels.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(part)) &&
      !/^(?:[0-9]+|local|localhost|internal|home|lan|arpa|invalid)$/u.test(
        labels[labels.length - 1],
      )
    );
  } catch {
    return false;
  }
}

export function articleReadMinutes(body: string) {
  return Math.max(1, Math.ceil(body.trim().split(/\s+/u).length / 200));
}

// Keep headings attached to the following paragraph in both the preview and reader.
export function articleSponsorAfter(
  blocks: readonly string[],
  position: ArticleSponsor['position'],
) {
  if (position === 'end') return blocks.length;
  const middle = Math.ceil(blocks.length / 2);
  let split = middle;
  while (split > 0 && blocks[split - 1].startsWith('## ')) split--;
  if (split) return split;
  const firstText = blocks.findIndex((block) => !block.startsWith('## '));
  return firstText < 0 ? blocks.length : firstText + 1;
}

export interface ArticleDraft {
  title: string;
  summary: string;
  body: string;
  category?: ArticleCategory;
  sponsor?: ArticleSponsor | null;
}

export type ArticleDecision = 'publish' | 'return' | 'withdraw';
export type ArticleStage = 'draft' | 'review' | 'published';

export interface EditorialItem {
  slug: string;
  title: string;
  version: number;
  stage: ArticleStage;
  live: boolean;
  category?: ArticleCategory;
  sponsored?: boolean;
}

export type EditorialDocument = EditorialItem & ArticleDraft;

export interface PublishedGuide {
  slug: string;
  title: string;
  summary: string;
  category?: ArticleCategory;
  publishedAt?: string;
}

export interface ArticlePage<T> {
  /** Public collection size after applying category and search filters. */
  total?: number;
  items: T[];
  more: boolean;
}

export { guideArt, guideSource, guidePictureAfter } from './guide-art';
