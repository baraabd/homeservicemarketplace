import type { ArticleDecision, EditorialDocument } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';

export const editorialEndpoint = '/v1/admin/editorial/articles';

export function articlePath(slug: string) {
  return editorialEndpoint + '/' + encodeURIComponent(slug);
}

export async function saveArticle(draft: EditorialDocument, signal?: AbortSignal) {
  const { slug, title, summary, body, version, category = 'planning', sponsor = null } = draft;
  return (
    await api.put<EditorialDocument>(
      articlePath(slug),
      { title, summary, body, version, category, sponsor },
      { signal },
    )
  ).data;
}

export async function submitArticle({ slug, version }: EditorialDocument, signal?: AbortSignal) {
  return (await api.post<EditorialDocument>(articlePath(slug) + '/submit', { version }, { signal }))
    .data;
}

export async function reviewArticle(
  { slug, version, sponsor }: EditorialDocument,
  decision: ArticleDecision,
  adReviewed: boolean,
  signal?: AbortSignal,
) {
  return (
    await api.post<EditorialDocument>(
      articlePath(slug) + '/review',
      {
        decision,
        version,
        ...(decision === 'publish' && sponsor && adReviewed ? { sponsorReviewed: true } : {}),
      },
      { signal },
    )
  ).data;
}
