# Owner approval for the OTP policy update

The project owner explicitly approved the Arabic and English updates to the Terms of Service and Privacy Notice in the project conversation on 1 January 2027 (Europe/Stockholm). The decision reference is `HSM-LEGAL-OWNER-2027-01-01-01`. This record documents owner approval only.

The approved source is `apps/web/src/app/features/legal/copy/legal-documents.copy.ts` at commit `ec3e7296535e716d6ff46b373ad578c867724882`. The Accounts paragraph now describes safeguarding the one-time code and confirming an email address or WhatsApp number. The Account paragraph under Data we process reflects the identifiers and security records used for OTP sign-in.

## Release history

| Public document                    | Previous approved version   | New approved version        |
| ---------------------------------- | --------------------------- | --------------------------- |
| Terms of Service at `/legal/terms` | `ksa-terms-2026-11-29.v1`   | `ksa-terms-2027-01-01.v1`   |
| Privacy Notice at `/legal/privacy` | `ksa-privacy-2026-11-29.v1` | `ksa-privacy-2027-01-01.v1` |

The [29 November 2026 decision](HSM-LEGAL-OWNER-2026-11-29-01.md) remains the approval record for the previous pair. Earlier acceptances keep their original versions and timestamps. On deployment, new registrations must name both current versions. If either document is stale, the client must show the current text and request fresh consent.

## Content verification

The following SHA-256 fingerprints cover `JSON.stringify(LEGAL_PAGES[document][locale])` including titles, summaries, headings and paragraphs.

| Document         | Language | SHA-256                                                            |
| ---------------- | -------- | ------------------------------------------------------------------ |
| Terms of Service | Arabic   | `65b3c44c1fed3a7c5c60c46388811a2f858cc7da2801f357a75a24c45fece7ce` |
| Terms of Service | English  | `1298e3e38cfb9d53603828626d4321de00c351a58811cf14cc2ab1d14ff1203f` |
| Privacy Notice   | Arabic   | `235b40bce5e04ea32a19323c25eccaa3075c7698422e1a493e0f34d10d78f760` |
| Privacy Notice   | English  | `770907b09fefaa93ad0c5dc6e143e1ca9a61eb11030a62818890804e44b33201` |

This decision leaves the other public information pages, provider onboarding consent and pending business details unchanged. Any subsequent revision requires its own version and decision.
