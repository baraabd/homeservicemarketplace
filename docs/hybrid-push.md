# Device alerts and verified links

## Behaviour

Signed-in clients and professionals can opt in from the bell. Customer settings expose the same control. The permission prompt only runs after a tap. Each device uses its own session family, so rotating access and refresh credentials preserves the preference. A new login requires fresh consent. Revoked, deleted, suspended and expired sessions are excluded when selecting recipients. Unsubscribing removes the registration before requesting local OS cleanup.

The API encrypts the registration at rest with a dedicated key. The only delivered fields are a localized generic title, a short status and an internal path. No names, addresses, message bodies, pictures, coordinates or credentials are included. One device registration covers both experiences on the web and in the unified mobile app. The destination selects the right workspace. Reading the underlying resource still requires the correct account and authorization.

A committed booking or bid notification reaches the existing outbox handler. Starting the booking signals that the technician has started work. Its alert opens booking details. A new message sends a chat alert only to the other participant after commit. Replaying a send does not repeat the alert. Push is best effort, with bounded in-memory dispatch and a five-minute provider TTL. The persisted message or notification remains available during an outage.

The installed app uses `experience=marketplace` for one ordered inbox, one unread count and the same visible-row selection in either mode. A shared dispute appears once. Administrator notifications stay out of this feed. Browser drawers retain their scoped filters. Deploy the matching API before distributing a new mobile build.

A signed-in update of the original customer package checks existing OS permission without prompting. With permission it requests `POST /v1/me/push/unified` for the current channel. The server updates only an existing, encrypted customer registration in the authenticated mobile session family. An opt-out, account change or legacy professional installation cannot create a registration through this path.

## Configuration

Apply the session push devices migration. Set these server settings through the secret store. A missing channel leaves the existing inbox and socket updates functional.

| Channel | API settings                                                                                                                                                                                                      |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All     | `PUSH_ENCRYPTION_KEY` containing 32 random bytes encoded in standard base64. Keep it stable across API replicas. Rotating this key requires re-enrollment.                                                        |
| Web     | `PUSH_VAPID_SUBJECT` with a contact URI, `PUSH_VAPID_PUBLIC_KEY` and `PUSH_VAPID_PRIVATE_KEY`. Use a matching VAPID pair. Only the public key is returned by the API.                                             |
| iOS     | `PUSH_APNS_TEAM_ID`, `PUSH_APNS_KEY_ID`, `PUSH_APNS_PRIVATE_KEY` with the Apple signing key in PEM format. Set `PUSH_APNS_SANDBOX=true` only for development builds using the sandbox entitlement.                |
| Android | `PUSH_FCM_PROJECT_ID`, `PUSH_FCM_CLIENT_EMAIL` and `PUSH_FCM_PRIVATE_KEY` for a service identity authorized to send Firebase Cloud Messaging HTTP v1 messages. Register the unified Android package under that project. |

Only public identifiers belong in the web build. Build with `DEPLOY_TARGET=production` and `HSM_WEB_ORIGIN` set to the canonical HTTPS origin, with no trailing slash. Supply `APPLE_TEAM_ID` for iOS and the Play app signing certificate digests `CLIENT_ANDROID_SHA256` for Android. Use uppercase colon-separated SHA-256 octets. Separate multiple digests with commas for signing-key transitions.

The build emits the matching files under `/.well-known/` when their identifiers are present. Serve `apple-app-site-association` and `assetlinks.json` as JSON on that origin, without redirects or SPA rewrites. Both modes share the native identifier `com.bamrak.client` and its registered link paths. For a production iOS build set `APNS_PRODUCTION=true` when generating the native project and `PUSH_APNS_SANDBOX=false` on its API. Development builds use the development entitlement and require `PUSH_APNS_SANDBOX=true`. Set `GOOGLE_SERVICES_JSON` to an absolute path to the Firebase client configuration when preparing Android. Keep signing keys and Firebase service credentials outside the web and mobile artifacts.

## Release verification

1. Check each configured association URL returns HTTP 200 and JSON with the unified app identity. In customer mode, open a provider bid link, then a customer booking link from provider mode. Repeat cold and warm with chat, push taps and both campaign paths.
2. On HTTPS in a browser and on each platform, deny permission once. The existing inbox should still work and the toggle should stay off. Grant permission and verify the preference survives a reload and session rotation.
3. With the app backgrounded and then fully closed, use a second account to send a message and start a booking. Check both alerts open the authorized route. Repeat with an expired session and verify login is required.
4. Sign out or disable alerts and verify later events do not select that session. Verify another signed-in device for the intended recipient still receives its alerts.
