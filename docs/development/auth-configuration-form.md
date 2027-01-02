# Sign-in methods and verification codes

An authorized administrator can set **Sign-in method** at `/admin/settings` and save changes. The primary administrator controls this setting when designated. Check the operator's verified contacts and the affected user population before restricting access. An exclusive setting blocks accounts without that method, including email-only staff invitations when WhatsApp is required.

| Saved `auth.otpChannel` | First form                           | Switch method                         | Required to save                                                |
| ----------------------- | ------------------------------------ | ------------------------------------- | --------------------------------------------------------------- |
| `whatsapp`              | Phone                                | Hidden                                | Configured WhatsApp transport and a verified phone              |
| `email`                 | Email                                | Hidden                                | Verified email                                                  |
| `both`                  | Phone if configured, otherwise email | Available when WhatsApp is configured | Configured WhatsApp transport and at least one verified contact |

A missing setting preserves both methods. Existing single values become restrictions. Invalid values and failed reads return an error. Resetting the setting follows the same checks as selecting `both`. Settings, history and audit entries commit together.

## Client behavior

`GET /v1/auth/config` returns the saved policy in `loginMode`, the first form in `otpChannel` and local provider readiness in `whatsappAvailable`. Readiness does not guarantee delivery. Older clients still receive a concrete initial channel. A client reading an older API treats the reported channel as the sole choice until the rollout completes.

- Wait for a fresh policy on each visit. Keep branding, the registration name and accessible retry controls while withholding contact inputs and delivery actions.
- Only offer switching in dual mode. Ignore stale navigation preferences that no longer apply.
- Preserve the draft during background refreshes when the active method remains allowed. A provider outage blocks new WhatsApp messages. A delivered, still permitted code remains verifiable.
- A disabled method returns HTTP 409 with `AUTH_CHANNEL_CHANGED`. Discard the disabled challenge and reload the policy. Never redirect a pending code to another contact.

## Server and rollout

Login, registration, resend and verification take a shared transaction lock on the setting before looking up an account or a challenge. Admin changes acquire the matching exclusive lock. This also serializes the first write when the setting is absent. Contact enrollment for a signed-in account remains session-bound and cannot issue a login session. Saved methods do not change roles, verified contacts or active sessions.

Deploy the API and matching web client in that order. Check the public response, each entry point, keyboard switching and persistence after an admin reload. Test new restrictions with dedicated accounts in an isolated environment. To revert to an older build that only understands single values, first save a verified single method using the current admin UI if `both` was explicitly saved. No schema migration is required.
