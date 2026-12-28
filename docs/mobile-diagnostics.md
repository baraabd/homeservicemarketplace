# Mobile and browser diagnostics

Start at the **App diagnostics** section of [Mobile packaging](../.github/workflows/mobile-packaging.yml). Each section identifies the application, platform, source commit, run, attempt and number of inputs. A clean window means the selected logs contained no matching errors. A missing window says so explicitly. Neither result certifies a store release.

| Source      | Scope and evidence                                                                                                                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser     | Separate guest pages in Chromium exercise Arabic entry, offline notice and reconnect. Uncaught errors fail the job. The QA API is isolated. The screenshots are smoke evidence only.                                                                                              |
| Android     | The disposable accelerated emulator supplies a bounded logcat window before removal, including after a failed launch. ADB process IDs, package ownership and AndroidRuntime headers scope the result. No log or screenshot collection runs on personal attached phones.           |
| iOS         | The temporary simulator supplies unified logs for the launched PID. Hosted runners additionally check new matching app incident reports. Apple tools verify the UUID and architecture before resolving addresses for the app executable.                                          |
| Device farm | After the trusted job downloads results, a separate step processes the matching APK and recorded output checksums even if the vendor test failed. The step receives no vendor tokens. Raw farm results remain subject to the [isolated QA policy](mobile-device-verification.md). |

The bounded report keeps indentation and removes duplicate records, system noise and common credentials. It is limited to 100 lines of findings and 8 KiB. Only use synthetic data in public jobs. Review logs privately before sharing. Redaction cannot guarantee removal of arbitrary user content. Never copy production logs, private source maps, review credentials or personal screenshots to a public job.

## Match the build

1. Keep the original build receipt digest independently of the artifact download. Use the actual build's `GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT`, `GITHUB_SHA` and, on pull requests, `MOBILE_SOURCE_SHA` (the head SHA). A rerun has a different attempt. Set these in a private replay shell, never by trusting a log filename or changing the identity of a running job.
2. Keep the matching `manifest.json`, `web-maps.json.gz` and native symbols together. CI distribution builds with [the signing commands](mobile-release.md) export a private directory next to each signed archive ending in `.diagnostics`. Retain the output securely for the lifetime of that version. The short-lived PR evidence uses disposable signing and cannot stand in for these files.
3. On a private machine use the pinned Node version, JDK 21 and Android Build Tools 36.0.0 for R8, or macOS with Xcode for Apple reports. Provide ZIP tools for compressed archives. Set `MOBILE_MANIFEST_SHA256` to the independently retained receipt digest. Use absolute paths outside the checkout and an empty output directory per invocation.

```sh
node apps/web/scripts/mobile-diagnostics.mjs android seeker "$BUILD_EVIDENCE" "$OUTPUT" "$LOGCAT_GZ"
node apps/web/scripts/mobile-diagnostics.mjs ios provider "$BUILD_EVIDENCE" "$OUTPUT" "$INCIDENT_IPS"
node apps/web/scripts/mobile-diagnostics.mjs web seeker "$BUILD_EVIDENCE" "$OUTPUT" "$BROWSER_LOG"
```

Use one command per installation. The result is `diagnostics.md`. A malformed archive or build mismatch fails the command. Do not retry with a nearby release's symbols. Plain logs, gzip and ZIP are supported. Input limits are 32 records/files per batch, 8 MiB per file, 16 MiB per gzip expansion and 32 MiB total decoded. The parser reads the last 2 MiB of each log window and ignores lines over 2,048 characters. Provide a focused window around the crash. Supply Apple JSON reports as `.ips` or `.ips.gz`, or a legacy crash log with a binary image list. JS frames require an exact hashed asset filename with a line and column. Unknown and third-party frames can stay unresolved.

For a separate production website, build to a fresh **private** staging directory using `pnpm --filter @homeservicemarketplace/web build --outDir "$STAGING" --sourcemap hidden`. Before deploying, set `MOBILE_EVIDENCE_DIR` to a separate private folder and run `node apps/web/scripts/web-diagnostics.mjs seeker "$STAGING"` with the original CI identity. Select the corresponding role for each role-specific build. The command keeps only symbol metadata, removes generated maps from staging and checks the public payload. Send only app-specific browser logs to replay. Set `HSM_WEB_ORIGIN` to the exact HTTPS website origin to preserve its hashed JS frame coordinates while redacting the URLs. Use the [review gate](store-review/sprint-5.md) before approving public rollout.
