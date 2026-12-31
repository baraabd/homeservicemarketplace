# BAmrak transactional messages

| Trigger                      | Personal message                                         | Administrative alert |
| ---------------------------- | -------------------------------------------------------- | -------------------- |
| First verified activation    | Customer welcome                                         | New customer         |
| First professional enrolment | Provider onboarding                                      | New professional     |
| Admin access approval        | Dashboard welcome                                        | New admin            |
| Initial request publication  | Request link for the customer                            | Request summary      |
| New offer                    | Offer link for the customer                              | Offer summary        |
| Accepted offer               | Booking links for the customer and selected professional | Booking summary      |

Public signup starts with a customer account. Its welcome waits 30 seconds to allow immediate professional enrolment. A later upgrade is a separate welcome. A participant who also administers the platform receives the personal message once per verified channel. Admin alerts require active staff membership and `user:read:any`. The detail endpoint rechecks access on every read.

## Delivery and configuration

- Set `FRONTEND_URL` to the browser application's public HTTPS origin. Links carry record IDs and require authentication. A missing origin yields instructions to open the app. Utility templates require a URL.
- Configure the hosted SMTP relay below. Local development and CI can continue to capture email with Mailpit.
- A linked GREEN-API device uses the existing origin, instance ID and token. Leave both template IDs empty to use plain text. A WABA sender needs a separate approved Arabic utility template in `GREEN_API_NOTIFICATION_TEMPLATE_ID`.
- For Meta, configure the existing sender, Graph version and token. Set `WHATSAPP_NOTIFICATION_TEMPLATE_NAME` and set `WHATSAPP_NOTIFICATION_TEMPLATE_APPROVED=true` only after approval. Both utility integrations send two positional body parameters in order, the single-line Arabic notification and the full authenticated-view URL. Authentication templates are reserved for codes.
- Keep `OUTBOX_WORKER_ENABLED` and `MAIL_DISPATCHER_ENABLED` enabled. All replicas need the same `MAIL_INTENT_ENCRYPTION_KEY`. Apply the additive user mail preference migration before deploying the new API. Deploy compatible workers together so old workers cannot claim unfamiliar events.
- Use the verified login email and phone on the account. A missing or unverified destination is skipped independently. Enabling outbound messages does not enroll a new contact.

## Hosted email on Hetzner

Set these runtime variables in Coolify **before redeploying**. Both staging and production on the public domain need a relay that sends external mail. Compose stops before replacing the API if the host or sender is missing.

| Variable                                  | Value                                                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `BAMRAK_SMTP_HOST`                        | Required relay hostname from the mail provider                                                                          |
| `BAMRAK_SMTP_FROM`                        | Required sender address verified by that provider                                                                       |
| `BAMRAK_SMTP_USER` and `BAMRAK_SMTP_PASS` | Set both as runtime secrets unless the provider authorizes the relay without credentials                                |
| `BAMRAK_SMTP_PORT`                        | Defaults to `587` for mandatory STARTTLS. Use `465` for implicit TLS                                                    |
| `BAMRAK_SMTP_SECURE`                      | Defaults to `auto`, which selects implicit TLS on 465 and STARTTLS elsewhere. Use `true` for a custom implicit TLS port |

Confirm the sender domain's SPF, DKIM and DMARC settings. Test registration with a dedicated inbox, check delivery of the verification code, then complete verification. The HTTP 202 response alone does not confirm delivery. For missing mail, correlate `auth.registration_otp` with `mail.delivery.*` logs and the provider's delivery events. Keep credentials and codes out of logs and tickets.

## Language and delivery

The web app sends its selected Arabic or English language on authentication requests. Successful authentication stores the choice. A signed-in user can switch it with the app language control, which sends a CSRF-protected `PUT /v1/me/notifications/mail-locale` with `{"locale":"ar"}` or `{"locale":"en"}`. Each recipient gets their own language in the sealed email. Queued rows without a locale retain Arabic for marketplace notices and English for authentication and verification. WhatsApp keeps its own approved language. A single plain text message and equivalent HTML version carry one code or action. Never share a production OTP in diagnostics.

A bare `BAMRAK_SMTP_FROM` address gets the display name **بأمرك | BAmrak**. An existing named sender is preserved. Keep the current verified sender until a support mailbox receives replies. To switch later, verify the mailbox, update `BAMRAK_SMTP_FROM` and set `BAMRAK_SMTP_REPLY_TO` only if replies should go elsewhere. Test the actual reply destination. Do not configure a personal fallback. Keep transactional mail separate from campaigns. Before using a dedicated transactional subdomain, verify it in Resend, configure the records Resend provides and check alignment with a real message. Keep open and click tracking off for authentication mail in the domain settings. A new subdomain does not inherit guaranteed inbox placement.

## Optional Resend feedback

The default path remains SMTP. On `smtp.resend.com`, durable retries reuse the opaque delivery ID as a [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys) within its 24-hour window. A fresh OTP challenge gets its own ID. Wait for in-flight attempts to finish before changing transports or sender identities because Resend rejects a key reused with changed content.

1. With the new API deployed, configure the Resend endpoint `https://api.bamrak.com/v1/mail/feedback/resend` for `email.delivered`, `email.bounced` and `email.complained`. The route returns 404 until configured.
2. In Coolify set the API runtime secret `BAMRAK_RESEND_WEBHOOK_SECRET` to that endpoint's signing secret. Keep the relay at `smtp.resend.com` with the Resend SMTP user and scoped sending key. Redeploy the API. Durable messages now use the Resend HTTPS send endpoint to attach a correlation tag. No new dependency or separate key is necessary. A failed submission stays on the same retry path.
3. Check signed delivery events in Resend and on the guarded metrics endpoint. Watch `mail_feedback_events_total` by kind and result, `mail_feedback_rejected_total` by reason, and `mail_delivery_attempts_total` by category and outcome. A signed event must match the delivery and recipient. Permanent bounces and complaints suppress notifications. Temporary bounces leave them enabled. The existing account recovery exception for requested authentication messages remains in effect.
4. To revert, disable the Resend endpoint, drain pending sends, remove the optional secret and redeploy. The original signed feedback route remains independent. The additive preferences table can stay through an API rollback.

## Inbox placement checks

Run a single consented sign-in test after deployment. Check the sender, language, expiry, text and HTML in the delivered message. Check the Resend Insights panel, authentication results and Outlook's actual folder. Provider acceptance and a delivered webhook do not determine the folder. Record only the outcome and aggregate counts. No artificial sending volume, user allowlisting or repeated sign-in requests are needed to run the check.

## Verification

Run the following against a disposable migrated, seeded test database with permission to create isolated databases.

```sh
RUN_DB_INTEGRATION=1 pnpm --filter @homeservicemarketplace/api exec jest --runInBand --testPathPatterns='marketplace-delivery|r07-marketplace-races|whatsapp-notice|templates/marketplace'
```

The integration tests exercise PostgreSQL with captured transports. For a live smoke test use dedicated consenting test accounts, a real SMTP relay and the configured WhatsApp sender. Confirm the recipient, language and link for each row above, including the login redirect. Inspect `EmailDelivery` for `template = 'marketplace.activity'` and the structured `mail.delivery.*` logs. `ACCEPTED` records provider acceptance. Confirm receipt separately on the device and in the inbox.

Each event, recipient and channel has a stable key. Retries are independent and expire within 24 hours of the event. Delivery is at least once. A crash after provider acceptance and before persistence can lead to another attempt. Before rolling back, drain queued marketplace events and deliveries with compatible workers. Keep authentication delivery running.
