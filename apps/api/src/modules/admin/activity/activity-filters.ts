import { Prisma } from '@homeservicemarketplace/database';
import {
  isValidEntityCode,
  normalizeEntityCode,
  type ActivityQuery,
} from '@homeservicemarketplace/contracts';

export const sql = Prisma.sql;
type Predicate = Prisma.Sql | false | undefined | null | '';
export function and(...conditions: Predicate[]) {
  const clauses = conditions.filter((x): x is Prisma.Sql => !!x);
  return clauses.length ? sql`(${Prisma.join(clauses, ') AND (')})` : sql`TRUE`;
}

// UTC timestamps in the schema. Half-open bounds include the whole final local day.
export function dateRange(column: Prisma.Sql, q: ActivityQuery) {
  return and(
    q.from &&
      sql`${column} >= (${q.from}::date::timestamp AT TIME ZONE 'Asia/Damascus' AT TIME ZONE 'UTC')`,
    q.to &&
      sql`${column} < ((${q.to}::date+1)::timestamp AT TIME ZONE 'Asia/Damascus' AT TIME ZONE 'UTC')`,
  );
}

// Both the term and database fields use the same literal normalization. No
// LIKE wildcards, SQL identifiers or regular expressions come from a caller.
function normalized(column: Prisma.Sql) {
  return sql`translate(lower(${column}), 'أإآٱىة٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹ـًٌٍَُِّْٰ', 'اااايه01234567890123456789')`;
}
export function search(term: string | undefined, fields: Prisma.Sql) {
  if (!term?.trim()) return sql`TRUE`;
  const input = term.normalize('NFKC').trim();
  const code = normalizeEntityCode(input);
  const text = isValidEntityCode(code) ? code : input;
  const phone = /[0-9٠-٩۰-۹]/.test(text) && /^[+0-9٠-٩۰-۹ ()-]+$/.test(text);
  const tokens = phone ? [text.replace(/[ ()+-]/g, '')] : text.split(/\s+/);
  const field = phone ? sql`translate(${fields},' ()+-','')` : fields;
  return and(
    ...tokens.map(
      (token) =>
        sql`strpos(${normalized(field)},NULLIF(${normalized(sql`${token}::text`)},'')) > 0`,
    ),
  );
}
export function equalsText(value: string | undefined, column: Prisma.Sql) {
  return value && sql`${normalized(column)} = ${normalized(sql`${value}::text`)}`;
}
export function dateText(column: Prisma.Sql) {
  return sql`to_char(${column},'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}
export const userName = sql`trim(concat_ws(' ',u."firstName",u."lastName"))`;
export const userSearch = sql`concat_ws(' ',u.id,u."publicCode",${userName},u."phoneNumber",u.email)`;
export const providerSearch = sql`concat_ws(' ',p.id,p."publicCode",pu."publicCode",p."userId",p."displayName",pu."firstName",pu."lastName")`;
export const serviceLabel = sql`COALESCE(cat."labelAr",cat."labelEn",'')`;
export const cityLabel = sql`coalesce(nullif(r."addressSnapshot"->>'city',''),r."locationCityKey")`;
export const userCity = sql`COALESCE(NULLIF(up.city,''),p."serviceAreaCity",(SELECT a.city FROM "Address" a WHERE a."userId"=u.id AND a."deletedAt" IS NULL ORDER BY a."isDefault" DESC,a."createdAt" DESC,a.id LIMIT 1))`;

export interface ReviewScope {
  actorId: string;
  canReadCases: boolean;
  primaryAdminId: string | null;
}

export interface DirectoryQuery {
  from: Prisma.Sql;
  where: Prisma.Sql;
  project: Prisma.Sql;
  order: Prisma.Sql;
  key: Prisma.Sql;
}

export function pageSql(plan: DirectoryQuery, q: ActivityQuery) {
  const limit = q.limit ?? 20,
    page = q.page ?? 1;
  const dir = q.dir === 'asc' ? sql`ASC` : sql`DESC`;
  const { key, from, where, project, order } = plan;
  const anchor = q.cursor?.slice(3);
  const compare = q.dir === 'asc' ? sql`>` : sql`<`;
  // The key is unique, including across requests and drafts. Resolve a cursor
  // only within the authorized result set, never from untrusted sort values.
  const boundary = anchor
    ? sql`WITH boundary AS (
    SELECT ${order} AS sort_value, ${key} AS ref FROM ${from} WHERE ${where} AND ${key}=${anchor}
  )`
    : Prisma.empty;
  const seek = anchor
    ? sql`AND (
    (${order} IS NULL AND boundary.sort_value IS NOT NULL)
    OR ${order} ${compare} boundary.sort_value
    OR (${order} IS NOT DISTINCT FROM boundary.sort_value AND ${key} ${compare} boundary.ref)
  )`
    : Prisma.empty;
  return sql`${boundary}
   SELECT (SELECT count(*)::int FROM ${from} WHERE ${where}) AS total,
    COALESCE(jsonb_agg(page_row.item ORDER BY page_row.n) FILTER (WHERE page_row.n <= ${limit}), '[]'::jsonb) AS items,
    CASE WHEN count(*)>${limit} THEN 'v1.' || max(page_row.ref) FILTER(WHERE page_row.n=${limit}) END AS "nextCursor"
   FROM (
     SELECT slice.*, row_number() OVER (ORDER BY slice.value ${dir} NULLS LAST, slice.ref ${dir}) n
     FROM (
       SELECT ${project} AS item, ${key} AS ref, ${order} AS value
       FROM ${from} ${anchor ? sql`CROSS JOIN boundary` : Prisma.empty}
       WHERE ${where} ${seek}
       ORDER BY value ${dir} NULLS LAST, ref ${dir}
       LIMIT ${limit + 1} OFFSET ${anchor ? 0 : (page - 1) * limit}
     ) slice
   ) page_row`;
}
