import type { PrismaTx } from '@homeservicemarketplace/database';

export const ANNUAL_RECEIPT_MIGRATION = '20261217070000_annual_receipt_fallback';
export const SHAMCASH_MIGRATION = '20261216190000_annual_shamcash_statement_review';

/**
 * Both the scanned-only and manual schemas have the same tables and trigger
 * names. Check the installed functions in the active schema, including the
 * decision path, before exposing a transfer destination. Recheck on each
 * request so a completed migration takes effect without restarting the API.
 */
type Database = Pick<PrismaTx, '$queryRaw'>;

async function reviewSchema(db: Database) {
  const [state] = await db.$queryRaw<{ ready: boolean; country: boolean }[]>`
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
    ) AS ready,
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc helper
      WHERE helper.oid = to_regprocedure('annual_rendered_country_receipt(text,text,integer,text)')
        AND helper.pronamespace = current_schema()::regnamespace
        AND helper.prorettype = 'boolean'::regtype
    ) AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
      WHERE t.tgrelid = to_regclass('"ShamCashPaymentSubmission"')
        AND t.tgname = 'shamcash_evidence_guard'
        AND strpos(p.prosrc, 'annual_rendered_country_receipt') > 0
    ) AS country
  `;
  return {
    shamCash: state?.ready === true,
    country: state?.ready === true && state.country === true,
  };
}

export async function shamCashSchemaReady(db: Database) {
  return (await reviewSchema(db)).shamCash;
}

export async function annualReceiptSchemaReady(db: Database) {
  return (await reviewSchema(db)).country;
}

export async function receiptAvailability(
  db: Database,
  privateStorage: boolean,
  scannerReady: boolean,
  countryCode?: string,
) {
  const schema = privateStorage ? await reviewSchema(db) : null;
  const shamCash = !countryCode || countryCode === 'SY';
  return {
    scannerReady,
    manualReviewEnabled: shamCash && schema?.shamCash === true,
    manualReviewBlocked: shamCash && !scannerReady && schema?.shamCash === false,
    manualFallbackAvailable: schema?.country === true,
  };
}
