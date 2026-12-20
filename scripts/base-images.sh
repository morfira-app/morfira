#!/usr/bin/env bash
# Morfira — the base images of the Dockerfiles: show their pins, raise them on purpose (Apps ADR 0631).
#
# Every `FROM` names a tag AND a digest (guard: scripts/check-compose-haertung.sh, rule 3). The digest
# decides which packages of the distribution end up in a released image, and only with it can the
# source code of exactly those package versions be named (THIRD-PARTY-SOURCES.md). The price: security
# updates of the base no longer arrive by themselves with the next build. Raise the pins before every
# release — a deliberate line in the diff, then build and test as usual.
#
#   Usage:
#     scripts/base-images.sh            list every pinned base image and whether its tag moved on
#     scripts/base-images.sh --update   write the current digest of each tag into the Dockerfiles
#
# Needs the network (`docker buildx imagetools inspect` asks the registry). Build stages (`FROM deps`)
# are skipped; the digest written is the one of the multi-platform index, the same for every platform.
set -euo pipefail
cd "$(dirname "$0")/.."

UPDATE=false
case "${1:-}" in
  --update) UPDATE=true ;;
  "") ;;
  *) echo "Usage: scripts/base-images.sh [--update]" >&2; exit 2 ;;
esac

current_digest() {
  # stdin closed: inside the read loops docker would otherwise swallow the rest of the list. No early
  # `exit` in awk: under pipefail the SIGPIPE of docker would fail the whole substitution.
  docker buildx imagetools inspect "$1" < /dev/null 2>/dev/null | awk '/^Digest:/ && !d { print $2; d = 1 }'
}

moved=0
while IFS= read -r df; do
  stages="$(grep -ioE '^FROM[[:space:]]+[^[:space:]]+[[:space:]]+AS[[:space:]]+[^[:space:]]+' "$df" \
    | awk '{ print tolower($4) }')"
  while IFS= read -r ref; do
    [[ -z "$ref" ]] && continue
    grep -qx "$(printf '%s' "$ref" | tr '[:upper:]' '[:lower:]')" <<< "$stages" && continue
    tag="${ref%%@*}"
    pinned=""
    [[ "$ref" == *@sha256:* ]] && pinned="${ref#*@}"
    latest="$(current_digest "$tag")"
    if [[ -z "$latest" ]]; then
      echo "✗ $df: $tag — the registry gave no digest" >&2
      exit 1
    fi
    if [[ "$pinned" == "$latest" ]]; then
      echo "  $df: $tag — current"
      continue
    fi
    moved=$((moved + 1))
    if $UPDATE; then
      # Replace exactly this reference (with or without an old digest) in its FROM lines.
      python3 - "$df" "$ref" "$tag@$latest" <<'PY'
import pathlib, re, sys
path, old, new = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
text = path.read_text(encoding="utf-8")
pattern = re.compile(r"^(FROM\s+)" + re.escape(old) + r"(?=\s|$)", re.I | re.M)
path.write_text(pattern.sub(lambda m: m.group(1) + new, text), encoding="utf-8")
PY
      echo "↑ $df: $tag → ${latest:0:19}…"
    else
      echo "• $df: $tag — pinned ${pinned:+${pinned:0:19}…}${pinned:-without digest}, tag now ${latest:0:19}…"
    fi
  done < <(grep -iE '^FROM[[:space:]]' "$df" | awk '{ print $2 }' | sort -u)
done < <(find . -name Dockerfile -not -path '*/node_modules/*' | sort)

if (( moved == 0 )); then
  echo "== All base images are pinned to the current digest of their tag"
elif $UPDATE; then
  echo "== $moved pin(s) raised — build, test and commit them as one deliberate change"
else
  echo "== $moved base image(s) differ from their tag — scripts/base-images.sh --update raises them"
fi
