#!/bin/bash
# Runs the tests on a copy of the sources, beside a link to node_modules. Pi Roam 1.12's plugin build refuses a built-in's
# contract (`/v1/sessions`, `/v1/worker/harness`) when the Pi Roam running it lies inside the plugin's own node_modules, as
# the tests' does; a Pi that installed the plugin runs from elsewhere and has no such trouble.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
export EARWORMS_DIR="${EARWORMS_DIR:-$here/../earworms}"
copy="$(mktemp -d)/earworms-roam"
trap 'rm -rf "$(dirname "$copy")"' EXIT
mkdir "$copy"
rsync -a --exclude node_modules --exclude .git "$here/" "$copy/"
ln -s "$here/node_modules" "$copy/node_modules"
cd "$copy"
run=(node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register)
if [ "${1:-}" = page ]; then
	"${run[@]}" --import ./test/page-engine.ts --test --test-timeout=120000 --test-force-exit "test/*.test.tsx"
else
	"${run[@]}" --test --test-timeout="${TEST_MS:-120000}" "${1:-test/*.test.ts}"
fi
