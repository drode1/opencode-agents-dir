#!/usr/bin/env bash
set -euo pipefail

ROOT=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
node "$ROOT/.deploy/version-check.mjs" "$ROOT/.version-bump.json"
