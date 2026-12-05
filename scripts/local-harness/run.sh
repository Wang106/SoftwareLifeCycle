#!/usr/bin/env bash
# Local-only harness for the application-release creation form.
#
# Everything is loopback + https, because the app's own session and OIDC settings
# reject http origins. Nothing here talks to a real environment: the OIDC provider
# is a stub, the database is a local scratch cluster, and the demo rows are synthetic.
#
#   ./run.sh bootstrap   # certs, session key, database, migrations, demo + identity rows
#   ./run.sh up          # start OIDC stub, API, web (foreground logs under .state/logs)
#   ./run.sh down        # stop all three
#   ./run.sh status      # print the three health endpoints
#   ./run.sh walk        # headless end-to-end walk, writes .state/shots and .state/walk.log
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STATE="${HARNESS_STATE_DIR:-$HERE/.state}"
LOGS="$STATE/logs"
PKI="$STATE/pki"
mkdir -p "$LOGS" "$PKI"

API_PORT="${HARNESS_API_PORT:-8443}"
WEB_PORT="${HARNESS_WEB_PORT:-3000}"
OIDC_PORT="${HARNESS_OIDC_PORT:-9443}"
API_ORIGIN="https://127.0.0.1:$API_PORT"
WEB_ORIGIN="https://localhost:$WEB_PORT"
OIDC_ORIGIN="https://127.0.0.1:$OIDC_PORT"
DB_URL="${HARNESS_DATABASE_URL:-postgresql+psycopg://slc:slc_dev_password@127.0.0.1:5432/software_lifecycle}"

need() { command -v "$1" >/dev/null || { echo "missing $1" >&2; exit 1; }; }

bootstrap_certs() {
  if [ -f "$PKI/chain.pem" ] && [ -f "$PKI/server.key" ]; then
    echo "certs: reuse $PKI"
    return
  fi
  need openssl
  echo "certs: creating a throwaway CA and a server certificate for localhost + 127.0.0.1"
  openssl req -x509 -newkey rsa:2048 -keyout "$PKI/ca.key" -out "$PKI/ca.crt" -days 30 -nodes \
    -subj "/CN=SoftwareLifeCycle local harness CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
  openssl req -newkey rsa:2048 -keyout "$PKI/server.key" -out "$PKI/server.csr" -nodes \
    -subj "/CN=127.0.0.1" 2>/dev/null
  printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' \
    > "$PKI/ext.cnf"
  openssl x509 -req -in "$PKI/server.csr" -CA "$PKI/ca.crt" -CAkey "$PKI/ca.key" -CAcreateserial \
    -out "$PKI/server.crt" -days 30 -extfile "$PKI/ext.cnf" 2>/dev/null
  cat "$PKI/server.crt" "$PKI/ca.crt" > "$PKI/chain.pem"
  chmod 600 "$PKI/ca.key" "$PKI/server.key"
}

bootstrap_key() {
  if [ ! -f "$STATE/session.key" ]; then
    need openssl
    openssl rand -base64 32 | tr '+/' '-_' | tr -d '\n=' > "$STATE/session.key"
    echo "session key: generated"
  else
    echo "session key: reuse"
  fi
}

bootstrap_db() {
  echo "database: migrate + seed (needs a reachable PostgreSQL; see README)"
  ( cd "$ROOT/backend" && DATABASE_URL="$DB_URL" PYTHONPATH="$HERE/_shim" \
      python3 -m alembic upgrade head )
  ( cd "$ROOT/backend" && DATABASE_URL="$DB_URL" PYTHONPATH="$HERE/_shim" \
      python3 -m app.seed )
  ( cd "$ROOT/backend" && DATABASE_URL="$DB_URL" PYTHONPATH="$HERE/_shim" \
      python3 -m app.seed_release_demo --sample-only )
  ( cd "$ROOT/backend" && DATABASE_URL="$DB_URL" PYTHONPATH="$HERE/_shim" \
      HARNESS_ISSUER="$OIDC_ORIGIN" python3 "$HERE/seed_identity.py" )
}

start_oidc() {
  echo "oidc: $OIDC_ORIGIN"
  HARNESS_STATE_DIR="$STATE" OIDC_STUB_PORT="$OIDC_PORT" \
    nohup python3 "$HERE/oidc_stub.py" > "$LOGS/oidc.log" 2>&1 &
}

