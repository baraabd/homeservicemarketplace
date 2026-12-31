# Regional billing and store review

Use the [privacy inventory](privacy-inventory.md) and [review accounts and screenshots](demo-accounts.md) with this checklist. Store availability, merchant agreements, local payment availability and app distribution are separate decisions. Recheck all four for each release.

## What customers receive

| Benefit                                   | Browser                               | Professional mode                                 | Customer mode              |
| ----------------------------------------- | ------------------------------------- | ------------------------------------------------ | ------------------------- |
| Bookings, visits, repairs and inspections | Existing field settlement             | Existing field settlement                        | Existing field settlement |
| Bundle redeemable solely for field work   | Field settlement only                 | Field settlement only                            | Field settlement only     |
| Basic professional plan                   | Free                                  | Free                                             | No purchase UI            |
| Pro, Pro Plus and Business                | Authenticated annual account checkout | Store-managed annual subscriptions where enabled | No purchase UI            |

There is no consumable SKU or paid physical bundle in the current catalog. The benefit classification reserves these paths for future products. Digital features include job capacity, specialties and request visibility. Do not mix them into an external field bundle. A future consumable also needs a fulfillment ledger before it can be sold.

- Syria uses the professional's registered work market. Web purchases and renewals use only enabled destinations in that country with a working receipt path. Configure a real recipient, instructions, rate where applicable and receipt storage first. Options can include ShamCash, Syriatel Cash, transfers, hosted links or local offices. Audit the hosted payment provider itself for regional restrictions. The application cannot control a third-party checkout page.
- Apple Pay has a separate wallet policy. The current allowlist is limited to Saudi Arabia with an eligible secure browser and an enabled destination. Unsupported methods are rejected on save and on proof binding. Historical settings remain readable for an administrator to disable. The embedded card form suppresses the wallet in other markets.
- The mobile policy does not offer a digital purchase in Syria, on an unknown shell or where an enabled storefront cannot be matched. The device may still use the current plan. A previous billing identity can restore purchases even after sales stop. No external checkout link, manual receipt or transfer direction appears in native plan selection.
- Legacy web payments require an authenticated browser cookie session. Mobile store APIs require a provider with a persisted mobile session using bearer transport. A client-side platform label only chooses which storefront to load. It cannot grant an entitlement.

## Server and store setup

1. Deploy migration `20261228130000_store_memberships` before updating the API. The new table holds the verified current term for each profile and ledger environment. It creates no cash, settlement or receipt records.
2. Register the unified bundle ID from `apps/web/mobile-apps.json` with Apple and Google. Configure the In-App Purchase capability, app signing, store products and agreement status. Use one annual, auto-renewing subscription per paid tier, mutually exclusive in the store, without trials, promotions, installment plans or family sharing. Keep SKU identities stable and separate across environments. The UI omits non-annual and unsupported introductory offers.
3. Link the unified iOS and Android identities to a dedicated RevenueCat project with production store credentials kept out of this repository. Configure server notifications from both stores, and the current offering with one package per product. Set the restore behavior to **Keep with original App User ID**. Use only identified customers. Keep sandbox and live projects, app identities, webhook credentials and API keys separate.
4. Set `STORE_REST_KEY` to a server-only RevenueCat v1 secret key. Set `STORE_WEBHOOK_TOKEN` to a unique, high-entropy secret of at least 32 characters. Configure RevenueCat to POST all lifecycle events to `/v1/annual-plans/webhooks/store` over HTTPS with the exact Authorization value `Bearer <STORE_WEBHOOK_TOKEN>`. Monitor failed deliveries and retries. The endpoint treats an authenticated event as a signal to re-read the subscriber over HTTPS.
5. Supply `STORE_CATALOG` as JSON on the API. Below is a disabled example using placeholder public SDK identifiers. Map each approved work market to its actual storefront code. Replace every SKU with its exact store value. On Play, set `receiptId` when the subscriber dictionary key differs from the SDK product identifier. Dedicate one Play product to a single annual base plan. Do not reuse the product for shorter periods.
6. Set the matching mode for the deployment. Enable sales in sandbox only after testing the webhook, refund and restore paths. Production activation is a separate operator action. Missing or invalid settings keep new store sales closed. Avoid removing historical product mappings when withdrawing a plan from sale.

```json
{
  "mode": "SANDBOX",
  "sales": false,
  "mobile-ios": {
    "publicKey": "appl_example",
    "countries": { "SA": "SAU" },
    "products": [
      { "code": "pro", "productId": "pro.year" },
      { "code": "pro_plus", "productId": "plus.year" },
      { "code": "business", "productId": "business.year" }
    ]
  },
  "mobile-android": {
    "publicKey": "goog_example",
    "countries": { "SA": "SAU" },
    "products": [
      { "code": "pro", "productId": "pro:annual", "receiptId": "pro" },
      { "code": "pro_plus", "productId": "plus:annual", "receiptId": "plus" },
      { "code": "business", "productId": "business:annual", "receiptId": "business" }
    ]
  }
}
```

## Verification and operations

- The API chooses a random private subscriber UUID per profile and mode. The device reads the localized price from the live store offering. Before launching the payment sheet, the API locks the provider and checks pending, scheduled and active commitments. The checkout hold expires after 15 minutes if no term is verified. For delayed approvals, check the store before trying again. Monitor late settlements for overlaps and reconcile with the original provider.
- Activation, renewals, cancellations, expiries and refunds come from the server subscriber read. Validate the original identity, store, configured SKU, environment and UTC term. Ignore stale responses. A cancelled renewal leaves access until expiry. A refund removes access on the next verified snapshot. The user can retry reconciliation via Restore purchases. Webhook delivery is required for unattended renewal and early revocation. Failed requests preserve the last verified term until expiry.
- Deletion removes the local subscription link. Store subscriptions must also be cancelled in the originating store. Reconcile third-party deletion and financial retention separately. Use the existing reviewed customer and professional terms, and obtain owner approval for the final localized auto-renewal and cancellation disclosures before offering live products.
- Pause new purchases by setting `sales` to false. Keep the subscriber API, webhook, credentials and historical SKU map active while purchased terms remain. Rolling back to a build predating store membership loses its ability to honor active digital terms. Reconcile all outstanding terms and suspend checkout first. Retain the additive table.
- Validate a signed release on an iPhone and an Android device. Use store test accounts for purchase, cancellation, restore after reinstall, failed payment, refund and renewal. Test both supported and excluded storefronts, signed-out routing, rejection of cross-account restores, foreground permission requests, RTL, scroll and safe areas. Confirm the price, duration, renewal terms and cancellation destination. Compare final device screenshots with the [local captures](screenshots/). Complete the store forms and verify public account deletion, disclosure pages and continuous reviewer access before submission.

## Policy references

- [Apple App Review Guidelines, sections 2.1, 3.1, 4.8 and 5.1](https://developer.apple.com/app-store/review/guidelines/)
- [Apple Pay countries and regions](https://support.apple.com/en-us/102775)
- [Google Play payments](https://support.google.com/googleplay/android-developer/answer/9858738)
- [Google Play account deletion](https://support.google.com/googleplay/android-developer/answer/13327111)
- [RevenueCat subscriber API](https://www.revenuecat.com/docs/api-v1) and [webhooks](https://www.revenuecat.com/docs/integrations/webhooks)
