#!/usr/bin/env bash
# Runs on main after Validate. A new version in package.json gets a tag on the checked commit and a Forgejo release.
# When the version already has a tag on another commit, there is nothing to release.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${GITHUB_SHA:?}" "${GITHUB_SERVER_URL:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_TOKEN:?}"

[[ $(git rev-parse HEAD) == "$GITHUB_SHA" ]] || { echo 'HEAD is not the checked commit' >&2; exit 1; }
version=$(node -p 'require("./package.json").version')
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Expected X.Y.Z, got $version" >&2; exit 1; }
tag="v$version"

# For an annotated tag the last line names its commit, not the tag object.
tagged=$(git ls-remote --tags origin "refs/tags/$tag" "refs/tags/$tag^{}" | sort -k2 | tail -n 1 | cut -f1)
if [[ -z $tagged ]]; then
  if [[ $(git ls-remote origin refs/heads/main | cut -f1) != "$GITHUB_SHA" ]]; then
    echo 'A newer commit is on main: it releases the version itself'
    exit 0
  fi
  # GitHub skips its own check for tags from this tagger.
  git -c user.name='forgejo-actions[bot]' -c user.email='forgejo-actions[bot]@users.noreply.local' \
    tag -a "$tag" -m "Релиз $tag" "$GITHUB_SHA"
  git push origin "refs/tags/$tag"
elif [[ $tagged != "$GITHUB_SHA" ]]; then
  echo "$tag is already released: raise the version to release this commit"
  exit 0
fi

api="${GITHUB_SERVER_URL%/}/api/v1/repos/$GITHUB_REPOSITORY/releases"
auth="Authorization: token $GITHUB_TOKEN"
code=$(curl -sS -o /dev/null -w '%{http_code}' --header "$auth" "$api/tags/$tag")
case $code in
  200) echo "Forgejo Release already exists: $tag"; exit 0 ;;
  404) ;;
  *) echo "Cannot read Forgejo Release $tag: HTTP $code" >&2; exit 1 ;;
esac
payload=$(TAG="$tag" node -e '
  const tag = process.env.TAG
  const sections = require("fs").readFileSync("CHANGELOG.md", "utf8").split(/^## /m)
  const own = sections.find((text) => /^\[?([^\]\s]+)/.exec(text)?.[1] === tag.slice(1))
  const body = own?.slice(own.indexOf("\n")).trim() || `Release ${tag}`
  process.stdout.write(JSON.stringify({ tag_name: tag, name: tag, body, draft: false, prerelease: false }))
')
curl -fsS -o /dev/null --request POST --header "$auth" --header 'Content-Type: application/json' --data "$payload" "$api"
echo "Created Forgejo Release: $tag"
