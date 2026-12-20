#!/usr/bin/env bash
# Morfira — build the images of a version, push them and sign them (Apps ADR 0614).
#
# Called by .github/workflows/release.yml on a version tag. One image per service that the bundle
# builds itself — read from the Compose files (base plus every overlay with a build), so a new
# service is released without an entry here. The names are `<repo>/morfira:<service>-<version>`,
# exactly what scripts/lib/images.sh fetches — ONE package with a tag per service: one permission,
# one visibility, and no layer has to travel between packages (spike V4: with a package per
# service ghcr.io denied the second push of the run).
#
# Every image carries the label `app.morfira.release=<version>` (the cleanup after an upgrade
# recognizes replaced fetched images by it) and is signed by digest with cosign, keyless: the
# certificate names the workflow and the tag, and scripts/lib/images.sh checks both.
#
#   Usage: scripts/release-images.sh <repo> <version> [--no-sign]
#     <repo>     registry and namespace, e.g. ghcr.io/morfira-app
#     <version>  the release tag, e.g. v0.9.0
#     --no-sign  push without signing — for a registry of your own, whose images are then fetched
#                with MORFIRA_IMAGES_UNSIGNED=1
#   RELEASE_SOURCE (optional) is the URL of the repository — the registry links the package to it.
#   RELEASE_PACKAGES (optional) names a folder that receives packages-<service>.tsv for every image.
#   Prints one line `<service> <repo>/morfira@sha256:…` per image; RELEASE_DIGESTS names a
#   file that receives the same lines.
#
# Every image passes on third-party programs, some under GPL and LGPL (Apps ADR 0631). Before the push
# each one therefore gets a last layer /usr/share/doc/morfira/: THIRD-PARTY-SOURCES (where the source
# code is, the written offer), the license texts of third-party/licenses/, the list of its distribution
# packages (scripts/release-packages.sh) and, where Node.js is inside, the license file of exactly that
# Node.js version. Without that layer an image is not released.
set -euo pipefail

cd "$(dirname "$0")/.."

REPO="${1:-}"; VERSION="${2:-}"; SIGN=true
[[ "${3:-}" == "--no-sign" ]] && SIGN=false
if [[ -z "$REPO" || ! "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
  echo "Usage: scripts/release-images.sh <repo> <version like v1.2.3> [--no-sign]" >&2
  exit 1
fi
REPO="${REPO%/}"

# Compose needs an .env to resolve the files; its values do not reach any image.
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ENV_FILE="$TMP/env" MORFIRA_LANG=en scripts/bootstrap.sh >/dev/null

FILES=(-f docker-compose.morfira.yml)
for f in docker-compose.morfira.*.yml; do
  grep -qE '^\s+build:' "$f" && FILES+=(-f "$f")
done

# One line per service: name, context, dockerfile, target (`-` = none).
docker compose "${FILES[@]}" --env-file "$TMP/env" config --format json | python3 -c "
import json, sys
for name, svc in sorted(json.load(sys.stdin)['services'].items()):
    build = svc.get('build')
    if build:
        print(name, build['context'], build.get('dockerfile', 'Dockerfile'), build.get('target') or '-')
" > "$TMP/services"
[[ -s "$TMP/services" ]] || { echo "No service with a build found." >&2; exit 1; }

# A registry answers a step wrongly now and then (spike V4: a 404 for the digest of an image pushed a
# second before). Four attempts with a growing pause; a real fault still ends the release.
retry() {
  local n
  for n in 1 2 3 4; do
    "$@" && return 0
    (( n < 4 )) && { echo "   attempt $n failed, trying again: $1 $2" >&2; sleep $((n * 10)); }
  done
  return 1
}

# The license file of the Node.js version inside an image, from the tag of that version (MIT plus the
# licenses of the libraries Node.js bundles). Empty output: no Node.js in the image.
node_version() {
  docker run --rm --network none --user 0 --entrypoint /bin/sh "$1" \
    -c 'command -v node >/dev/null 2>&1 && node --version || true' < /dev/null
}

# Adds the documentation layer to an image under the same name.
add_doc_layer() {
  local service="$1" ref="$2" ctx="$TMP/doc-$1" node
  mkdir -p "$ctx/doc/licenses"
  cp THIRD-PARTY-SOURCES.md THIRD-PARTY-SOURCES.de.md "$ctx/doc/"
  cp third-party/licenses/*.txt "$ctx/doc/licenses/"
  scripts/release-packages.sh "$ref" > "$ctx/doc/packages.tsv"
  (( $(wc -l < "$ctx/doc/packages.tsv") > 1 )) || { echo "No distribution packages found in $ref." >&2; exit 1; }
  node="$(node_version "$ref")"
  if [[ -n "$node" ]]; then
    retry curl -fsSL -o "$ctx/doc/licenses/node-LICENSE" \
      "https://raw.githubusercontent.com/nodejs/node/$node/LICENSE"
  fi
  printf 'FROM %s\nCOPY doc/ /usr/share/doc/morfira/\n' "$ref" > "$ctx/Dockerfile"
  docker build --quiet --tag "$ref" "$ctx" > /dev/null
  [[ -n "${RELEASE_PACKAGES:-}" ]] && cp "$ctx/doc/packages.tsv" "$RELEASE_PACKAGES/packages-$service.tsv"
  echo "   documentation layer: $(( $(wc -l < "$ctx/doc/packages.tsv") - 1 )) packages${node:+, Node.js $node}"
}

REVISION="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
: > "$TMP/digests"
[[ -n "${RELEASE_PACKAGES:-}" ]] && mkdir -p "$RELEASE_PACKAGES"
while read -r service context dockerfile target; do
  ref="$REPO/morfira:$service-$VERSION"
  echo "== $service → $ref"
  args=(--label "app.morfira.release=$VERSION"
        --label "org.opencontainers.image.version=$VERSION"
        --label "org.opencontainers.image.revision=$REVISION"
        ${RELEASE_SOURCE:+--label "org.opencontainers.image.source=$RELEASE_SOURCE"}
        --tag "$ref" --file "$context/$dockerfile")
  [[ "$target" != "-" ]] && args+=(--target "$target")
  docker build "${args[@]}" "$context"
  add_doc_layer "$service" "$ref"
  retry docker push "$ref"
  digest="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ref" \
    | grep -F -m1 "$REPO/morfira@" || true)"
  [[ "$digest" == *@sha256:* ]] || { echo "No digest for $ref after the push." >&2; exit 1; }
  if [[ "$SIGN" == "true" ]]; then
    retry cosign sign --yes "$digest"
  fi
  echo "$service $digest" | tee -a "$TMP/digests"
done < "$TMP/services"

[[ -n "${RELEASE_DIGESTS:-}" ]] && cp "$TMP/digests" "$RELEASE_DIGESTS"
echo "== $(wc -l < "$TMP/digests") images of $VERSION pushed to $REPO$([[ "$SIGN" == "true" ]] && echo ', signed')"
