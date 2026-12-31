# Mobile signing and release verification

One Android package and one iOS bundle serve both roles under **بأمرك BAmrak**. The production identifier stays `com.bamrak.client` to preserve the customer upgrade path. Always sign updates with the appropriate existing identity. A former standalone professional installation has a different sandbox and cannot transfer its local credentials. Sign in once with that existing account in the unified app. Never copy refresh tokens between apps.

The unified binary includes the subscription bridge. Only an authorized provider can use it in a supported market. The admin surface stays on the web.

See the [Arabic phone setup guide](mobile-testing-ar.md), [crash diagnostics](mobile-diagnostics.md) and [private release checklist](store-review/sprint-5.md).

## Build boundaries

1. On a clean runner use the pinned Node and pnpm versions and run `pnpm install --frozen-lockfile`. Use a separate checkout per concurrent build. Keep install and pull request jobs free of distribution credentials.
2. Run `node --test apps/web/scripts/*.test.mjs` with JDK 21 available. The [preview commands](hybrid-runtime.md#prepare-and-verify) generate unsigned native projects in an ignored directory. Treat them as disposable.
3. Deploy the ordinary website with the public identifiers below. Verify the configured documents directly on its HTTPS origin. A distribution build fetches both files and rejects redirects, authentication, invalid JSON, unexpected app identifiers, certificates or paths, and web fallback HTML.
4. Sign only reviewed commits on a trusted, isolated host. Inject only the selected app's inputs from the signing service. Disable shell tracing. Keep profiles, private keys, property files, Firebase files, external build caches, outputs and logs outside the checkout. Use absolute paths to real files. Do not mount signing services on pull request runners. Destroy the runner's workspace and caches after use, including on cancellation.

The command with `--release` builds an isolated web payload with type and dependency-boundary checks, verifies links, generates the native shell, signs, inspects the final artifact and exports to a private directory. It does not publish to either store. Errors stop the process. Use a fresh output directory for each run.

## Public configuration

| Variable                                           | Required value                                                                                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| HSM_WEB_ORIGIN, VITE_API_URL                       | Exact public HTTPS origins without a trailing slash. Supply through the process environment. Remove web dotenv overrides on the signing host. |
| APPLE_TEAM_ID                                      | Ten-character Apple team identifier for the explicit iOS bundle ID.                                                                          |
| CLIENT_ANDROID_SHA256 | Android Play **app signing** SHA-256 fingerprints in colon-delimited hex. Separate active rotation certificates with commas.              |
| MOBILE_VERSION_NAME, MOBILE_VERSION_CODE           | Three numeric components and a positive, increasing build number. Reserve one number per release before rebuilding.                           |
| MOBILE_OUTPUT_DIR                                  | Existing private directory outside the checkout. Preserve the verified binaries and symbols together with the source commit.                  |

The web deployment needs only the origins and public signing identifiers. The source of truth for routes is [mobile-apps.json](../apps/web/mobile-apps.json). The generated `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association` cover both roles on the same app. Each platform can be signed separately using its own public identifier. When both identifiers are supplied, both live files are checked. Keep old signing fingerprints active until the last supported installation using them retires. Verify the [push settings](hybrid-push.md) independently.

## Android

Use JDK 21, the Android SDK with platform 36, Build Tools 35 and 36, and `ANDROID_HOME`. [Google Play's target API policy](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) sets the floor. Set `BUNDLETOOL_JAR` to [bundletool 1.18.3](https://github.com/google/bundletool/releases/tag/1.18.3) (all-in-one JAR). The script checks its pinned SHA-256 before execution and checks the wrapper JAR and Gradle distribution pins.

- Load `ANDROID_KEYSTORE_PATH`, `ANDROID_KEY_ALIAS`, `ANDROID_STORE_PASSWORD` and `ANDROID_KEY_PASSWORD` from the external signing system. Use a dedicated upload key. Set `ANDROID_UPLOAD_SHA256` independently from the registered upload certificate. [Play App Signing](https://developer.android.com/studio/publish/app-signing) can use a separate delivery key for device installs.
- Provide the Android client configuration file via `GOOGLE_SERVICES_JSON`. Restrict the Firebase key to the intended app, signer and APIs. Only selected public routing fields are passed to Gradle. Server service accounts and private keys belong exclusively to the backend.
- Build once for Android with the unified Firebase client and app signing fingerprint.

```sh
pnpm --filter @homeservicemarketplace/web mobile:prepare unified android --release
```

The Gradle release variant requires a matching non-debug upload certificate even on a direct Gradle invocation. R8 optimizes code and resources. Keep rules cover the actual bridge registrations, callback annotations, network bridge and runtime resources. SDK consumer rules are applied by the Android plugin. A missing plugin, incorrect billing scope, retained unused probe, changed manifest, unsafe transport or invalid entry signature prevents export. Retain the AAB and matching `.mapping.txt` privately for symbolication.

## iOS

Use a provisioned Mac with [Xcode and iOS SDK 26 or newer](https://developer.apple.com/news/upcoming-requirements/). Enable Associated Domains and Push Notifications on the explicit App ID. Install the matching App Store profile and the Apple Distribution identity in an unlocked signing keychain. Use a narrowly scoped temporary keychain on a dedicated runner. Never grant untrusted jobs access to it.

- Set `IOS_PROVISIONING_PROFILE` to the installed external `.mobileprovision` path and `IOS_SIGNING_IDENTITY` to the 40 hexadecimal digits identifying the certificate in `security find-identity -v -p codesigning`. Leave `APNS_PRODUCTION` unset or set it to `true` for distribution.
- Select the profile for `com.bamrak.client`.

```sh
pnpm --filter @homeservicemarketplace/web mobile:prepare unified ios --release
```

The application uses its own Keychain namespace. The release target enables size optimization, dead-code stripping, symbol stripping and separate dSYMs. The checks inspect effective settings, signer, profile validity, permissions, ATS, production push, associated domains and debugging entitlements in the archive and exported IPA. Save the verified IPA and matching `.dSYMs.zip`. A release operator can submit the IPA to TestFlight through the organization's authorized App Store Connect workflow.

## Credential-free verification and device acceptance

The Mobile packaging workflow runs on relevant pull requests and by manual dispatch. The same builds can be reproduced locally with the Android toolchain above or on macOS for iOS. Use an isolated checkout with no signing credentials.

```sh
node apps/web/scripts/mobile-smoke.mjs unified android
node apps/web/scripts/mobile-smoke.mjs unified ios
```

These builds use reserved test origins, synthetic public configuration, temporary Android keys and simulator-only signing on Apple hosts. Private signing material and temporary projects are destroyed on completion. See [device verification](mobile-device-verification.md) for archived evidence, hardware requirements and the trusted cloud workflow.

For each release candidate, record the commit, package, build number, OS, device and outcome per row from a **Play internal track or TestFlight install**. Store evidence privately and remove personal data. Stop rollout on any failure.

| Scenario                 | Required observation                                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera and gallery       | Denial and retry are understandable. An accepted attachment survives chat upload.                                                                                                                                                                   |
| GPS and network          | Pin an address, verify consent, track an active visit, end tracking and retry after losing connectivity.                                                                                                                                            |
| Links and notifications  | From a separate app, open each approved path cold and warm. Verify a push tap reaches the authorized booking or chat. Unrelated paths stay on the website.                                                                                          |
| Arabic and accessibility | Check portrait, landscape, camera cutout, keyboard, large text and bottom gesture insets. Confirm every action remains reachable.                                                                                                                   |
| Subscriptions            | Confirm physical service checkout stays separate. Check the Syrian storefront has no Apple Pay entry. Test provider purchase, cancellation, restore and renewal with store test accounts. Verify customer mode has no digital purchase prompt. |
| Session and security     | Sign in, restart, sign out and verify secure storage cleanup. Confirm the OS refuses cleartext requests and release WebView inspection.                                                                                                             |

If a release fails, pause distribution and keep the previous version available. Correct the failing gate and increment the build number before resubmission. If a credential was exposed, revoke or rotate it through its issuer and review the deployed signing associations before resuming.
