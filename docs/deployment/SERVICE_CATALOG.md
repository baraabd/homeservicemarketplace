# Service catalog — 7 December 2026 expansion

The shared catalog contains **22 specialties, Other specialist services, and a General request**: 24 selectable canonical entries under three organizational groups. Existing custom categories remain available; the canonical count does not remove administrator-created entries. Only specialties have `isLeaf: true`.

The original six identities (`plumbing`, `electrical`, `ac-repair`, `cleaning`, `carpentry`, `painting`) keep their slugs and database IDs. Their default bilingual labels now describe the wider agreed scope, including refrigeration, sanitary installations, commercial cleaning, decor and ceilings. All 24 canonical entries resolve to a guided intake template with detailed service types and work-item-specific questions.

| Arabic                        | English                             | Stable slug           |
| ----------------------------- | ----------------------------------- | --------------------- |
| التمديدات الصحية              | Plumbing and sanitary installations | `plumbing`            |
| الكهرباء                      | Electrical                          | `electrical`          |
| البرادات والمكيفات            | Refrigeration and air conditioning  | `ac-repair`           |
| تنظيف المنازل والمحلات        | Home and commercial cleaning        | `cleaning`            |
| النجارة                       | Carpentry                           | `carpentry`           |
| الدهان والديكور والأسقف       | Painting, decor and ceilings        | `painting`            |
| الطاقة الشمسية                | Solar energy                        | `solar-energy`        |
| التنجيد وإصلاح الأثاث         | Upholstery and furniture repair     | `upholstery`          |
| البناء                        | Building and masonry                | `masonry`             |
| الإكساء والتعهدات             | Finishing and contracting           | `fit-out`             |
| الأجهزة المنزلية              | Home appliances                     | `appliance-repair`    |
| المدافئ                       | Heaters                             | `heaters`             |
| الإلكترونيات والأجهزة الطبية  | Electronics and medical equipment   | `electronics-medical` |
| الأنظمة التقنية والمنزل الذكي | Technical systems and smart home    | `smart-home`          |
| الأرضيات                      | Flooring                            | `flooring`            |
| جلي وتلميع البلاط             | Tile grinding and polishing         | `tile-polishing`      |
| المصاعد                       | Elevators                           | `elevators`           |
| الحدادة والأعمال المعدنية     | Metalwork and steel fabrication     | `metalwork`           |
| الزجاج والبلور                | Glass and crystal                   | `glass`               |
| الألمنيوم                     | Aluminium                           | `aluminium`           |
| الصحون واللاقطات              | Satellite dishes and receivers      | `satellite`           |
| البستنة وتنسيق الحدائق        | Gardening and landscaping           | `gardening`           |
| خدمات أخرى                    | Other specialist services           | `services-other`      |
| طلب عام                       | General request                     | `general`             |

## Upgrade an already initialized catalog

Apply `20261207113000_request_intake_work_items` and `20261207114000_expand_service_catalog` through the normal Prisma deployment workflow before starting the new API. The latter is an additive data migration:

- It runs only if the database already contains at least one of the original six canonical slugs. A completely empty catalog retains the explicit initialization workflow below.
- It creates missing groups and specialties without changing existing IDs, relationships, icons, sort orders, or parents.
- It broadens an original label only when the row is active, not archived, and both languages still exactly match the known original defaults. Custom wording and inactive or archived entries remain untouched.
- It does not create accounts, providers, ratings, permissions, or provider specialty approvals.
- Existing provider approvals and published request links keep their original category IDs. Newly added specialties still follow the normal provider application and administrator review workflow.
- Creates and default-label changes receive system audit events. Replaying the SQL adds no duplicate rows or audit events when nothing changed.

Do not run the general development seed against customer data to obtain this expansion. The deployment migration preserves retired/customized data; the development seed has different fixture behavior.

## Initialize an empty catalog or review the canonical plan

The [Hetzner trial migration](../production-readiness/provider-onboarding-20261230/README.md) opts in to `BAMRAK_SERVICE_CATALOG=if-empty`. The migrator checks under a table lock and skips any catalog with existing rows, including inactive or archived categories. The manual workflow below remains available for other deployments and for reviewing proposed changes.

Use the reviewed commit with its generated Prisma client and built database package. Set `DATABASE_URL` explicitly for the intended migrated database. Preview reads the current catalog and prints the target, bilingual entries and per-row actions.

```sh
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database build
pnpm --filter @homeservicemarketplace/database catalog:init
```

Archive or label collisions, inactive entries, conflicting parents and customized bilingual labels block the entire operator plan and return a nonzero exit status. Only the exact original six default label pairs qualify for the visible `update-labels` action. Existing compatible categories keep their IDs, icons and display order. A matching legacy root specialty can be moved in place by including `--adopt-flat` in the preview and subsequent apply.

After reviewing the target and plan, rerun with `--apply`. A remote target or production process also requires `ALLOW_HOSTED_CATALOG_INIT=true`. The command rechecks current rows inside the same transaction as category and audit writes. An identical rerun adds zero rows and zero audit events. This operator command is distinct from the additive migration above and is not invoked implicitly on every API startup.

## Operational checks

- Read `GET /v1/services` and confirm all active canonical specialties are selectable in the customer home screen. Groups are organizational headings. Retiring a group hides its children from new selection.
- Read `GET /v1/me/request-intakes/templates` under an authenticated customer session and confirm a template for every active canonical specialty.
- Read `GET /v1/admin/catalog/categories` as an administrator to inspect custom entries, ordering and retirement state.
- A request may contain several work items in its selected specialty, with independent operation, detailed service, quantity, places and observations. Review and provider scope must preserve these associations.
- To retire a specialty, use the audited admin category update with `isActive: false`. Existing requests and provider links keep their IDs and history.

## Verified migration boundaries

`apps/api/test/integration/launch-service-catalog.integration.spec.ts` exercises real PostgreSQL preview/apply, concurrent initialization, legacy adoption/default-label upgrade, collision/retirement refusal, rollback, marketplace consumers, and additive migration replay. The expansion test also asserts original request linkage, custom bilingual labels, inactive and archived row preservation, and exactly 24 canonical leaf identities.
