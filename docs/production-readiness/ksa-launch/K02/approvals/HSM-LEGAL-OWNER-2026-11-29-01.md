# HSM-LEGAL-OWNER-2026-11-29-01 — owner approval of the current Terms and Privacy

## Decision and source

- Decision date: 2026-11-29 (Europe/Stockholm).
- Decision maker: the project owner, explicitly identifying himself as the owner in the project conversation.
- Decision source: the owner's direct instruction in the deployment conversation, following identification of the two runtime draft-1 documents and the production acceptance blocker.
- Reference: `HSM-LEGAL-OWNER-2026-11-29-01`.
- Source reviewed: `baraabd/homeservicemarketplace@43604d6968ea28da424e8dbc986de7a7810ecd8e`.
- Text source: `apps/web/src/app/features/legal/copy/legal-documents.copy.ts`, `LEGAL_PAGES.terms` and `LEGAL_PAGES.privacy`, Arabic and English.

The owner gave the following instruction:

> انا اعطيك الموافقة لاعتماد النصوص المحددة لذلك اوافق على اصلاح الشرط الثاني. اريدك ان تكمل ذلك يبقى لدي وضع مفتاح جرين واتساب على ريلوي.
>
> الان المطلوب اعتماد الموافقة على النصوص ملف المشروع packages/contracts/src/iam/legal/legal-documents.ts يشترط اعتماد المالك للنصوص، ومرجع اعتماد حقيقي، انا المالك واعطيك الموافقة باجراء التفييرات المناسبة لاعتمادها.
>
> قم بذلك!

This record transcribes that explicit owner decision. It is not a claim of an independent legal review, a provider credential check, or a completed production acceptance test.

## Approved release

| Document         | Previously presented version     | New approved version        | Public path      |
| ---------------- | -------------------------------- | --------------------------- | ---------------- |
| Terms of Service | `ksa-terms-2026-11-03.draft-1`   | `ksa-terms-2026-11-29.v1`   | `/legal/terms`   |
| Privacy Notice   | `ksa-privacy-2026-11-03.draft-1` | `ksa-privacy-2026-11-29.v1` | `/legal/privacy` |

Both records use `status: APPROVED` and this decision reference. Approval takes effect in the application when this reviewed release is deployed; no prior acceptance is backdated, rewritten, or inferred. The original draft identifiers are not promoted in place.

## Exact approved content

The document bodies are unchanged from the identified source. These SHA-256 values are computed from `JSON.stringify(LEGAL_PAGES[document][locale])`, which includes the title, summary, headings and paragraphs. The existing draft fingerprints remain in the copy tests; new release entries bind the same content to the new identifiers.

| Document | Locale  | SHA-256                                                            |
| -------- | ------- | ------------------------------------------------------------------ |
| Terms    | Arabic  | `634b5a9c4ca0fe3ae0ed275e36f45c7c46f845cf6da42bfa52efee84c4a41760` |
| Terms    | English | `cfbd6be659625f9a19e91f0fcf0196ab2943acd74b4620049205e55d51baaf04` |
| Privacy  | Arabic  | `91b6710ed21ffbb4f199bfdf910d3efac3575b8527ed0698021943f441d09a08` |
| Privacy  | English | `c09ba2a45f642546720dd0c607f46168dfd2d56d4fabfd0037ed00acee5f788b` |

## Scope and unresolved information

The decision approves the identified texts as presented. It does not fill the facts still expressly labelled pending in those texts, supply entity or tax identifiers, set retention periods, identify processors or hosting countries, or replace the existing account-verification descriptions. The engineering change must not invent those facts or silently rewrite the approved text. Any later substantive update requires a new version and corresponding owner decision.

Only Terms and Privacy are covered. Operator, Contact and Subscriptions remain draft informational pages. The separate provider onboarding consent is unchanged. The November 8 review draft-2 documents are not the texts approved by this release. Outstanding business and operational inputs in `../OWNER_DECISIONS.md` remain outstanding except for this approval of the two specified runtime texts.

The copy test's default rejection of pending text is retained for other approved releases. This particular decision permits only the two exact version/reference pairs above, still bound to their immutable content hashes. The runtime production gate is unchanged: both documents must be approved, references must be nonblank, release identifiers must not be drafts, and client versions must match exactly.

## Operational verification

No database migration or consent backfill is needed. Verify the production legal endpoint returns both new versions, this reference, `APPROVED`, and `acceptanceOpen: true` after deploying matching API and web sources. Existing draft or stale client versions must still be rejected.

WhatsApp availability and receipt remain separate checks. The owner is supplying `GREEN_API_TOKEN` in Railway; this record does not assert that the key is present or that a message has been delivered.
