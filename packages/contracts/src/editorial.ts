export const ARTICLE_LIMITS = {
  slug: 96,
  title: 110,
  summary: 200,
  body: 16000,
} as const;

export const ARTICLE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const ARTICLE_PAGE_SIZE = 20;

export interface ArticleDraft {
  title: string;
  summary: string;
  body: string;
}

export type ArticleDecision = 'publish' | 'return' | 'withdraw';
export type ArticleStage = 'draft' | 'review' | 'published';

export interface EditorialItem {
  slug: string;
  title: string;
  version: number;
  stage: ArticleStage;
  live: boolean;
}

export type EditorialDocument = EditorialItem & ArticleDraft;

export interface PublishedGuide {
  slug: string;
  title: string;
  summary: string;
}

export interface ArticlePage<T> {
  items: T[];
  more: boolean;
}
