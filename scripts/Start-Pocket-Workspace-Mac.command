#!/bin/bash
set -eu
ROOT="$(cd -- "$(dirname -- "$0")" && pwd -P)"
exec /bin/bash "$ROOT/Start Pocket Personal Mac.command" --workspace
