#!/usr/bin/env bash
# Cleanup after a SUCCESSFUL upgrade (scripts/upgrade.sh, follow-up).
#
# Every upgrade rebuilds six images. What remains is the image from two upgrades ago (at step 2
# it loses its `:pre-upgrade`, afterwards it is nameless) and the build cache of all runs. On the
# operations machine (125 GB) both grew unchecked: on 2026-11-26 the disk was full, and the build
# of PR #690 aborted. A human had to run `docker builder prune` and `docker image prune` by hand;
# exactly that is what an appliance should not require.
#
# What may go and what may not:
#   - nameless images of THIS project (label `com.docker.compose.project`). The `:pre-upgrade` of the
#     upgrade that just ran carries a name and stays the return path until the next one. Images of foreign
#     projects (a second bundle, a worktree build) are none of this bundle's business.
#   - build cache beyond `UPGRADE_CACHE_MAX`, oldest first. The rest keeps the next build
#     fast (package installations need not run again).
#   - NEVER volumes, never `--all`, never `system prune`: volumes hold data, and a `-a` would also take
#     named images that are just not running, among them the return path.
#
# The cleanup decides nothing: if it fails, the upgrade stays valid; there is only a warning.
# Guard: scripts/__tests__/aufraeumen.test.sh (root CI job `bundle`).

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

SUITE_CACHE_MAX_VORGABE="6GB"

# A positive size with a unit is valid (`6GB`, `500MB`, `1.5GB`). A 0 means “without limit”
# for Docker, i.e. the opposite of what one assumes; it is therefore not allowed.
suite_cache_max_gueltig() {
  [[ "${1:-}" =~ ^[0-9]+(\.[0-9]+)?([kKmMgGtT][bB])$ ]] && [[ ! "$1" =~ ^0+(\.0+)?[kKmMgGtT] ]]
}

# Usage: suite_nach_upgrade_aufraeumen <compose-project> <cache-max>
suite_nach_upgrade_aufraeumen() {
  local projekt="$1" cache_max="$2" out frei wurzel
  if [[ -z "$projekt" ]]; then
    t aufraeumen.kein_projekt
    return 0
  fi

  if out="$(docker image prune -f --filter dangling=true \
      --filter "label=com.docker.compose.project=$projekt" 2>&1)"; then
    t aufraeumen.abbilder_entfernt "$projekt" "$(_suite_freigegeben "$out")"
  else
    t aufraeumen.abbilder_fehler "${out##*$'\n'}"
  fi

  # Fetched images (scripts/lib/images.sh) carry no Compose label, but the label of the release
  # workflow. Unnamed means here too: neither `:latest` nor `:pre-upgrade` of any project points at it.
  if out="$(docker image prune -f --filter dangling=true \
      --filter "label=${SUITE_IMAGE_LABEL:-app.morfira.release}" 2>&1)"; then
    t aufraeumen.geholte_entfernt "$(_suite_freigegeben "$out")"
  else
    t aufraeumen.abbilder_fehler "${out##*$'\n'}"
  fi

  if out="$(docker builder prune -f --max-used-space "$cache_max" 2>&1)"; then
    t aufraeumen.cache_gekuerzt "$cache_max" "$(_suite_freigegeben "$out")"
  else
    t aufraeumen.cache_fehler "${out##*$'\n'}"
  fi

  wurzel="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)"
  frei="$(df -h --output=avail "${wurzel:-/}" 2>/dev/null | tail -1 | tr -d ' ' || true)"
  [[ -n "$frei" ]] && t aufraeumen.frei "$frei"
  return 0
}

# The amount freed from the Docker output: `Total reclaimed space: 1.2GB` (image prune) or
# `Total:	3GB` (builder prune). If the line is missing, there was nothing to reclaim.
_suite_freigegeben() {
  local menge
  menge="$(grep -E '^Total( reclaimed space)?:' <<<"$1" | tail -1 | awk '{print $NF}')"
  echo "${menge:-0B}"
}
