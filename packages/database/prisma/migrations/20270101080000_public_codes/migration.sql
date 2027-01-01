-- A snapshot of packages/contracts/src/entity-code.ts. Contract tests check
-- every prefix, the secure alphabet and the retry budget against this migration.
BEGIN;
SET LOCAL lock_timeout = '15s';

-- One small, append-only unique index serializes concurrent claims, including
-- nested Prisma creates, SQL inserts, COPY and INSERT ... ON CONFLICT. Claims
-- contain no owner or event data. A skipped insert may burn an unused label.
CREATE TABLE IF NOT EXISTS "PublicCodeClaim" (
    code VARCHAR(9) NOT NULL PRIMARY KEY
);

CREATE OR REPLACE FUNCTION prevent_public_code_reuse() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Public codes cannot be recycled' USING ERRCODE = 'restrict_violation';
END
$$;
CREATE OR REPLACE TRIGGER public_code_no_reuse
  BEFORE UPDATE OR DELETE ON "PublicCodeClaim"
  FOR EACH ROW EXECUTE FUNCTION prevent_public_code_reuse();

-- gen_random_uuid() is built into PostgreSQL 16. Use only its first
-- six random bytes, never the version/variant bits. Reject bytes 248..255.
CREATE OR REPLACE FUNCTION public_code_candidate(stem text) RETURNS text
LANGUAGE plpgsql VOLATILE STRICT AS $$
DECLARE
  alphabet CONSTANT text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  entropy bytea;
  sample integer;
  suffix text := '';
BEGIN
  WHILE length(suffix) < 6 LOOP
    entropy := uuid_send(gen_random_uuid());
    FOR i IN 0..5 LOOP
      sample := get_byte(entropy, i);
      IF sample < 248 THEN
        suffix := suffix || substr(alphabet, 1 + (sample % 31), 1);
        EXIT WHEN length(suffix) = 6;
      END IF;
    END LOOP;
  END LOOP;
  RETURN stem || suffix;
END
$$;

-- DateTime is stored as a UTC timestamp without time zone throughout the
-- Prisma schema. Do not cast it to timestamptz via a session-dependent offset.
CREATE OR REPLACE FUNCTION reserve_public_code(prefix text, created timestamp)
RETURNS text LANGUAGE plpgsql VOLATILE STRICT AS $$
DECLARE
  stem CONSTANT text := prefix || to_char(created, 'YY');
  candidate text;
  failed_key text;
BEGIN
  FOR attempt IN 1..8 LOOP
    candidate := public_code_candidate(stem);
    BEGIN
      INSERT INTO "PublicCodeClaim" (code) VALUES (candidate);
      RETURN candidate;
    EXCEPTION WHEN unique_violation THEN
      -- PL/pgSQL EXCEPTION establishes a savepoint. Only this failed claim
      -- rolls back, never the caller's transaction or its earlier writes.
      GET STACKED DIAGNOSTICS failed_key = CONSTRAINT_NAME;
      IF failed_key <> 'PublicCodeClaim_pkey' THEN RAISE; END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'PUBLIC_CODE_EXHAUSTED' USING ERRCODE = 'BM001';
END
$$;

CREATE OR REPLACE FUNCTION assign_public_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Choose a new code even if a caller supplied one. Never trust a client
    -- to issue a public identifier or send the year separately.
    IF TG_TABLE_NAME = 'registration_leads' THEN
      NEW.public_code := reserve_public_code(TG_ARGV[0], NEW.started_at);
    ELSIF TG_TABLE_NAME = 'TechnicalIncident' THEN
      NEW."publicCode" := reserve_public_code(TG_ARGV[0], NEW."firstSeenAt");
    ELSE
      NEW."publicCode" := reserve_public_code(TG_ARGV[0], NEW."createdAt");
    END IF;
  ELSIF TG_TABLE_NAME = 'registration_leads' THEN
    IF NEW.public_code IS DISTINCT FROM OLD.public_code THEN
      RAISE EXCEPTION 'Immutable public code' USING ERRCODE = 'restrict_violation';
    END IF;
  ELSIF NEW."publicCode" IS DISTINCT FROM OLD."publicCode" THEN
    RAISE EXCEPTION 'Immutable public code' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

