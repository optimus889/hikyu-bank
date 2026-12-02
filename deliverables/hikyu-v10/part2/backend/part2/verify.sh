#!/usr/bin/env bash
# Run only with the dedicated synthetic installation started.
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 backend/part2/deploy.py health
export NODE_PATH="$PWD/backend/v7/tests/node_modules"
export NODE_EXTRA_CA_CERTS="$PWD/private/tls/ca.crt"
port=$(node -p "require('./private/part2-local.json').https_port")
for version in tls1_2 tls1_3; do
  result=$(openssl s_client -brief -connect "127.0.0.1:$port" -servername localhost \
    -verify_hostname localhost -verify_return_error -CAfile "$NODE_EXTRA_CA_CERTS" "-$version" </dev/null 2>&1)
  case "$result" in
    *"Verification: OK"*) ;;
    *) echo "TLS certificate verification failed for $version"; exit 1 ;;
  esac
done
if openssl s_client -brief -connect "127.0.0.1:$port" -servername localhost \
  -CAfile "$NODE_EXTRA_CA_CERTS" -tls1_1 </dev/null >/dev/null 2>&1; then
  echo "TLS 1.1 unexpectedly accepted"; exit 1
fi
if openssl verify -CAfile "$NODE_EXTRA_CA_CERTS" -verify_hostname invalid.example \
  private/tls/server.crt >/dev/null 2>&1; then
  echo "Wrong certificate hostname unexpectedly accepted"; exit 1
fi
echo 'PASS P2-08 — TLS 1.2 and 1.3 verified with local CA and hostname. TLS 1.1 and the wrong hostname were rejected.'
node backend/part2/check-db.cjs
node backend/part2/verify.cjs
node --test backend/v8/tests/unit.cjs
node backend/v10/tests/payment-review.cjs
node backend/v10/tests/recovery.cjs
node backend/v9/tests/transactions.cjs
node backend/saltcorn/test_csv.cjs
node backend/saltcorn/test_banking.cjs
node backend/v10/tests/ui-redesign.cjs
python3 backend/test_workflow_http.py
node backend/part2/benchmark.cjs
