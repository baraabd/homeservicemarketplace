-- Preserve financial identities even before a foreign-key reference exists.
-- UPDATE protection and monotone reconciliation checkpoints remain governed
-- by the existing triggers. No historical rows, grants or policy are changed.
BEGIN;

CREATE TRIGGER "LedgerAccount_delete_guard"
  BEFORE DELETE ON "LedgerAccount"
  FOR EACH ROW EXECUTE FUNCTION "ledger_account_immutable"();

CREATE TRIGGER "g3_window_delete_guard"
  BEFORE DELETE ON "MoneyReconciliationWindow"
  FOR EACH ROW EXECUTE FUNCTION "g3_immutable_financial_evidence"();

COMMIT;
