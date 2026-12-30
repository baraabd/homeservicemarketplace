#!/usr/bin/env bash
# A separate, linear release branch contains no application sources, workflows
# or credentials. All images become eligible together, after attestation.
set -euo pipefail
directory=${1:?Release directory required}
[[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ && $GITHUB_SHA == "$(git rev-parse HEAD)" ]]
[[ $(jq -er .sourceSha "$directory/release.json") == "$GITHUB_SHA" ]]
branch=refs/heads/deploy/bamrak
parent=$(git ls-remote --refs origin "$branch" | cut -f1)
parents=()
if [[ -n $parent ]]; then
  git fetch --no-tags --depth=1 origin "$branch"
  [[ $(git rev-parse FETCH_HEAD) == "$parent" ]]
  parents=(-p "$parent")
fi
tree=$(
  for file in compose.hetzner-trial.yaml compose.hetzner-web.yaml release.json; do
    printf '100644 blob %s\t%s\n' "$(git hash-object -w "$directory/$file")" "$file"
  done | git mktree
)
if [[ -n $parent && $(git rev-parse "$parent^{tree}") == "$tree" ]]; then
  echo "This bundle is already current"
  exit 0
fi
commit=$(git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit-tree "$tree" "${parents[@]}" -m "Bamrak release $GITHUB_SHA")
[[ $(git ls-remote --exit-code origin refs/heads/develop | cut -f1) == "$GITHUB_SHA" ]] ||
  { echo 'develop moved, refusing stale release' >&2; exit 1; }
# A concurrent change is a non-fast-forward and must never be overwritten.
git push origin "$commit:$branch"
echo "Prepared deploy/bamrak at $commit (previous: ${parent:-none})" | tee -a "$GITHUB_STEP_SUMMARY"
