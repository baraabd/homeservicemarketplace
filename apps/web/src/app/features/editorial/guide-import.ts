import { isAxiosError } from 'axios';
import type { ArticleDraft, EditorialDocument } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { newDraft, readyToSave } from './article-form';
import { articlePath, reviewArticle, saveArticle, submitArticle } from './editorial-api';

export type Guide = ArticleDraft & { slug: string };
export type ImportMode = 'draft' | 'publish';
export type ImportResult =
  | 'saved'
  | 'existing'
  | 'published'
  | 'live'
  | 'protected'
  | 'conflict'
  | 'open';

export function prepareGuides(guides: Guide[]) {
  const drafts = guides.map((guide) => ({ ...newDraft, ...guide }));
  if (
    !drafts.length ||
    new Set(drafts.map(({ slug }) => slug)).size !== drafts.length ||
    drafts.some((draft) => draft.sponsor != null || !readyToSave(draft))
  )
    throw new Error('Invalid editorial collection');
  return drafts;
}

function matches(row: EditorialDocument, guide: EditorialDocument) {
  return (
    row.slug === guide.slug &&
    row.title === guide.title &&
    row.summary === guide.summary &&
    row.body === guide.body &&
    row.category === guide.category &&
    row.sponsor === null &&
    row.sponsored === false
  );
}

// Every stage uses the server revision. Only a pristine v1 draft or its frozen v2
// submission can be resumed. Returns, edits and withdrawals increment the version.
export async function importGuide(
  guide: EditorialDocument,
  mode: ImportMode,
  signal: AbortSignal,
): Promise<ImportResult> {
  if (guide.sponsor != null || guide.sponsored) return 'protected';
  try {
    const lookup = await api.get<EditorialDocument>(articlePath(guide.slug), {
      signal,
      validateStatus: (status) => status === 200 || status === 404,
    });
    const missing = lookup.status === 404;
    let row = missing ? await saveArticle({ ...guide, version: 0 }, signal) : lookup.data;
    if (!matches(row, guide)) return 'protected';
    if (!missing && row.live && row.stage === 'published') return 'live';
    if (row.live !== false) return 'protected';

    if (row.stage === 'draft' && row.version === 1) {
      if (mode === 'draft') return missing ? 'saved' : 'existing';
      row = await submitArticle(row, signal);
    } else if (missing) {
      return 'protected';
    }
    if (!matches(row, guide) || row.live !== false || row.stage !== 'review' || row.version !== 2)
      return 'protected';
    if (mode === 'draft') return 'existing';

    const published = await reviewArticle(row, 'publish', false, signal);
    if (
      !matches(published, guide) ||
      !published.live ||
      published.stage !== 'published' ||
      published.version !== 3
    )
      throw new Error('Could not verify publication');
    return 'published';
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 409) return 'conflict';
    throw error;
  }
}
