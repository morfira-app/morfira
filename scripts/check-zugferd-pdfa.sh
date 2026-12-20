#!/usr/bin/env bash
# Morfira — guard: ZUGFeRD invoices are PDF/A-3 and satisfy the Factur-X profile rules
# (Apps ADR 0318, spike V1 condition A6).
#
# Why two checkers:
#   - veraPDF (PDF/A-3b, flavour fixed, the document is not believed) checks the PDF.
#   - Mustang checks the embedded XML against the Factur-X/ZUGFeRD profile rules (FeRD Schematron),
#     which the KoSIT validation service does not know.
# Trap (spike V1): Mustang's **overall verdict** reads “valid”, even if its PDF part is “invalid”.
# Only the partial verdicts `<pdf>` and `<xml>` therefore count — the same pattern as “skipped ≠ ok”.
#
# The samples are produced by the Apps test `zugferd-proben.test.ts` via the path of operation (report with
# embedded font as visible part → step `e_invoice`). An empty directory is an error:
# without samples nobody would have checked.
#
# Usage (CI job `zugferd`, locally the same):
#   cd morfira-apps && ZUGFERD_PROBEN_DIR=/tmp/proben pnpm --filter @morfira/backend exec \
#     vitest run src/__tests__/zugferd-proben.test.ts
#   scripts/check-zugferd-pdfa.sh /tmp/proben
set -euo pipefail

DIR=${1:?Verzeichnis mit den ZUGFeRD-Proben angeben}
DIR=$(cd "$DIR" && pwd)

# Pinned like every third-party image of the suite (digest instead of tag). veraPDF 1.30.3 of 2026-10-07;
# Temurin JRE like the validation-service image; Mustang CLI 2.26.0 from Maven Central (2026-08-25).
VERAPDF_IMAGE='verapdf/cli@sha256:d565095c67a083e693aebf7d1a15784007370571053fc1aa5b502665b9a78f9c'
JRE_IMAGE='eclipse-temurin:21.0.12_8-jre-noble@sha256:7739f0ffce786528961eea6bf46d9610ee968ac6127c9b2e93494757bdecce9f'
MUSTANG_URL='https://repo1.maven.org/maven2/org/mustangproject/Mustang-CLI/2.26.0/Mustang-CLI-2.26.0.jar'
MUSTANG_SHA256='42d7868cb68264874a7b8cab4c3587b03b23ccc7cd72373da917f66758bb9736'

mapfile -t FILES < <(cd "$DIR" && find . -maxdepth 1 -name '*.pdf' -printf '%f\n' | sort)
if [ "${#FILES[@]}" -eq 0 ]; then
  echo "✗ No samples in $DIR — skipped is not passed." >&2
  exit 1
fi
echo "== ${#FILES[@]} ZUGFeRD-Proben in $DIR"

fail=0

# ── veraPDF ──────────────────────────────────────────────────────────────────
args=()
for f in "${FILES[@]}"; do args+=("/p/$f"); done
vera=$(docker run --rm --network none -v "$DIR":/p:ro "$VERAPDF_IMAGE" \
  --flavour 3b --format text "${args[@]}" 2>&1) || true
for f in "${FILES[@]}"; do
  if grep -qxF "PASS /p/$f 3b" <<< "$vera"; then
    echo "  ✓ veraPDF PDF/A-3b  $f"
  else
    echo "  ✗ veraPDF PDF/A-3b  $f"
    fail=1
  fi
done
if [ "$fail" -ne 0 ]; then
  echo "--- veraPDF meldet:"
  printf '%s\n' "$vera" | tail -20
fi

# ── Mustang (only the partial verdicts count) ────────────────────────────────
CACHE=${MUSTANG_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/morfira}
JAR="$CACHE/Mustang-CLI-2.26.0.jar"
mkdir -p "$CACHE"
if ! echo "$MUSTANG_SHA256  $JAR" | sha256sum -c --status 2>/dev/null; then
  curl -fsSL -o "$JAR.tmp" "$MUSTANG_URL"
  echo "$MUSTANG_SHA256  $JAR.tmp" | sha256sum -c --status \
    || { echo "✗ Checksum of the Mustang CLI does not match" >&2; rm -f "$JAR.tmp"; exit 1; }
  mv "$JAR.tmp" "$JAR"
fi

OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
docker run --rm --network none -v "$DIR":/p:ro -v "$JAR":/m.jar:ro -v "$OUT":/o "$JRE_IMAGE" \
  sh -c 'for f in /p/*.pdf; do java -jar /m.jar --action validate --source "$f" --no-notices \
    > "/o/$(basename "$f").xml" 2>/dev/null || true; done'

for f in "${FILES[@]}"; do
  verdict=$(python3 - "$OUT/$f.xml" << 'PY'
import re, sys
text = open(sys.argv[1], encoding="utf-8", errors="replace").read()
def part(tag):
    m = re.search(rf"<{tag}>.*?<summary status=\"(\w+)\"", text, re.S)
    return m.group(1) if m else "missing"
print(part("pdf"), part("xml"))
PY
)
  read -r pdf xml <<< "$verdict"
  if [ "$pdf" = valid ] && [ "$xml" = valid ]; then
    echo "  ✓ Mustang pdf=$pdf xml=$xml  $f"
  else
    echo "  ✗ Mustang pdf=$pdf xml=$xml  $f"
    grep -oE '(ruleId|message|<error)[^]]{0,200}' "$OUT/$f.xml" | head -5 | sed 's/^/      /' || true
    fail=1
  fi
done

if [ "$fail" -ne 0 ]; then
  echo "✗ ZUGFeRD samples not in order." >&2
  exit 1
fi
echo "✓ All ${#FILES[@]} samples are PDF/A-3b and meet the Factur-X profile rules."
