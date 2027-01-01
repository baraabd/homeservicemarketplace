-- Only ever run this fixture against the migration harness's disposable
-- upgraded database. Roll back both the synthetic rows and the forced RNG.
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'hsm_mig_remediate' THEN
    RAISE EXCEPTION 'This fixture requires the isolated migration database';
  END IF;
END
$$;

CREATE TEMP SEQUENCE collisions;
CREATE OR REPLACE FUNCTION public_code_candidate(stem text) RETURNS text
LANGUAGE plpgsql VOLATILE STRICT AS $$
BEGIN
  RETURN stem || CASE WHEN nextval('collisions') = 2 THEN 'ABCDEF' ELSE 'ABC234' END;
END
$$;

DO $$
DECLARE
  issued text;
BEGIN
  -- A real 23505 on the first attempt must not lose the previous insert
  -- in the same outer transaction. The second candidate succeeds.
  INSERT INTO "PublicCodeClaim" (code) VALUES ('U88ABC234');
  INSERT INTO "User" (id, email, "createdAt", "updatedAt", "firstName", "lastName")
    VALUES ('code-test', 'code@example.test', '1988-12-31 23:59:59', now(), 'Code', 'Test')
    RETURNING "publicCode" INTO issued;
  IF issued <> 'U88ABCDEF' OR currval('collisions') <> 2
     OR NOT EXISTS (SELECT 1 FROM "PublicCodeClaim" WHERE code = 'U88ABC234') THEN
    RAISE EXCEPTION '23505 was not isolated to the claim savepoint';
  END IF;

  BEGIN
    PERFORM reserve_public_code('U', '1988-01-01');
    RAISE EXCEPTION 'Eight real collisions should have exhausted the allocator';
  EXCEPTION WHEN SQLSTATE 'BM001' THEN
    IF currval('collisions') <> 10 THEN
      RAISE EXCEPTION 'Expected exactly eight additional attempts';
    END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE "publicCode" = issued AND id = 'code-test') THEN
    RAISE EXCEPTION 'Loss of outer transaction';
  END IF;
END
$$;

ROLLBACK;
