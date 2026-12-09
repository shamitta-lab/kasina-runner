#!/bin/bash
# Double-click to start the Kasina Session Runner (Mac).
cd "$(dirname "$0")"
if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 isn't installed. Install it from python.org, then double-click this file again."
  read -r -p "Press Enter to close."; exit 1
fi
if [ ! -d .venv ]; then
  echo "First run: setting things up (takes a minute)..."
  python3 -m venv .venv || { read -r -p "Could not create the Python environment. Press Enter to close."; exit 1; }
fi
if ! ./.venv/bin/python -c "import pylsl" >/dev/null 2>&1; then
  ./.venv/bin/python -m pip install --quiet --upgrade pip
  ./.venv/bin/python -m pip install --quiet pylsl
fi
./.venv/bin/python helper.py
read -r -p "The helper stopped. Press Enter to close."
