#!/usr/bin/env bash
# Authenticated only after smoke tests. Never rebuild between test and push.
set -euo pipefail
[[ $GITHUB_SHA =~ ^[a-f0-9]{40}$ && $GITHUB_SHA == "$(git rev-parse HEAD)" ]]
[[ $GITHUB_RUN_ID =~ ^[0-9]+$ && $GITHUB_RUN_ATTEMPT =~ ^[0-9]+$ ]]
[[ $GITHUB_REPOSITORY == baraabd/homeservicemarketplace && $GITHUB_REF == refs/heads/develop ]]
umask 077
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
printf '%s' "$REGISTRY_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
unset REGISTRY_TOKEN
services=(api migrate tlsinit backup web)
# Only publish into pre-provisioned private packages. GHCR can return
# 403 DENIED for a missing name, which gives no assurance on first push.
require_private() {
  local service status response="$DOCKER_CONFIG/anonymous.json"
  for service in "${services[@]}"; do
    status=$(curl -q --silent --show-error --max-time 15 --retry 2 \
      --output "$response" --write-out '%{http_code}' \
      "https://ghcr.io/token?service=ghcr.io&scope=repository:baraabd/bamrak-$service:pull")
    if [[ $status != 401 ]] || ! jq -es '
      length == 1 and (.[0] |
        keys == ["errors"] and
        (.errors | type == "array" and length == 1 and
          .[0].code == "UNAUTHORIZED" and .[0].message == "authentication required"))
    ' "$response" >/dev/null; then
      echo "Cannot confirm anonymous pull is denied for bamrak-$service. Stopping." >&2
      exit 1
    fi
  done
}
require_private
digests='{}'
remember() {
  [[ $2 =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "Invalid $1 digest" >&2; exit 1; }
  digests=$(jq -c --arg service "$1" --arg digest "$2" '.[$service]=$digest' <<<"$digests")
}
# Freeze the exact upstream images used for the real database and Redis tests.
for tag in postgres:16-alpine redis:7-alpine; do
  ref=$(docker image inspect --format '{{index .RepoDigests 0}}' "$tag")
  [[ $ref == "${tag%:*}@"* || $ref == "docker.io/library/${tag%:*}@"* ]]
  remember "${tag%:*}" "${ref##*@}"
done
for service in "${services[@]}"; do
  local_image="bamrak-$service:$GITHUB_SHA"
  repo="ghcr.io/baraabd/bamrak-$service"
  tag="$repo:sha-$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  tested=$(docker image inspect --format '{{.Id}}' "$local_image")
  docker tag "$local_image" "$tag"
  docker push "$tag" | tee "$DOCKER_CONFIG/push.log"
  digest=$(awk '/digest: sha256:/ {print $3}' "$DOCKER_CONFIG/push.log")
  remember "$service" "$digest"
  # Read back by digest. A moved tag cannot substitute another image.
  docker pull "$repo@$digest"
  [[ $(docker image inspect --format '{{.Id}}' "$repo@$digest") == "$tested" ]]
done
require_private
printf 'digests=%s\n' "$digests" >> "$GITHUB_OUTPUT"
