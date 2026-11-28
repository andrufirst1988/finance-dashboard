#!/bin/sh
# Start PocketBase: serves the dashboard and the database API.
#   Dashboard:   http://127.0.0.1:8090
#   Admin panel: http://127.0.0.1:8090/_/
cd "$(dirname "$0")"
exec ./pocketbase serve --http=127.0.0.1:8090
