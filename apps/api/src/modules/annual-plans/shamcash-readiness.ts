import type { PrismaTx } from '@homeservicemarketplace/database';

export const SHAMCASH_MIGRATION = '20261216190000_annual_shamcash_statement_review';

/**
 * Both the scanned-only and manual schemas have the same tables and trigger
 * names. Check the installed functions in the active schema, including the
 * decision path, before exposing a transfer destination. Recheck on each
 * request so a completed migration takes effect without restarting the API.
 */
export async function shamCashSchemaReady(db: Pick<PrismaTx, '$queryRaw'>): Promise<boolean> {
  const [state] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc helper
      WHERE helper.oid = to_regprocedure('annual_rendered_shamcash_receipt(text,text,integer,text)')
        AND helper.pronamespace = current_schema()::regnamespace
        AND helper.prorettype = 'boolean'::regtype
    ) AND (
      SELECT count(*) = 2
      FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
      JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = current_schema()::regnamespace
        AND p.pronamespace = c.relnamespace
        AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal
        AND t.tgname = p.proname
        AND strpos(p.prosrc, 'annual_rendered_shamcash_receipt') > 0
        -- ROW | BEFORE | INSERT, plus DELETE and UPDATE for evidence.
        AND ((c.relname = 'ShamCashPaymentSubmission' AND t.tgname = 'shamcash_evidence_guard' AND t.tgtype = 31)
          OR (c.relname = 'MoneyManualReviewDecision' AND t.tgname = 'r30_decision_guard' AND t.tgtype = 7))
    ) AS ready
  `;
  return state?.ready === true;
}