start_api() {
  echo "api:  $API_ORIGIN"
  ( cd "$ROOT/backend" && \
    DATABASE_URL="$DB_URL" AUTH_MODE=oidc \
    OIDC_ISSUER_URL="$OIDC_ORIGIN" OIDC_AUDIENCE=slc-local-api \
    OIDC_JWKS_URL="$OIDC_ORIGIN/jwks" READ_ONLY_MODE=false SEED_ON_STARTUP=false \
    ADMIN_OPERATOR_ENABLED=false CORS_ORIGINS="$WEB_ORIGIN" \
    SSL_CERT_FILE="$PKI/ca.crt" PYTHONPATH="$HERE/_shim" \
    nohup python3 -m uvicorn app.main:app --host 127.0.0.1 --port "$API_PORT" \
      --ssl-keyfile "$PKI/server.key" --ssl-certfile "$PKI/chain.pem" \
      > "$LOGS/api.log" 2>&1 & )
}

start_web() {
  echo "web:  $WEB_ORIGIN"
  # The Next server fetches the API over TLS. NODE_EXTRA_CA_CERTS alone does not
  # reach its bundled fetch, so the CA must also be trusted by OpenSSL.
  ( cd "$ROOT/frontend" && \
    API_BASE_URL="$API_ORIGIN" \
    BROWSER_SESSION_MODE=encrypted BROWSER_SESSION_ORIGIN="$WEB_ORIGIN" \
    BROWSER_SESSION_KEY="$(cat "$STATE/session.key")" \
    BROWSER_OIDC_MODE=code OIDC_ISSUER_URL="$OIDC_ORIGIN" OIDC_AUDIENCE=slc-local-api \
    OIDC_CLIENT_ID=slc-local-web OIDC_AUTHORIZATION_URL="$OIDC_ORIGIN/authorize" \
    OIDC_TOKEN_URL="$OIDC_ORIGIN/token" OIDC_JWKS_URL="$OIDC_ORIGIN/jwks" \
    OIDC_SCOPE=openid OIDC_CLIENT_AUTH=none \
    APPLICATION_RELEASE_CREATION_MODE=enabled \
    APPLICATION_RELEASE_CREATION_APPROVED_API_BASE_URL="$API_ORIGIN" \
    APPLICATION_RELEASE_CREATION_APPROVED_APP_ORIGIN="$WEB_ORIGIN" \
    NODE_EXTRA_CA_CERTS="$PKI/ca.crt" NODE_OPTIONS=--use-openssl-ca \
    SSL_CERT_FILE="$PKI/chain.pem" \
    NEXT_TELEMETRY_DISABLED=1 \
    nohup npx next dev -p "$WEB_PORT" --experimental-https \
      --experimental-https-key "$PKI/server.key" --experimental-https-cert "$PKI/chain.pem" \
      > "$LOGS/web.log" 2>&1 & )
}

stop_all() {
  pkill -f "oidc_stub.py" 2>/dev/null || true
  pkill -f "uvicorn app.main:app" 2>/dev/null || true
  pkill -f "next dev -p $WEB_PORT" 2>/dev/null || true
  echo "stopped"
}

status_all() {
  curl -s --cacert "$PKI/ca.crt" "$API_ORIGIN/health/ready" || echo "api: down"
  echo
  curl -sk -o /dev/null -w "web: %{http_code}\n" "$WEB_ORIGIN/releases/application/new" || echo "web: down"
  curl -s --cacert "$PKI/ca.crt" -o /dev/null -w "oidc: %{http_code}\n" "$OIDC_ORIGIN/jwks" || echo "oidc: down"
}

case "${1:-up}" in
  bootstrap) bootstrap_certs; bootstrap_key; bootstrap_db ;;
  up) bootstrap_certs; bootstrap_key; start_oidc; sleep 2; start_api; sleep 8; start_web; sleep 12; status_all ;;
  down) stop_all ;;
  status) status_all ;;
  walk)
    HARNESS_WEB_ORIGIN="$WEB_ORIGIN" PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$STATE/pw-browsers}" \
      node "$HERE/walk.cjs"
    ;;
  *) echo "usage: $0 {bootstrap|up|down|status|walk}" >&2; exit 2 ;;
esac
