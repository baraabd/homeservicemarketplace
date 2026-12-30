#!/usr/bin/env bash
# Run identically for read-only PR validation and trusted publication.
set -euo pipefail
export SOURCE_SHA=${1:?Full Git SHA is required}
[[ $SOURCE_SHA =~ ^[0-9a-f]{40}$ && $SOURCE_SHA == "$(git rev-parse HEAD)" ]]
root=infra/bamrak/release
python3 -c 'import yaml'
python3 -B -m unittest discover -s "$root" -p 'test_*.py' -v
export BUILDX_NO_DEFAULT_ATTESTATIONS=1
# One linked build graph. No registry access for private images and no
# credentials passed into build contexts. Keep the candidate in the local store.
docker buildx bake -f "$root/docker-bake.hcl" --print | python3 -B "$root/release.py" plan "$SOURCE_SHA"
docker buildx bake -f "$root/docker-bake.hcl" --load --pull
docker pull postgres:16-alpine
docker pull redis:7-alpine
bash "$root/smoke.sh" "$SOURCE_SHA"
