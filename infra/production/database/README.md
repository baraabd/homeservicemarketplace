# Database identities (K03)

| File                      | Run as                    | When                                                |
| ------------------------- | ------------------------- | --------------------------------------------------- |
| `bootstrap-roles.sql`     | Provider admin/DBA        | Once per environment, before the first migration    |
| `after-first-migrate.sql` | Migrator                  | After the first deploy; idempotent after any deploy |
| `rehearse-migration.cjs`  | Operator, disposable only | Local rehearsal with throwaway containers           |

Roles and passwords are created in the provider console or secret manager, never in
these files. The runtime role gets row access only: it holds no `TRUNCATE` (row
triggers do not fire on `TRUNCATE`), no DDL, no migration-history access and no
`SET ROLE` to the migrator. See
`docs/production-readiness/ksa-launch/K03/DEPLOYMENT_DESIGN.md` §4 and
`evidence/MIGRATION_REHEARSAL.md`.

The rehearsal must never target a shared, staging or production database.

## Application roles are separate from PostgreSQL login roles

`bootstrap-roles.sql` creates the PostgreSQL privilege boundary; it does not
populate the application's `Role`, `Permission` or `RolePermission` tables.
`prisma migrate deploy` alone creates their schema, so a new production database
can pass health checks while signup returns `503 DEPENDENCY_UNAVAILABLE` with
`Registration is temporarily unavailable.` because the `customer` role is absent.

The one-shot deployment command now runs both steps, in order:

```sh
pnpm --filter @homeservicemarketplace/database deploy:production
```

The database package must already be generated and built from the same release:

```sh
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database build
```

The Docker migrator runs `node dist/deploy.js` from `/migrate`; the staging overlay
uses the same entry with its external migration environment file. For a Railway
job built from the repository, retain the existing migration `DATABASE_URL` and
post-migration grants/revocations, and replace only the raw `prisma migrate deploy`
step with the compiled command above. Run it to completion before promoting API
replicas. Do not add this command to the API startup path.

The access initializer uses the same canonical definitions as the development
seed, but has a deliberately smaller effect:

- Creates missing `customer`, `provider` and `admin` reference roles.
- Gives only newly created roles their canonical initial permission mappings.
- Preserves existing role IDs, descriptions, grants and deliberate revocations.
- Registers replay and money permission definitions without granting them.
- Creates no users, user-role assignments, provider profiles, service catalog,
  verification policies or enabled markets; it changes no password or OTP.
- Fails the deployment if a canonical role is archived or its name belongs to a
  custom role. Resolve that conflict through a reviewed access-management action;
  rerunning deployment does not silently reactivate it.

Initialization is transactional and serialized against other role writers. If it
fails after schema migration, the schema remains migrated; the job exits nonzero
and the API rollout must stop. Fix the reported conflict and rerun the job.

For an existing environment, inspect the exact database first. This command is
read-only unless `--apply` is explicitly supplied:

```sh
pnpm --filter @homeservicemarketplace/database access:init
pnpm --filter @homeservicemarketplace/database access:init --apply
```

Do not substitute the development `seed` or repeatedly run `seed --access-only`
on production deploys: that older maintenance mode restores canonical grants on
existing roles. The deployment initializer intentionally preserves those grants.

The regression runs the compiled production entry on a fresh migrated PostgreSQL
database, confirms signup roles and zero account/fixture rows, then reruns after
an administrative grant has been revoked. Compose smoke also verifies these
references before signup without an extra test-only seed.
