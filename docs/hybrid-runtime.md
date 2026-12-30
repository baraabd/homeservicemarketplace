# Hybrid application runtime

The existing browser application supplies the same marketplace routes to the browser and two installed applications. The web entry point still selects the product. A dedicated customer build starts at /explore and a professional build at /explore/pro. Navigation is never an authorization decision. All three use the same request, price, quote, booking and conversation services.

## Runtime boundaries

The web runtime reads the injected bridge once. Device model and viewport size have no bearing on the selected transport. An unrecognized native platform has the native security policy and needs compatible plugins. The shared contracts, database and UI packages do not depend on container modules. The web build and type check run an AST and dependency check in scripts/hybrid. New container imports belong under apps/web/src/runtime.

| Capability    | Browser                                                                                                    | Installed application                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Capture       | HTML file and capture controls                                                                             | Ask for camera access on tap, then return a local JPEG to the same validation pipeline. The gallery stays available on denial. |
| Location      | Browser geolocation with explicit permission and time limits                                               | Foreground OS location, permission-aware pinning and cancellable high-accuracy watch.                                          |
| Session       | Existing HttpOnly cookies and CSRF                                                                         | Memory-only access token and one device-only refresh credential in native secure storage. Missing secure storage fails closed. |
| Network loss  | A previously installed service worker returns a self-contained retry page for failed document navigations. | Bundled assets provide the shell without the network. The Network plugin supplements browser events.                           |
| Notifications | Opt-in Web Push and validated internal routes                                                              | APNs or FCM, signed HTTPS links and push tap listeners. See [delivery and association settings](hybrid-push.md).               |

The first browser visit requires network access to install the worker. No routes, personal data or API responses are persisted by that worker. An open page retains the mounted forms during a connection loss. The offline dialog offers retry or continuation. Explicitly sent chat messages can wait in memory for reconnect, with the original idempotency key and session boundary. Closing the page loses unsent in-memory work. Orders, payments and deletion have no automatic offline queue. Existing onboarding drafts use their own save status. A reachable network does not guarantee API availability. Existing per-request errors still handle server outages.

## Private features

- ASAP and scheduled service requests reuse existing time validation. Accepting a bid uses the server-authorized quote.
- Sharing is opt-in per eligible scheduled booking. Queued work is excluded. The provider sends positions no faster than once per five seconds. The customer requests a fresh position every eight seconds while viewing. Redis retains only the latest point for up to 45 seconds. Sharing stops on leaving the screen, going into the background or starting the job. Server authorization is checked on every read and write. Starting work triggers the existing booking alert. No geofence infers arrival.
- Chat accepts JSON text or a multipart message with one JPEG/PNG up to 5 MiB. The server verifies both parties and write eligibility, limits decoded pixels, strips metadata, and writes a freshly encoded JPEG to restricted storage. An authenticated participant can open a photo on demand. A lost acknowledgement can be retried with the same key. Changing the body or photo under that key returns a conflict. Text contact validation does not inspect text embedded in pixels.
- [Account deletion](hybrid-account-deletion.md) affects both roles of a shared identity. The confirmation explains the retained transaction history.

## Prepare and verify

Use the repository-pinned Node and pnpm. Run the existing frozen install and Prisma generation, then deploy the new migrations to the intended development database. The API needs Redis and the existing private object store. Append the exact origins https://localhost and capacitor://localhost to CORS_ORIGINS for Android and iOS alongside the existing web origin. Do not use wildcard origins.

Set HSM_WEB_ORIGIN and VITE_API_URL to the exact public HTTPS web and API origins in the build environment. Set the link and delivery settings in the [push guide](hybrid-push.md). Each command runs the isolation gate, static checks and a production web build before generating a fresh unsigned project under the ignored apps/web/.native directory. Install JDK 21 for Android verification. Each project receives a separate web bundle. Run builds sequentially per checkout because compiler and plugin intermediates are shared. Failed preparation removes the temporary project.

```sh
pnpm --filter @homeservicemarketplace/web mobile:prepare seeker android
pnpm --filter @homeservicemarketplace/web mobile:prepare seeker ios
pnpm --filter @homeservicemarketplace/web mobile:prepare provider android
pnpm --filter @homeservicemarketplace/web mobile:prepare provider ios
```

Open the printed directory with Android Studio or Xcode. For verified AAB and IPA exports follow the [mobile release guide](mobile-release.md). Generation and plugin sync do not prove OS permissions, hardware operation, remote push delivery, domain verification or release signing. Before distribution verify both accounts on physical phones, including cold launch, interrupted refresh, denied permissions, OS back navigation, safe insets while typing, camera attachments and signing out after access expiry. Rebuild the ordinary web artifact without VITE_APP_SURFACE before deploying the website.