-- Two legacy satellite tables did not store their creation time. Use the
-- associated provider/exception as their original time anchor, never the day
-- the migration happens to run. Future rows record their own issuance time.
ALTER TABLE "ProgramCode" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3);
UPDATE "ProgramCode" c SET "createdAt" = p."createdAt"
  FROM "ProviderProfile" p
  WHERE c."providerProfileId" = p.id AND c."createdAt" IS NULL;
ALTER TABLE "ProgramCode" ALTER COLUMN "createdAt" SET NOT NULL,
  ALTER COLUMN "createdAt" SET DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "MoneyReconciliationCase" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3);
UPDATE "MoneyReconciliationCase" c SET "createdAt" = e."detectedAt"
  FROM "MoneyReconciliationException" e
  WHERE c."exceptionId" = e.id AND c."createdAt" IS NULL;
ALTER TABLE "MoneyReconciliationCase" ALTER COLUMN "createdAt" SET NOT NULL,
  ALTER COLUMN "createdAt" SET DEFAULT CURRENT_TIMESTAMP;

DO $$
DECLARE
  target record;
  field_name text;
  date_field text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('User', 'U'),
    ('ServiceRequest', 'R'),
    ('ProviderProfile', 'P'),
    ('RequestIntakeDraft', 'D'),
    ('Bid', 'B'),
    ('Booking', 'K'),
    ('Conversation', 'C'),
    ('Dispute', 'N'),
    ('SupportTicket', 'S'),
    ('TechnicalIncident', 'E'),
    ('MoneyPaymentIntent', 'T'),
    ('ShamCashPaymentSubmission', 'A'),
    ('MoneyPaymentAttempt', 'M'),
    ('MoneyPaymentConfirmation', 'Z'),
    ('MoneyManualSettlement', 'W'),
    ('MoneyRefund', 'F'),
    ('MoneyRefundRequest', 'Q'),
    ('ProviderSubscription', 'H'),
    ('LedgerTransaction', 'X'),
    ('ProviderOnboardingSubmission', 'V'),
    ('MoneyReconciliationCase', 'J'),
    ('registration_leads', 'G'),
    ('ProgramCode', 'Y')
  ) AS entities(table_name, prefix)
  LOOP
    field_name := CASE WHEN target.table_name = 'registration_leads'
                       THEN 'public_code' ELSE 'publicCode' END;
    date_field := CASE target.table_name
                    WHEN 'registration_leads' THEN 'started_at'
                    WHEN 'TechnicalIncident' THEN 'firstSeenAt'
                    ELSE 'createdAt' END;
    -- The entire migration is atomic. Replaying a completed migration must
    -- preserve even the exact labels originally issued to historical rows.
    IF EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = current_schema() AND c.table_name = target.table_name
        AND c.column_name = field_name AND c.is_nullable = 'NO'
    ) THEN CONTINUE; END IF;

    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS %I TEXT', target.table_name, field_name);
    -- A column transform can initialize metadata on immutable ledger/receipt
    -- records without disabling their guards or updating historical values.
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE VARCHAR(9)
       USING coalesce(%I, reserve_public_code(%L, %I))',
       target.table_name, field_name, field_name, target.prefix, date_field
    );
    EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET NOT NULL,
      ADD CONSTRAINT %I CHECK (%I ~ %L)', target.table_name, field_name,
      target.table_name || '_' || field_name || '_format', field_name,
      '^' || target.prefix || '[0-9]{2}[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$');
    EXECUTE format('CREATE UNIQUE INDEX %I ON %I USING BTREE (%I)',
      target.table_name || '_' || field_name || '_key', target.table_name, field_name);
    EXECUTE format('CREATE TRIGGER public_code_issue
      BEFORE INSERT OR UPDATE OF %I ON %I
      FOR EACH ROW EXECUTE FUNCTION assign_public_code(%L)',
      field_name, target.table_name, target.prefix);
  END LOOP;
END
$$;
COMMIT;
