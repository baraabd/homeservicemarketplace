-- Metadata export only. Run using an independently selected connection with
-- permission to read public._prisma_migrations. Do not grant the API role that
-- permission. No DSN, role, database name, row data or Prisma logs are exported.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL TIME ZONE 'UTC';
SELECT json_build_object(
  'schemaVersion', 1,
  'serverVersionNum', current_setting('server_version_num')::integer,
  'observedAt', to_char(transaction_timestamp(), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'migrations', COALESCE((SELECT json_agg(json_build_object(
    'id', id,
    'migrationName', migration_name,
    'checksum', checksum,
    'startedAt', to_char(started_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'finishedAt', to_char(finished_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'rolledBackAt', to_char(rolled_back_at, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'appliedStepsCount', applied_steps_count
  ) ORDER BY migration_name, started_at, id) FROM public._prisma_migrations), '[]'::json)
);
COMMIT;
