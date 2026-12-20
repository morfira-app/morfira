#!/usr/bin/env bash
# Morfira — fetch the released images of a version instead of building them (Apps ADR 0614).
#
# WHY THIS EXISTS: until 2026-12 installation and update built every image on the operator's machine —
# minutes of time, gigabytes of build cache, internet access to five package sources, and no way to
# tell whether the result is what was released. A release now publishes the images, signed by the
# release workflow; this library fetches them.
#
# HOW IT FITS THE REST: a fetched image is tagged with the name Compose would give its own build
# (`<project>-<service>:latest`), and the registry name is dropped again. For everything after that
# — `up -d --no-build`, the return path of upgrade.sh via `:pre-upgrade`, the cleanup — a fetched
# image is indistinguishable from a built one. No Compose file names a registry.
#
# Settings (.env or environment):
#   MORFIRA_IMAGES=auto|pull|build   auto (default): fetch if the checkout stands exactly on a release
#                                    tag and every image arrives with a valid signature, otherwise
#                                    build. pull: fetch or fail. build: always build.
#   MORFIRA_IMAGE_REPO               registry and namespace, default ghcr.io/morfira-app
#   MORFIRA_IMAGE_SIGNER             repository whose release workflow signed, default
#                                    https://github.com/morfira-app/morfira
#   MORFIRA_IMAGES_UNSIGNED=1        skip the signature check — for a mirror or registry of your own
#
# Usage (from a script in the repo root, compose arguments as the script uses them):
#   . scripts/lib/images.sh
#   if suite_images_fetch_or_build "${COMPOSE_ARGS[@]}" --env-file "$ENV_FILE"; then …   # 0 = fetched
#   SUITE_IMAGES_RESULT is `pull` or `build` afterwards; a return of 2 means: `pull` was demanded and failed.
#
# Guard: scripts/__tests__/images.test.sh (root CI job `bundle`).

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

SUITE_IMAGE_REPO_DEFAULT="ghcr.io/morfira-app"
SUITE_IMAGE_SIGNER_DEFAULT="https://github.com/morfira-app/morfira"
# The label every released image carries (set by .github/workflows/release.yml) — the cleanup after an
# upgrade recognizes replaced fetched images by it (scripts/lib/aufraeumen.sh).
SUITE_IMAGE_LABEL="app.morfira.release"
# cosign, pinned to version AND digest: the tool that decides whether an image may run must not be a
# moving tag itself. Runs as a container — nothing has to be installed on the host.
SUITE_COSIGN_IMAGE="ghcr.io/sigstore/cosign/cosign:v3.1.6@sha256:7d08ec40d6f6fd9ced81a498c367ee6d4dd90d73218f58a791f78661bdbef769"

# Prints the release version the checkout stands on (`v1.2.3`, `v1.2.3-rc.1`) — or nothing. Only an
# EXACT tag counts: a commit after the tag is a development state, and its images do not exist.
suite_release_version() {
  local tag
  tag="$(git describe --tags --exact-match 2>/dev/null || true)"
  [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] && printf '%s' "$tag"
  return 0
}

# Prints one line `<service> <local image name>` for every service of this build form that has its
# own build. The local name is the one Compose itself uses — read from Compose, not assumed.
suite_images_services() {
  docker compose "$@" config --format json 2>/dev/null | python3 -c "
import json, sys
cfg = json.load(sys.stdin)
project = cfg.get('name') or 'morfira'
for name in sorted(cfg.get('services') or {}):
    svc = cfg['services'][name]
    if svc.get('build'):
        print(name, svc.get('image') or f'{project}-{name}')
"
}

# Is this image signed by the release workflow of exactly this version? `$1` is the image by digest.
# The certificate must name the workflow file and the tag: an image that some other workflow of the
# same repository signed, or the image of another version, does not pass.
suite_image_verify() {
  local ref="$1" version="$2" signer="${MORFIRA_IMAGE_SIGNER:-$SUITE_IMAGE_SIGNER_DEFAULT}" cfg
  local -a mount=()
  # Registry credentials for a private registry: the directory `docker login` wrote. Read-only.
  cfg="${DOCKER_CONFIG:-$HOME/.docker}"
  [[ -f "$cfg/config.json" ]] && mount=(-v "$cfg:/docker-config:ro" -e DOCKER_CONFIG=/docker-config)
  local out
  # cosign's own words on a failure: "no signatures found", a certificate of another workflow and an
  # unreachable Sigstore service call for three different remedies.
  if out="$(docker run --rm --user "$(id -u):$(id -g)" --tmpfs /tmp -e HOME=/tmp "${mount[@]}" \
      "$SUITE_COSIGN_IMAGE" verify \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com \
      --certificate-identity "${signer%/}/.github/workflows/release.yml@refs/tags/${version}" \
      "$ref" 2>&1 >/dev/null)"; then
    return 0
  fi
  printf '%s\n' "$out" | tail -3 | sed 's/^/      /' >&2
  return 1
}

