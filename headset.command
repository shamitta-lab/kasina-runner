#!/bin/bash
# Double-click to connect the Unicorn BCI Core-8 and stream it to LSL (Mac).
cd "$(dirname "$0")"
PY=""
for c in python3.13 python3.12 python3.11 python3.10 /opt/homebrew/bin/python3 /usr/local/bin/python3 python3; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)' 2>/dev/null; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo "The headset software needs Python 3.10 or newer."
  echo "Install Python 3.12 from https://www.python.org/downloads/ then double-click this file again."
  read -r -p "Press Enter to close."; exit 1
fi
if [ ! -d .venv-headset ]; then
  echo "First run: installing the g.tec headset software (takes a few minutes)..."
  "$PY" -m venv .venv-headset || { read -r -p "Could not create the Python environment. Press Enter to close."; exit 1; }
fi
if ! ./.venv-headset/bin/python -c "import gpype, pylsl" >/dev/null 2>&1; then
  ./.venv-headset/bin/python -m pip install --quiet --upgrade pip
  ./.venv-headset/bin/python -m pip install --quiet "gpype[devices,lsl,gui]" pylsl || { read -r -p "Install failed. Press Enter to close."; exit 1; }
fi
./.venv-headset/bin/python headset.py "$@"
read -r -p "The headset window closed. Press Enter to close this window."
