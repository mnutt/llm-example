#!/bin/bash
set -euo pipefail

apt-get update
apt-get install -y ca-certificates curl gnupg

curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt-get install -y nodejs
