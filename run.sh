#!/usr/bin/env bash
# Everyday commands for GDC Lens. Usage: bash run.sh <command>
set -euo pipefail
cd "$(dirname "$0")"

web()  { (cd web && "$@"); }
setup() { web npm ci; python3 -m pip install -q -e ".[dev]"; }
deps()  { [ -d web/node_modules ] || web npm ci; }
unit()  { deps; web npm test; }
py()    { python3 -c 'import pytest' 2>/dev/null || python3 -m pip install -q -e ".[dev]"; python3 -m pytest -q; }
e2e()   {
  deps; web npm run build
  web npm install --no-save playwright axe-core
  web npx playwright install --with-deps chromium
  web node tests/e2e.mjs
}

case "${1:-help}" in
  setup) setup ;;
  dev)   deps; web npm run dev -- --host ;;
  build) deps; web npm run build ;;
  preview) deps; web npm run build; web npm run preview -- --host ;;
  test)  unit; py ;;
  e2e)   e2e ;;
  ship)
    msg="${2:?Give a message: bash run.sh ship \"what changed\"}"
    unit; web npm run build; py
    git add -A
    git commit -m "$msg"
    git pull --rebase origin "$(git branch --show-current)"
    git push origin HEAD ;;
  status) git status -sb; git log --oneline -5 ;;
  *) echo "Commands: setup | dev | build | preview | test | e2e | ship \"message\" | status" ;;
esac
