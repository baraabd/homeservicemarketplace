# Owner approval for the Syrian Terms of Service

On 2 January 2027 (Europe/Stockholm), the project owner approved the Arabic and English Terms of Service for Syria and the Syrian pound in the project conversation. The decision reference is `HSM-LEGAL-OWNER-2027-01-02-01`.

The approved text in `apps/web/src/app/features/legal/copy/legal-documents.copy.ts` identifies Syria as the service market in the summary. The first section states that customers and providers agree on bid and booking prices in Syrian pounds (SYP). The platform's role in booking payments remains unchanged.

## Release history

| Public document                    | Previous approved version | Current approved version |
| ---------------------------------- | ------------------------- | ------------------------ |
| Terms of Service at `/legal/terms` | `ksa-terms-2027-01-01.v1` | `sy-terms-2027-01-02.v1` |

The [1 January 2027 decision](HSM-LEGAL-OWNER-2027-01-01-01.md) remains the approval record for the previous terms and the current Privacy Notice (`ksa-privacy-2027-01-01.v1`). The earlier terms remain available in the source history at `b092c015e71c7119964a79dd7c831431827710df`. Existing acceptances retain their original versions and timestamps. New registrations must submit the current versions of both documents. A stale submission requires the client to display the current terms and request fresh consent.

## Content verification

These SHA-256 fingerprints cover `JSON.stringify(LEGAL_PAGES.terms[locale])` including the title, summary, headings and paragraphs.

| Document         | Language | SHA-256                                                            |
| ---------------- | -------- | ------------------------------------------------------------------ |
| Terms of Service | Arabic   | `c3deab736245813b128a5e724f11db7d231dd09739bda7ec0ea9d40321a8cf78` |
| Terms of Service | English  | `78d66f85bc02251c957086cf8d2d522739a9e676d306a9de68a5f5e6c396e269` |

This decision covers only the market and currency wording of the Terms of Service. Provider onboarding consent and the Privacy Notice retain their existing approvals.
