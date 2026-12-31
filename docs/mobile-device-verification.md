# Mobile device verification

[Mobile packaging](../.github/workflows/mobile-packaging.yml) runs one unified app on GitHub-hosted Linux and macOS when a pull request affects the app or the pipeline. Verify each role on that same installation. No production identities, personal accounts or real booking APIs are needed. A smoke pass covers install and process stability. Continue the [device acceptance checklist](mobile-release.md#credential-free-verification-and-device-acceptance) for permissions, signed domain links, live services and billing.

## Reading a run

Open the job summary for the package, its symbol files and the installation outcome. Download `<platform>-unified-<run ID>-<attempt>` under **Artifacts** within seven days. The job checks out the event SHA. On a pull request, `manifest.json` distinguishes the tested merge SHA from `sourceSha`, the contributor's head. It records the run and attempt as strings, bundle or binary digest, verified signing information, symbols, and last attempted stage. Use that exact mapping or dSYM for crash analysis. Do not select a mapping by app version alone.

| Observation           | Interpretation                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Installation passed   | The verified build installed and its launched process remained stable through repeated checks for 12 seconds.                                                      |
| Installation skipped  | No authorized target or hardware acceleration. Inspect the reference APK checks separately. A skipped install provides no device coverage.                         |
| Failed or interrupted | Check the last stage, build and verification logs, any screenshot, and the original job exit status. A successful upload cannot turn a failed job green.           |
| Cloud run             | Look for the matching `farm-<role>-<run ID>-<attempt>`. It includes the build receipt, matrix verdict, collected logs and per-file download status when available. |

The workflow keeps the evidence directory separate from the signing workspace. Only test runs use the reserved endpoints. Screenshots are taken on disposable instances only. Treat logs, screenshots and symbols as sensitive, especially in public repositories. Never point this workflow at customer data. Build failures and ordinary test timeouts leave a separate upload step with `always()`. Hard runner loss or service-wide outages can still prevent upload.

## Local and hosted devices

Start with the [build toolchain](mobile-release.md). Run each command in a clean checkout with pinned dependencies, using a fresh external output directory.

```sh
export MOBILE_EVIDENCE_DIR="$(mktemp -d)"
node apps/web/scripts/mobile-smoke.mjs unified android
```

- Android needs Java 21, the pinned bundletool JAR and Android Build Tools 36.0.0. Set `ANDROID_SERIAL` only for an authorized, dedicated test device or set `MOBILE_AVD_NAME` for an existing disposable AVD. An explicit serial takes precedence. The installation refuses replacement and is removed after testing.
- Hosted Linux checks access to the KVM character device and the SDK acceleration probe before creating an API 35 x86_64 AVD. The boot path rechecks acceleration, forces it on, sets a deadline and shuts down its own instance. Without hardware, the verifier uses a fixed arm64 Arabic profile with density 420 and API 35. An explicitly requested device that fails to connect fails the test.
- For a live Android target, [bundletool](https://developer.android.com/tools/bundletool) reads ABI order, locales, density and SDK. The verifier checks the signed AAB against the independently supplied certificate pin, verifies each signing chain and every selected APK with the Android SDK, and checks package, version, minimum API and debuggability. Offline QA uses pinned certificates with no online revocation service. All matched APKs go into a single install transaction. Process death, restart, crash or ANR fails the test.
- On a native Mac with supported Xcode and an installed iPhone runtime, set `MOBILE_IOS_SIMULATOR=true` and run the same command with `ios`. CoreSimulator runs the host-native binary. The job rejects translated hosts, checks the architecture, verifies the simulator signature and matches the executable UUIDs to the dSYM. It creates and deletes a dedicated simulator. This signature cannot provision physical iPhones.

## Trusted Android cloud run

[Cloud device verification](../.github/workflows/mobile-cloud.yml) uses manual dispatch from `develop` or `main`. Enable it on the default branch and run the unified package in GitHub Actions. Cloud usage may incur fees. A fresh build job produces a QA universal APK for the remote provider. A separate job verifies its certificate, the APK and mapping digests, and the run identity against the manifest digest returned independently by the build. Re-run **all jobs** for a retry so build and test share the same attempt. An artifact from another attempt fails closed.

Provision a dedicated non-production project with the Testing, Tool Results, Storage, IAM Credentials and required federation APIs. Pre-create distinct private staging and results buckets with short lifecycle policies. Set up [GitHub OIDC federation](https://github.com/google-github-actions/auth) with an attribute condition pinned to this repository's numeric ID, owner, workflow path, trusted branch refs and the `mobile-device-lab` environment. Protect that environment with deployment branch restrictions and reviewer approval. Grant workload identity impersonation only to that principal for the two service accounts. Do not install JSON keys.

| Environment variable in GitHub         | Configuration                                                       |
| -------------------------------------- | ------------------------------------------------------------------- |
| FTL_PROJECT_ID, FTL_WIF_PROVIDER       | Project ID and full workload identity provider resource name        |
| FTL_SUBMIT_ACCOUNT                     | Submitter service account email                                     |
| FTL_RESULTS_ACCOUNT                    | Separate results reader service account email                       |
| FTL_STAGING_BUCKET, FTL_RESULTS_BUCKET | Distinct bucket names without URL schemes                           |
| FTL_MODEL_ID, FTL_VERSION_ID           | Supported Android model and OS version ID from the Test Lab catalog |

For the submitter, use a custom project role with matrix create, get and update for cancellation plus required Tool Results and project metadata permissions from the [Test Lab permission reference](https://cloud.google.com/iam/docs/roles-permissions/cloudtestservice). Scope storage access separately to staging object create and get, and results object creation. Allow the Test Lab service to read staged inputs and write test output. Grant the reader only `storage.objects.list` and `storage.objects.get` on the dedicated results bucket. Do not grant the reader project-wide storage permissions. The job requests separate 20-minute tokens. Only the reader with the read-only storage scope retrieves artifacts.

The [REST adapter](../apps/web/scripts/device-farm-firebase.mjs) selects UIAutomator-only Robo to preserve the signature and uses a unique `bamrak/<run ID>/<attempt>/<role>/` prefix. It polls a 90-second test within a ten-minute budget and attempts cancellation on interruption. Collection gets an independent three-minute budget, with paginated generation-specific reads and caps of 256 files, 64 MiB per file and 256 MiB total. Missing output or partial collection fails the job. Inspect the private bucket for omitted or late results. Failed tests stay failed even if every log was downloaded.

To add a provider, implement `test(bytes, signal)` and the asynchronous `results(signal)` iterator in a separate adapter and register it in [device-farm.mjs](../apps/web/scripts/device-farm.mjs). Map credentials only in the trusted workflow. Keep package verification, time limits, run identity, result handling and the failure policy common. Exercise these contracts offline using `node --test apps/web/scripts/*.test.mjs`.