# One second attempt after a short pause: a registry or the signature service answers a single
# request wrongly now and then, and `auto` would answer that with a build of many minutes.
_suite_images_twice() {
  "$@" >/dev/null 2>&1 && return 0
  sleep "${SUITE_IMAGES_RETRY_PAUSE:-5}"
  "$@" >/dev/null
}

# Fetches every image of the version, checks its signature and only then gives it the local name.
# All or nothing: the local names move only after EVERY image has arrived and passed — a half-fetched
# set would otherwise mix two versions at the next `up`. Returns 0 on success, 1 otherwise; the
# reason is printed. Arguments: version, then the compose arguments.
suite_images_fetch() {
  local version="$1"; shift
  local repo="${MORFIRA_IMAGE_REPO:-$SUITE_IMAGE_REPO_DEFAULT}" service lokal ref digest liste
  local -a services=() lokale=() refs=()
  liste="$(suite_images_services "$@")"
  if [[ -z "$liste" ]]; then
    t images.keine_dienste
    return 1
  fi
  while read -r service lokal; do
    [[ -n "$service" ]] || continue
    ref="${repo%/}/morfira:${service}-${version}"
    t images.hole "$ref"
    if ! _suite_images_twice docker pull -q "$ref"; then
      t images.nicht_geholt "$ref"
      return 1
    fi
    if [[ "${MORFIRA_IMAGES_UNSIGNED:-0}" != "1" ]]; then
      # The digest under THIS repository name — an image can carry digests of several repositories.
      digest="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ref" 2>/dev/null \
        | grep -F -m1 "${ref%:*}@" || true)"
      if [[ "$digest" != *@sha256:* ]] || ! _suite_images_twice suite_image_verify "$digest" "$version"; then
        t images.signatur_ungueltig "$ref"
        return 1
      fi
    fi
    services+=("$service"); lokale+=("$lokal"); refs+=("$ref")
  done <<<"$liste"

  local i
  for i in "${!services[@]}"; do
    if ! docker tag "${refs[$i]}" "${lokale[$i]}"; then
      t images.nicht_benannt "${services[$i]}"
      return 1
    fi
  done
  # Drop the registry names: the images stay under their local names, and the cleanup after the
  # next upgrade finds the replaced ones unnamed — like a built image. A failure here costs
  # only disk space.
  for ref in "${refs[@]}"; do docker rmi "$ref" >/dev/null 2>&1 || true; done
  if [[ "${MORFIRA_IMAGES_UNSIGNED:-0}" == "1" ]]; then
    t images.geholt_ungeprueft "${#services[@]}" "$version"
  else
    t images.geholt "${#services[@]}" "$version"
  fi
  return 0
}

# Fetch or build, according to MORFIRA_IMAGES. Arguments: the compose arguments (with --env-file).
# Sets SUITE_IMAGES_RESULT=pull|build. Returns 0 if the images are ready, 1 if the build failed,
# 2 if `pull` was demanded and did not succeed (nothing was built then).
suite_images_fetch_or_build() {
  local mode="${MORFIRA_IMAGES:-auto}" version
  SUITE_IMAGES_RESULT=build
  case "$mode" in
    auto|pull|build) ;;
    *) t images.modus_unbekannt "$mode"; return 2 ;;
  esac
  if [[ "$mode" != "build" ]]; then
    version="$(suite_release_version)"
    if [[ -z "$version" ]]; then
      if [[ "$mode" == "pull" ]]; then
        t images.keine_version
        return 2
      fi
      t images.entwicklungsstand
    elif suite_images_fetch "$version" "$@"; then
      SUITE_IMAGES_RESULT=pull
      return 0
    elif [[ "$mode" == "pull" ]]; then
      t images.pull_verlangt
      return 2
    else
      t images.rueckfall_bauen
    fi
  fi
  docker compose "$@" build || return 1
  return 0
}
