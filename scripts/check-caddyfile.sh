#!/usr/bin/env bash
# Morfira — checks whether Caddy accepts the TLS configuration at all.
#
# WHY THIS IS CHECKED ON ITS OWN: in HTTPS operation the proxy is the only entrance, and
# `docker-compose.morfira.tls.yml` closes the HTTP ports of the frontends. A Caddyfile that Caddy
# cannot read therefore takes the instance off the network completely — the proxy ends up in a
# restart loop while the way next to it is already closed.
#
# This happened exactly so on 2026-08-13: `email {$MORFIRA_TLS_EMAIL}` with an empty variable is for Caddy
# not an empty argument but a syntax error. It was noticed only on the running
# instance. Compose files and TypeScript had their guards; the Caddyfile had none.
#
#   Usage: scripts/check-caddyfile.sh
set -euo pipefail
cd "$(dirname "$0")/.."

CADDYFILE="caddy/Caddyfile"
# The same image that the TLS overlay starts — read, not copied. With a copy here
# the guard would, after the next raising, check a different Caddy version than the one that runs.
IMAGE="$(sed -nE 's/^[[:space:]]*image:[[:space:]]*(caddy[^[:space:]#]*).*/\1/p' docker-compose.morfira.tls.yml | head -1)"
[[ -n "$IMAGE" ]] || { echo "✗ No Caddy image found in docker-compose.morfira.tls.yml."; exit 1; }

[[ -f "$CADDYFILE" ]] || { echo "✗ $CADDYFILE is missing."; exit 1; }
command -v docker >/dev/null || { echo "⚠ Docker not available — check skipped."; exit 0; }

fail=0
# Both cases, because they trigger different branches in Caddy: a domain name leads to ACME,
# an IP to the internal CA. An error can sit in exactly one of the two.
for site in "192.168.0.10" "morfira.example.com"; do
  if out=$(docker run --rm \
        -v "$PWD/$CADDYFILE:/etc/caddy/Caddyfile:ro" \
        -e "MORFIRA_SITE=$site" \
        "$IMAGE" caddy validate --config /etc/caddy/Caddyfile 2>&1); then
    echo "✓ Caddyfile valid for MORFIRA_SITE=$site"
  else
    echo "✗ Caddyfile invalid for MORFIRA_SITE=$site:"
    echo "$out" | grep -iE '^Error|error:' | head -3 | sed 's/^/   /'
    fail=1
  fi
done

# MORFIRA_TLS_EMAIL is empty in the LAN case. If the variable ever stands again in a directive that requires an
# argument, exactly the case of 2026-08-13 comes back — recorded here.
if out=$(docker run --rm \
      -v "$PWD/$CADDYFILE:/etc/caddy/Caddyfile:ro" \
      -e "MORFIRA_SITE=192.168.0.10" -e "MORFIRA_TLS_EMAIL=" \
      "$IMAGE" caddy validate --config /etc/caddy/Caddyfile 2>&1); then
  echo "✓ Caddyfile valid with an empty MORFIRA_TLS_EMAIL too"
else
  echo "✗ Caddyfile breaks with an empty MORFIRA_TLS_EMAIL — the normal case in LAN operation:"
  echo "$out" | grep -iE '^Error|error:' | head -3 | sed 's/^/   /'
  fail=1
fi

# ---------------------------------------------------------------------------------------------
# Syntax is not behavior.
#
# `caddy validate` only says that Caddy can read the file. On 2026-08-13 the file was valid
# AND the proxy was running -- the TLS handshake broke off anyway: the SNI extension does not allow
# IP addresses (RFC 6066), so a browser on https://192.168.0.10 sends no server name,
# and without `default_sni` Caddy does not know which certificate to present. Symptom:
# `tlsv1 alert internal error`. HTTPS would thus be unusable for every instance without a domain name --
# that is, for the entire LAN case that docs/HTTPS.md expressly describes.
#
# That is why a real handshake against a running Caddy, WITHOUT SNI, is done here. Exactly as the browser
# does it.
# ---------------------------------------------------------------------------------------------
if ! command -v openssl >/dev/null; then
  echo "⚠ openssl missing — handshake check skipped."
