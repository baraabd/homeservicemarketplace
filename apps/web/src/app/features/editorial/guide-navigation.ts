import type { ArticleCategory } from '@homeservicemarketplace/contracts';
import { ARTICLE_CATEGORIES } from '../../../../../../packages/contracts/src/editorial';

// Keep the public URLs unambiguous and within the editorial API's five-digit page limit.
export function guidePage(search: string) {
  const values = new URLSearchParams(search).getAll('page');
  return values.length === 1 && /^[1-9]\d{0,4}$/u.test(values[0]) ? Number(values[0]) : 1;
}

export function guideCategory(search: string) {
  const values = new URLSearchParams(search).getAll('category');
  return values.length === 1 ? ARTICLE_CATEGORIES.find((key) => key === values[0]) : undefined;
}

export function guideHref(page: number, category?: ArticleCategory) {
  const query = new URLSearchParams();
  if (category) query.set('category', category);
  if (page > 1) query.set('page', String(page));
  return query.size ? '/guides?' + query.toString() : '/guides';
}
