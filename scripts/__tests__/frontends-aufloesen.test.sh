#!/usr/bin/env bash
# Guard: whoever recreates a backend has the nginx frontends re-resolve.
#
# nginx resolves `apps-backend` or `backend` ONCE at startup. A recreated backend often gets
# a new IP, the frontend keeps proxying to the old one and answers with 502 — although every
# container reports "healthy". `upgrade.sh` caught this since 2026-09-20; `enable-einvoice.sh`
# did not, and on 2026-10-24 the live API stood at 502 after the validation service was switched on.
#
# What is checked is (1) the function itself with a dummy `docker` and (2) every operations script
# that runs `up -d`: it must call `suite_frontends_neu_aufloesen`.
#
#   Usage: scripts/__tests__/frontends-aufloesen.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; [[ -n "${2:-}" ]] && echo "      $2"; }

echo "== frontends-aufloesen =="

# --- 1) The function: correct call, and a failure aborts nothing ---
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$DOCKER_LOG"
exit "${DOCKER_EXIT:-0}"
EOF
chmod +x "$TMP/docker"

(
  # shellcheck disable=SC1091
  . scripts/lib/compose-runtime.sh
  export PATH="$TMP:$PATH" DOCKER_LOG="$TMP/log"
  out="$(suite_frontends_neu_aufloesen -f a.yml -f b.yml --env-file .env)"
  aufruf="$(cat "$TMP/log")"
  [[ "$aufruf" == "compose -f a.yml -f b.yml --env-file .env restart apps-frontend core-frontend" ]] \
    && echo "OK aufruf" || echo "BAD aufruf: $aufruf"
  [[ "$out" == *"✓"* ]] && echo "OK meldung" || echo "BAD meldung: $out"

  : > "$TMP/log"
  set -e
  out="$(DOCKER_EXIT=1 suite_frontends_neu_aufloesen -f a.yml)"
  [[ "$out" == *"⚠"* ]] && echo "OK fehlschlag" || echo "BAD fehlschlag: $out"
) > "$TMP/ergebnis" 2>&1
grep -q "^OK aufruf" "$TMP/ergebnis" && ok "startet apps-frontend und core-frontend mit den übergebenen Compose-Argumenten" \
  || bad "Aufruf falsch" "$(grep aufruf "$TMP/ergebnis")"
grep -q "^OK meldung" "$TMP/ergebnis" && ok "meldet den Neustart" || bad "keine Erfolgsmeldung"
grep -q "^OK fehlschlag" "$TMP/ergebnis" && ok "ein Fehlschlag warnt und bricht unter set -e nicht ab" \
  || bad "Fehlschlag bricht ab oder warnt nicht" "$(cat "$TMP/ergebnis")"

# --- 2) Every script that runs `up -d` calls the function ---
# Running means: not in a comment and not in quotation marks — `echo "… up -d"` is a
# hint for the reader. The check scripts (`check-*.sh`) name `up -d` only in their patterns.
# The code is first read into a variable: `grep … | grep -q` under `pipefail` fails
# randomly when `grep -q` closes the pipe after the first hit (“Broken pipe”) — that is how on
# 2026-11-01 in the CI, although the script contained the call.
for f in scripts/*.sh; do
  case "$(basename "$f")" in check-*.sh) continue ;; esac
  code="$(grep -vE '^\s*#' "$f")"
  if sed -E 's/"[^"]*"//g' <<<"$code" | grep -cE '\bup -d\b' >/dev/null; then
    if grep -qE '\b(suite_)?frontends_neu_aufloesen\b' <<<"$code"; then
      ok "$(basename "$f") löst die Frontends nach \`up -d\` neu auf"
    else
      bad "$(basename "$f") führt \`up -d\` aus, ohne die Frontends neu aufzulösen" \
        "→ nach dem Hochfahren: suite_frontends_neu_aufloesen <compose-args> --env-file \"\$ENV_FILE\""
    fi
  fi
done

echo ""
echo "$PASS/$TOTAL bestanden"
[[ "$PASS" == "$TOTAL" ]]
