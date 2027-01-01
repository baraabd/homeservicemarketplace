import {
  isValidEntityCode,
  normalizeEntityCode,
  type ActivityQuery,
} from '@homeservicemarketplace/contracts';
import { Prisma } from '@homeservicemarketplace/database';

export function canonicalTerm(input: string | undefined) {
  if (!input) return input;
  const code = normalizeEntityCode(input);
  return isValidEntityCode(code) ? code : input;
}

/** Never use a public reference to skip any of the directory's visibility predicates. */
export function reference(alias: 'pu' | 'u' | 'p' | 'r' | 'b' | 'd' | 'c', input?: string) {
  if (!input) return undefined;
  const value = canonicalTerm(input);
  const field = isValidEntityCode(value) ? Prisma.sql`"publicCode"` : Prisma.sql`id`;
  return Prisma.sql`${Prisma.raw(alias)}.${field}=${value}`;
}

export function searchTerms(q: ActivityQuery): ActivityQuery {
  return { ...q, q: canonicalTerm(q.q), owner: canonicalTerm(q.owner), pro: canonicalTerm(q.pro) };
}
