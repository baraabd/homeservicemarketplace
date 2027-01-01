# Bamrak image delivery to Coolify

The five application images are built on GitHub-hosted Linux x86-64 runners. The server only pulls images and runs the existing Compose services. PostgreSQL, Redis and ClamAV are upstream images. All eleven service references in the generated release include a digest.

## Cut over once

1. Recover server connectivity and confirm Docker, existing data and both resources are healthy. Record the current image IDs, Compose revision, volume names and domains. Run `backup now` and `backup drill` **inside the existing backup container**. Check off-host recovery separately. A local backup shares the server's failure domain.
2. **Before merging**, switch off Auto Deploy for both existing Coolify applications on `develop`. Stop any queued source deployments. Preserve their UUIDs, volume bindings, secrets and domains. Source Compose files are templates with required digest inputs. Running them directly on `develop` without these inputs fails closed.
3. Review the read-only PR test, then merge with a merge commit into `develop`. The [Bamrak images workflow](https://github.com/baraabd/homeservicemarketplace/actions/workflows/bamrak-images.yml) starts after CI completes successfully for the current push. It rechecks release evidence and CodeQL before publishing and before updating `deploy/bamrak`. A manual run on the current `develop` retries the same gates. Retain the successful artifact and note its source SHA and deployment commit. Branch rules must allow the release job to append to `deploy/bamrak`. Keep source branch protections intact.
4. Configure [registry access](https://coolify.io/docs/applications/builds/docker-registries) on the existing server using the same Docker user as Coolify. For private images use `ghcr.io`, a dedicated account granted read access to these five packages and a [classic token with only read:packages](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry). Use the Coolify registry form or an interactive `docker login ghcr.io -u USERNAME` prompt on the host. Never put the token in this repo, Compose, application variables or shell history. Keep all five application packages private. Provision each name in advance using an empty image, set its visibility to Private and verify access from the deployment host before uploading application layers. The publisher checks the anonymous pull token response for each name before any push and after authenticated digest readback. It requires HTTP 401 with one UNAUTHORIZED error stating `authentication required` and no token. A missing name can yield 403 DENIED and stops publication, as does a public package or an inconclusive response. Never make a package public to work around a failed pull. Repository readers can see release digests and provenance, which grant no registry access.
5. On the host, use the release artifact's `release.json` to prefetch the exact images. Run from the directory containing the reviewed file. Check free disk before pulling. A failed pull leaves the running stack untouched.

   ```bash
   set -euo pipefail
   df -h /var/lib/docker
   jq -er '.images | to_entries[] | .value' release.json | while IFS= read -r image; do
     docker pull "$image"
   done
   ```

6. In **Git Source**, switch both existing resources to `deploy/bamrak`. Keep Docker Compose mode, base directory `/`, and the mappings below. Leave automatic source deployments disabled. Check that the selected branch tip still matches the reviewed release before each rollout. If it changed, select the reviewed commit explicitly or pause. Do not mix releases.

| Existing resource | Compose path | Destination |
| --- | --- | --- |
| bamrak-api-trial | /compose.hetzner-trial.yaml | api on port 4000 |
| bamrak-web-trial | /compose.hetzner-web.yaml | web on port 8080 |

7. Deploy the API resource first. Check successful TLS initialization, roles, migrations and grants, then API readiness with both PostgreSQL and Redis up. Stop on any failure. Deploy the web resource next. Confirm no BuildKit step compiled sources on the host. Coolify owns startup and the reverse proxy. Keep runtime secrets in Coolify.
8. From a trusted checkout of the matching source run `node infra/bamrak/release/verify-live.cjs FULL_SOURCE_SHA`. Use the source SHA in `release.json`, which differs from the deployment commit. This checks both public builds, readiness, the served CSP, unauthenticated access and CORS. Also check the scanner, backup health and representative user journeys. A green build alone cannot establish live health.

## Release and recovery

- Use GitHub's **Create a merge commit** option for every production-bound PR into `develop`; do not squash or rebase. GitHub may publish its independent CodeQL security result only on a PR head. `cd-evidence.mjs` accepts this result for the merged source only when the two-parent merge, associated merged PR, exact reviewed tree, successful push checks and official CodeQL evidence all validate. A successful Actions CodeQL job alone is insufficient.
- If a squash or rebase has already reached `develop` and the release gate reports missing security evidence, leave the running release and `deploy/bamrak` intact. If the official security result for that exact push is not available, submit a follow-up PR on the current `develop`, get fresh successful PR checks including the independent CodeQL result, then merge with a merge commit. Wait for the new push checks and the normal image release workflow. Do not edit the evidence checks, forge a deployment commit, force-push, or expose private packages to unblock a release.

- PRs affecting this pipeline build all five local images and run isolated disposable services with synthetic credentials. Signature downloads and third-party messaging are excluded. The real release job repeats the build and smoke, pushes those same images with unique run tags and checks them by digest. GitHub signs provenance for each first-party digest. All five verifications must pass before both Compose files and `release.json` advance in one Git commit. Publication has no access to the Coolify control plane.
- Protect `deploy/bamrak` against unauthorized updates, deletions and force pushes. Keep at least the running and last known good packages available. Git retains their exact identities. Only the successful deployment branch update makes a candidate eligible. A failed push can leave unreferenced package versions.
- For recovery, stop rollout, inspect logs and determine whether the previous API is compatible with the current database. For compatible releases choose the last known good deployment commit in both resources, ensure all digests still pull and repeat the health checks. If selecting a commit is unavailable, create a temporary branch from that deployment commit and point both resources to it. Verify the last known good source SHA. Never revert a database schema by guessing, delete volumes or recreate resources. If migrations are incompatible, keep writes paused and follow the tested database recovery or forward-fix plan.
- For a failed first cutover keep the recorded pre-cutover images and configuration available. Restore those existing images only after checking migration compatibility. Do not resume source builds on the small host.
