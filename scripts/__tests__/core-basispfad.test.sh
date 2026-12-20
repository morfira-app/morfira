#!/usr/bin/env bash
# Guard: the Core frontend lives under `/core/` — and all four places say the same.
#
# From 2026-08-13 to 2026-09-19 the interface was unusable without anyone noticing. The
# proxy stripped the prefix (`handle_path`) because "the SPA expects its assets at the
# root" — but that solved only the server side. The delivered HTML still contained
# absolute addresses at the root, and the browser resolves those against the shared
# entry point, where Morfira stands: 404 for the script, white page. Every data call went
# the same way and landed at the wrong half.
#
# The prefix therefore stands in four places that must fit together. If one falls over,
# the interface is dead again — and silently, because HTML keeps arriving.
#
#   Usage: scripts/__tests__/core-basispfad.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      $2"; }
hat() { # hat <description> <file> <pattern>
  if grep -qE "$3" "$2" 2>/dev/null; then ok "$1"; else bad "$1" "in $2 fehlt: $3"; fi
}
hat_nicht() { # hat_nicht <description> <file> <pattern>
  if grep -qE "$3" "$2" 2>/dev/null; then bad "$1" "in $2 steht noch: $3"; else ok "$1"; fi
}

echo "== Core-Basispfad (/core/) =="

# 1 — The build writes the asset addresses under the prefix.
hat "vite.config.ts baut mit base '/core/'" \
  morfira-core/frontend/vite.config.ts \
  "base:.*'/core/'"

# 2 — nginx serves the files there and redirects the SPA paths there.
hat "nginx liefert die Oberfläche unter /core/" \
  morfira-core/frontend/nginx.conf \
  '^\s*location /core/ \{'
hat "nginx fällt für SPA-Pfade auf /core/index.html zurück" \
  morfira-core/frontend/nginx.conf \
  'try_files .* /core/index\.html'
hat "nginx reicht /core/api an das Backend weiter" \
  morfira-core/frontend/nginx.conf \
  'location ~ \^/core/\(api\|v1\)/'
# The interface additionally stays at the root — docs/LOKALES-MODELL.md and the
# validation runs (validation/verzahnung/*.mjs) address it there.
hat "nginx behält die API auch an der Wurzel" \
  morfira-core/frontend/nginx.conf \
  'location ~ \^/\(api\|v1\)/'
# Core's MCP server sits in the backend at the root (`/mcp`) — neither under `/api` nor `/v1`.
# Without a forwarding of its own, `/core/mcp` would deliver the interface (200, text/html), and `/mcp` at the
# shared entry point is the MCP server of Apps: no foreign program would reach Core's knowledge.
hat "nginx reicht /core/mcp an Cores MCP-Server weiter" \
  morfira-core/frontend/nginx.conf \
  'location = /core/mcp \{'
hat "…und zwar an /mcp im Backend" \
  morfira-core/frontend/nginx.conf \
  'proxy_pass http://backend:8000/mcp;'

# 3 — The image puts the files where nginx looks for them.
hat "Dockerfile legt den Build nach /usr/share/nginx/html/core" \
  morfira-core/frontend/Dockerfile \
  'COPY --from=builder /app/dist /usr/share/nginx/html/core'

# 4 — The proxy passes the prefix THROUGH. `handle_path` would strip it; that is exactly what killed it.
hat "Caddy reicht /core/* unverändert weiter (handle, nicht handle_path)" \
  caddy/Caddyfile \
  '^\s*handle /core/\* \{'
hat_nicht "Caddy schneidet den Präfix nicht mehr ab" \
  caddy/Caddyfile \
  '^\s*handle_path /core/\*'

# 5 — And the check scripts address the same address.
hat "compose-runtime bildet die Core-Adresse mit /core" \
  scripts/lib/compose-runtime.sh \
  'SUITE_CORE_URL="http://localhost:\$\{CORE_HTTP_PORT:-8091\}/core"'

# 6 — And the rollout makes the proxy change take effect at all. The Caddyfile hangs as a
# bind mount in the container; `up -d` sees no change on the service and lets it run, so Caddy
# keeps its configuration read at startup. On 2026-09-20 an upgrade therefore came up
# with new frontend and old proxy — redirect loop, auto-rollback.
hat "upgrade.sh lässt den Proxy seine Konfiguration neu einlesen" \
  scripts/upgrade.sh \
  'caddy reload --config /etc/caddy/Caddyfile'

# 7 — …and the proxy sees the changed file at all. A bind mount of a SINGLE file
# binds its inode; `git checkout` replaces the file and thereby pulls it away. The container
# then keeps forever the version from the day of its creation — and a reload obediently reads
# the old one. Exactly this is what two rollout attempts failed on on 2026-09-20.
hat "TLS-Overlay mountet das Caddy-VERZEICHNIS (nicht die einzelne Datei)" \
  docker-compose.morfira.tls.yml \
  '^\s*- \./caddy:/etc/caddy:ro'
hat_nicht "TLS-Overlay bindet keine einzelne Caddyfile mehr" \
  docker-compose.morfira.tls.yml \
  '^\s*- \./caddy/Caddyfile:'

# 8 — And the nginx frontends re-resolve their backends after starting up. They remember
# the upstream IP at startup; a newly created backend has a different one, and the frontend
# answers with 502 — on exactly the path that the health gate queries. On 2026-09-20 the
# rollback therefore also got stuck, and the instance had to be touched by hand.
# Since #441 all operations scripts do this via one function (`suite_frontends_neu_aufloesen`);
# what it restarts is checked by `frontends-aufloesen.test.sh`, here only that upgrade.sh calls it.
hat "upgrade.sh startet die Frontends nach dem Hochfahren neu" \
  scripts/upgrade.sh \
  '^frontends_neu_aufloesen\(\) \{ suite_frontends_neu_aufloesen '
hat "…und die Funktion trifft beide Frontends" \
  scripts/lib/compose-runtime.sh \
  'restart apps-frontend core-frontend'
hat "…auch im Rollback-Pfad (der Rettungsweg trifft dieselbe Wand)" \
  scripts/upgrade.sh \
  '^frontends_neu_aufloesen$'

echo "== $PASS/$TOTAL Prüfungen bestanden =="
[[ "$PASS" -eq "$TOTAL" ]]
