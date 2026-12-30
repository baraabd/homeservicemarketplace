#!/usr/bin/env bash
# Exercise the exact candidate images before any registry login. Run at repo root.
set -euo pipefail
sha=${1:-}
[[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a full source SHA" >&2; exit 2; }
for name in api migrate tlsinit backup web; do
  revision=$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "bamrak-$name:$sha")
  [[ $revision == "$sha" ]] || { echo "Wrong $name image revision" >&2; exit 1; }
done

umask 077
work=$(mktemp -d)
# The unique project owns all disposable volumes. Ignore developer .env and
# host credentials, including any SMTP, WhatsApp and offsite backup settings.
project="bamrak-smoke-$(openssl rand -hex 8)"
dc=(env -i "PATH=$PATH" "HOME=$HOME" docker compose --env-file "$work/ci.env" -p "$project" -f "$work/compose.yaml")
cleanup() {
  local status=$?
  if [[ -s $work/compose.yaml ]]; then
    if (( status != 0 )); then
      "${dc[@]}" ps -a || true
      "${dc[@]}" logs --tail 50 tlsinit pg redis roles migrate grants api web || true
    fi
    "${dc[@]}" down -v --remove-orphans || status=1
  fi
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

# Keep the deployed service graph, including TLS, roles, migrations and grants.
# The separate ClamAV update process requires internet and has its own tests.
python3 - "$sha" "$work" <<'PY'
import base64, secrets, sys
from pathlib import Path
import yaml

sha, work = sys.argv[1], Path(sys.argv[2])
stack = yaml.safe_load(Path("compose.hetzner-trial.yaml").read_text())
services = stack["services"]
services.update(yaml.safe_load(Path("compose.hetzner-web.yaml").read_text())["services"])
for name in ("api", "migrate", "tlsinit", "backup", "web"):
    services[name]["image"] = f"bamrak-{name}:{sha}"
    services[name]["pull_policy"] = "never"
for name, service in services.items():
    service.pop("exclude_from_hc", None)
    if "build" in service or "ports" in service or "network_mode" in service:
        raise ValueError(f"Unexpected build or host access in {name}")
if any(stack["volumes"].values()):
    raise ValueError("Smoke requires project-scoped volumes")
stack["networks"] = {name: {"internal": True} for name in stack["networks"]}
with (work / "ci.env").open("w") as env:
    for key in ("ADMIN", "MIG", "APIROLE", "REDIS", "JWT", "MEDIA", "TRACKINGCONTACT", "TRACKINGRECOVERY", "BACKUPS"):
        print(f"SERVICE_PASSWORD_64_{key}={secrets.token_hex(32)}", file=env)
    print("SERVICE_REALBASE64_32_MAIL=" + base64.b64encode(secrets.token_bytes(32)).decode(), file=env)
    print("BAMRAK_SMTP_HOST=relay.invalid\nBAMRAK_SMTP_FROM=smoke@example.invalid", file=env)
(work / "compose.yaml").write_text(yaml.safe_dump(stack, sort_keys=False))
PY

"${dc[@]}" config --quiet
"${dc[@]}" up --no-build -d api web
# No host ports. Probe over the isolated Compose network from the API image.
"${dc[@]}" exec -T api node --input-type=module - "$sha" <<'JS'
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
// Exercise the operator entry point shipped in the API runner. Only parse
// synthetic arguments here. Neither a grant nor a database lookup is needed.
const operator = createRequire(import.meta.url)(
  './node_modules/@homeservicemarketplace/database/dist/initial-operator-grant.js',
);
const preview = ['--email', 'operator@example.invalid'];
assert.equal(typeof operator.grantInitialOperator, 'function');
assert.deepEqual(operator.parseInitialOperatorArgs(preview, {}), { email: preview[1], apply: false });
assert.throws(
  () => operator.parseInitialOperatorArgs([...preview, '--apply', '--confirm-user-id', 'fixture'], {}),
  /explicit operator approval/,
);
const sha = process.argv[2];
async function probe(url, status = 200) {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'error' });
      assert.equal(result.status, status, url);
      return result;
    } catch (error) {
      if (attempt === 30) throw error;
      await sleep(2000);
    }
  }
}
const live = await (await probe('http://127.0.0.1:4000/health/live')).json();
assert.equal(live.status, 'ok');
assert.equal(live.sourceSha, sha);
const ready = await (await probe('http://127.0.0.1:4000/health/ready')).json();
assert.equal(ready.ready, true);
for (const name of ['postgres', 'redis'])
  assert.ok(ready.dependencies.some(dep => dep.name === name && dep.status === 'up'), name);
await probe('http://web:8080/health/live', 204);
const web = await (await probe('http://web:8080/build-info.json')).json();
assert.equal(web.sourceSha, sha);
assert.equal(web.apiUrl, 'https://api.bamrak.com');
assert.match(await (await probe('http://web:8080/')).text(), /<script[^>]+src=/i);
JS

# Exercise real dump credentials and shared-volume ownership without scheduling
# a backup or contacting an external object store.
# Evaluate id inside the backup container, never in the runner shell.
# shellcheck disable=SC2016
"${dc[@]}" run --rm --no-deps -T --entrypoint sh backup -ec '
  test "$(id -u)" = 100
  test -r /source/restricted && test -r /source/media && test -w /store || exit 1
  restic version
  pg_dump --format=custom --file=/tmp/smoke.dump
  pg_restore --exit-on-error --file=/dev/null /tmp/smoke.dump
'
echo "PASS BAmrak images, TLS migrations, readiness, web and backup for $sha"
