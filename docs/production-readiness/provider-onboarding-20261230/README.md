# Provider registration recovery

## Deployment prerequisites

A successful schema migration alone can leave a new provider without markets, services or an applicable verification policy. The one-shot migrator now accepts the following settings. Set them in the intended environment before running the normal deployment. The runtime API does not need migration credentials.

| Migrator setting | Meaning | Existing data |
| --- | --- | --- |
| `BAMRAK_ONBOARDING_MARKETS=SY` | On a new Bamrak installation, only Syria is enabled and hours use Asia/Damascus. | Preserves configured countries, disabled entries and previous removals. Only a missing or empty registry with no change history is initialized. |
| `BAMRAK_IDENTITY_POLICY=identity-v1` | Individuals must supply ID. A business must supply its authorized representative's ID and business registration. Evidence checks and review remain mandatory for approval. | Preserves existing policies, including retired, scheduled and scoped policies. |
| `BAMRAK_SERVICE_CATALOG=if-empty` | Installs the canonical catalog in the Hetzner trial stack. Other deployments opt in. | Any category, even an archived one, prevents initialization. |

The Bamrak Hetzner manifest supplies these approved values to the migrator. Other deployments retain their own settings. Never infer launch countries from a phone prefix or GPS. Do not run the development seed on customer data.

Review the migration log. `REFUSED_DIFFERENT` leaves the existing market decision intact. `PRESERVED` leaves all document requirements intact. `CHECK_MARKET_REGISTRY` and `CHECK_FIRST_STEP_POLICY` indicate missing prerequisites for a new unscoped applicant. Inspect existing settings in admin and correct the approved configuration there. A market list with disabled or malformed entries also needs operator review. Re-running deployment does not reopen a withdrawn market or retire a policy.

## Verify the release

1. Confirm the deployed API and web revision. Use a disposable provider and synthetic images on an isolated environment. Check the first screen before choosing the work area. The profile photo uses public media. The ID uses the restricted verification case and evidence endpoints. Confirm both persist after a reload and that a pending scan grants no approval.
2. If the browser receives a 503, distinguish `NO_POLICY_IN_FORCE` from `MEDIA_STORAGE_ACCESS_DENIED` using the request ID. For mounted trial volumes check the storage dependency metric, the API user (UID 100 in the Hetzner build), mount permissions and the distinct public and restricted root markers. Correct access on the intended volume only. Do not reset markers, grant world access, or make evidence public.
3. For S3 API transport verify all three bucket markers, allowed API operations and private portfolio staging. Use the existing storage doctor for namespace checks. The public file URL resolves through the API. Select `BAMRAK_S3_PRIVACY_MODE=minio` only for a matching MinIO endpoint. Production requires durable storage and a functioning scan worker.
4. Save an approved city and verify the timezone. In a Syrian trial, use Aleppo, set Monday through Thursday to 09:00–17:00, then reload and check all four intervals in Asia/Damascus. A provider with no work area should see a link to select it. A withdrawn market must prevent submission.
5. Exercise two consecutive portfolio uploads and submit for review. Review the technical monitor for new failures and make sure navigating away does not repeat failed catalog calls.

## Rollback

Revert the code revision and remove the initialization settings for future deployments. Existing audit records and applications are retained. If the operating policy needs to change, use the audited admin settings and verification policy lifecycle. Do not delete documents, policy versions or market history.
