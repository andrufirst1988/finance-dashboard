#!/bin/sh
# Starts PocketBase. Used by the Dockerfile (Render) but also works locally.
set -e
cd "$(dirname "$0")"

# Optional: create/update the admin (superuser) account from environment variables,
# so you never need shell access on the server. Set both in the Render dashboard.
if [ -n "$PB_ADMIN_EMAIL" ] && [ -n "$PB_ADMIN_PASSWORD" ]; then
  ./pocketbase superuser upsert "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD" --dir ./pb_data
fi

# Render provides $PORT; fall back to 8080 elsewhere.
exec ./pocketbase serve --http="0.0.0.0:${PORT:-8080}" --dir ./pb_data