else
  PORT=18443
  PRUEF=18444
  CID="$(docker run -d --rm -p "127.0.0.1:$PORT:443" -p "127.0.0.1:$PRUEF:8443" \
        -v "$PWD/$CADDYFILE:/etc/caddy/Caddyfile:ro" \
        -e "MORFIRA_SITE=192.168.0.10" -e "MORFIRA_TLS_EMAIL=" \
        "$IMAGE" 2>/dev/null)" || CID=""

  if [[ -z "$CID" ]]; then
    echo "⚠ Test container cannot be started — handshake check skipped."
  else
    # Clean up also on abort: a container that stays stuck on 18443 makes every
    # further run fail.
    trap 'docker rm -f "$CID" >/dev/null 2>&1 || true' EXIT

    ready=false
    for _ in $(seq 1 20); do
      if openssl s_client -connect "127.0.0.1:$PORT" -servername 192.168.0.10 </dev/null 2>&1 \
         | grep -q 'issuer='; then ready=true; break; fi
      sleep 1
    done

    if [[ "$ready" != "true" ]]; then
      echo "✗ Caddy accepted no TLS connection in the test (not even with SNI)."
      fail=1
    elif openssl s_client -connect "127.0.0.1:$PORT" </dev/null 2>&1 | grep -q 'issuer='; then
      echo "✓ TLS handshake without SNI successful (the browser case for an IP address)"
    else
      echo "✗ TLS handshake WITHOUT SNI fails — HTTPS would be unusable for an IP address."
      echo "   Fix: 'default_sni {\$MORFIRA_SITE}' in the global block of the Caddyfile."
      fail=1
    fi

    # The check port (Apps ADR 0587): the page “Dieses Gerät einrichten” (Set up this device) asks there whether a device
    # trusts the own CA. If it does not answer with 204 and a release for foreign origins, it reports
    # “nicht bestätigt” (not confirmed) for every device — and the proxy must also name the number. `--connect-to`,
    # so that the host header is right: for a foreign name Caddy answers with an empty 200.
    if command -v curl >/dev/null && [[ "$ready" == "true" ]]; then
      kopf="$(curl -sk --connect-to "192.168.0.10:8443:127.0.0.1:$PRUEF" -D - -o /dev/null "https://192.168.0.10:8443/morfira-pruefung" 2>/dev/null | tr -d '\r')"
      if grep -q '^HTTP/[0-9.]* 204' <<<"$kopf" && grep -qi '^access-control-allow-origin: \*$' <<<"$kopf"; then
        echo "✓ Check port answers with 204 and Access-Control-Allow-Origin: *"
      else
        echo "✗ Check port does not answer as expected (204 + Access-Control-Allow-Origin: *):"
        head -3 <<<"$kopf" | sed 's/^/   /'
        fail=1
      fi
      anderes="$(curl -sk --connect-to "192.168.0.10:8443:127.0.0.1:$PRUEF" -o /dev/null -w '%{http_code}' "https://192.168.0.10:8443/" 2>/dev/null)"
      if [[ "$anderes" == "404" ]]; then
        echo "✓ Check port answers nothing else (404)"
      else
        echo "✗ Check port answers / with $anderes instead of 404 — it must not pass anything on."
        fail=1
      fi
      nummer="$(curl -sk --connect-to "192.168.0.10:443:127.0.0.1:$PORT" "https://192.168.0.10/morfira-pruefport" 2>/dev/null)"
      if [[ "$nummer" == "8443" ]]; then
        echo "✓ /morfira-pruefport names the check port (8443)"
      else
        echo "✗ /morfira-pruefport names '$nummer' instead of 8443."
        fail=1
      fi
    fi
  fi
fi

[[ $fail -eq 0 ]] || exit 1
echo "== Caddyfile check passed =="
