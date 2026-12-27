#!/bin/bash
# Takes Earworms' own score library (what a score is, every edit, how it sounds, where things are on the engraving), so that Pi,
# the page and this plugin's views all do the same to a song. `test/engine.test.ts` fails while the copy is an old one.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
from="${EARWORMS_DIR:-$here/../earworms}/web"
for file in edit placement play; do cp "$from/$file.js" "$here/engine/$file.js"; done
