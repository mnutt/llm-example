#!/bin/bash
set -euo pipefail
cd /opt/app
exec node src/server.js
