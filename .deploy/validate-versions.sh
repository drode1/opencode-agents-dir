#!/usr/bin/env bash
set -euo pipefail

ROOT=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
CONFIG="$ROOT/.version-bump.json"

exec python3 "$ROOT/.deploy/version-manifest.py" check "$ROOT" "$CONFIG" "${GITHUB_REF_NAME:-${CI_COMMIT_TAG:-}}"
