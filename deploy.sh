#!/bin/bash
# Deploy Pip to Fly.io Sprites.
# Run this from your own machine or any host with your Fly.io account.
# It does nothing that needs an account until the flyctl check passes.
# If a CLI flag differs at deploy time, see the manual fallback at the end.
set -euo pipefail

SPRITE="pip-cell"
SERVICE="pip"
PORT="${PORT:-8080}"

echo "Step 1: check flyctl login"
if ! flyctl auth whoami; then
  echo "FAIL: flyctl is not logged in. Run flyctl auth login first, then run this script again."
  exit 1
fi
echo "flyctl login OK"

echo "Step 2: check sprite CLI"
if ! command -v sprite >/dev/null 2>&1; then
  echo "sprite CLI missing. Installing it now."
  curl -fsSL https://sprites.dev/install.sh | sh
fi
if ! command -v sprite-env >/dev/null 2>&1; then
  echo "NOTE: sprite-env was not found after the sprite CLI install."
  echo "Check the install output above. The service register step below needs sprite-env."
fi
sprite --version || true

echo "Step 3: create sprite $SPRITE"
# Creates the cell. If it already exists this step reports that and continues.
sprite create "$SPRITE" || echo "Sprite $SPRITE may already exist. Continuing."

echo "Step 4: upload the project into $SPRITE"
# Uploads this directory into the sprite. Run from the project root.
sprite upload "$SPRITE" . || sprite push "$SPRITE" . || {
  echo "FAIL: no known upload command worked."
  echo "See the manual fallback at the end of this script."
  exit 1
}

echo "Step 5: register the pip service"
sprite-env services create pip --cmd node --args server.js --http-port 8080 || {
  echo "FAIL: service register failed. See the manual fallback at the end of this script."
  exit 1
}

echo "Step 6: make the URL public"
sprite-env services expose pip --public || sprite expose "$SPRITE" --public || {
  echo "NOTE: could not confirm the public URL from the CLI."
  echo "Open the Sprites dashboard, find sprite $SPRITE, and make the pip service public there."
}

echo "Step 7: verify the live service"
echo "Find the public URL in the dashboard, then run:"
echo "  curl <public URL>/api/health"
echo "It should answer ok true and mode live."

echo "Deploy script finished. Verify with DEPLOY.md before you call it done."

# Manual fallback, if any CLI flag above differs at deploy time:
#
# 1. Log in: flyctl auth login
# 2. Install the sprite CLI: curl -fsSL https://sprites.dev/install.sh | sh
# 3. Create the sprite from the dashboard or with: sprite create pip-cell
# 4. Upload this project folder into the sprite from the dashboard file view,
#    or with the upload command the sprite CLI prints in sprite --help.
# 5. In the sprite, register the service with the dashboard service form,
#    or with: sprite-env services create pip --cmd node --args server.js --http-port 8080
#    If sprite-env rejects --args, try: sprite-env services create pip --cmd "node server.js" --http-port 8080
#    If it rejects --http-port, use the dashboard service form and set the HTTP port to 8080 there.
# 6. Make the service public from the dashboard service page.
# 7. Set the env vars listed in DEPLOY.md in the dashboard service env form.
# 8. Verify: curl <public URL>/api/health and curl <public URL>/api/state
