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
- Configure the existing SMTP sender. The Hetzner trial defaults to Mailpit, which captures email locally. Set the `BAMRAK_SMTP_*` values for an external relay before testing inbox delivery.
- A linked GREEN-API device uses the existing origin, instance ID and token. Leave both template IDs empty to use plain text. A WABA sender needs a separate approved Arabic utility template in `GREEN_API_NOTIFICATION_TEMPLATE_ID`.
- For Meta, configure the existing sender, Graph version and token. Set `WHATSAPP_NOTIFICATION_TEMPLATE_NAME` and set `WHATSAPP_NOTIFICATION_TEMPLATE_APPROVED=true` only after approval. Both utility integrations send two positional body parameters in order, the single-line Arabic notification and the full authenticated-view URL. Authentication templates are reserved for codes.
- Keep `OUTBOX_WORKER_ENABLED` and `MAIL_DISPATCHER_ENABLED` enabled. All replicas need the same `MAIL_INTENT_ENCRYPTION_KEY`. No schema migration is required. Deploy compatible workers together so old workers cannot claim unfamiliar events.
- Use the verified login email and phone on the account. A missing or unverified destination is skipped independently. Enabling outbound messages does not enroll a new contact.

## Verification

Run the following against a disposable migrated, seeded test database with permission to create isolated databases.

```sh
RUN_DB_INTEGRATION=1 pnpm --filter @homeservicemarketplace/api exec jest --runInBand --testPathPatterns='marketplace-delivery|r07-marketplace-races|whatsapp-notice|templates/marketplace'
```

The integration tests exercise PostgreSQL with captured transports. For a live smoke test use dedicated consenting test accounts, a real SMTP relay and the configured WhatsApp sender. Confirm the recipient, language and link for each row above, including the login redirect. Inspect `EmailDelivery` for `template = 'marketplace.activity'` and the structured `mail.delivery.*` logs. `ACCEPTED` records provider acceptance. Confirm receipt separately on the device and in the inbox.

Each event, recipient and channel has a stable key. Retries are independent and expire within 24 hours of the event. Delivery is at least once. A crash after provider acceptance and before persistence can lead to another attempt. Before rolling back, drain queued marketplace events and deliveries with compatible workers. Keep authentication delivery running.
