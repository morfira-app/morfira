#!/usr/bin/env bash
# Guard for scripts/lib/images.sh: fetching the released images instead of building them — and for the
# third-party license notes every released image carries (scripts/release-packages.sh, Apps ADR 0631).
#
# What relies on it:
#   • Only a checkout that stands EXACTLY on a version tag is fetched; everything else is built as before.
#   • An image is used only with a valid signature of the release workflow of exactly this version.
#   • All or nothing: the local names move only after every image has arrived and passed.
#   • `auto` falls back to building, `pull` never does.
#   • The return path of upgrade.sh stays what it was: fetched images get the names Compose gives
#     its own builds, and no Compose file names a registry of ours.
#
# `docker` and `git` are imitated: the conversations with them are the subject of the check.
#
#   Usage: scripts/__tests__/images.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
export MORFIRA_LANG=de

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }
has() { [[ "$2" == *"$3"* ]] && ok "$1" || bad "$1" "…$3…" "$2"; }
hasnt() { [[ "$2" != *"$3"* ]] && ok "$1" || bad "$1" "ohne $3" "$2"; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export LOG="$TMP/log"
mkdir -p "$TMP/bin"

cat > "$TMP/bin/git" <<'EOF'
#!/usr/bin/env bash
if [[ "$*" == "describe --tags --exact-match" ]]; then
  [[ -n "${FAKE_TAG:-}" ]] && { echo "$FAKE_TAG"; exit 0; }
  exit 128
fi
exit 0
EOF
cat > "$TMP/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$LOG"
case "$1" in
  compose)
    if [[ "$*" == *"config --format json"* ]]; then
      echo '{"name":"firma","services":{"db":{"image":"pgvector"},"apps-backend":{"build":{"context":"/x"}},"core-backend":{"build":{"context":"/y"}},"core-migrate":{"build":{"context":"/y"}}}}'
    elif [[ "$*" == *" build" ]]; then
      exit "${FAKE_BUILD_EXIT:-0}"
    fi ;;
  pull)
    [[ -n "${FAKE_PULL_FAIL:-}" && "$*" == *"$FAKE_PULL_FAIL"* ]] && exit 1
    # Fails exactly once: the registry answered a single request wrongly.
    if [[ -n "${FAKE_PULL_ONCE:-}" && ! -e "$FAKE_PULL_ONCE" ]]; then : > "$FAKE_PULL_ONCE"; exit 1; fi ;;
  image)
    ref="${*: -1}"
    [[ "${FAKE_NO_DIGEST:-0}" == "1" ]] || echo "${ref%:*}@sha256:$(printf '%064d' 7)" ;;
  run) exit "${FAKE_VERIFY_EXIT:-0}" ;;
esac
exit 0
EOF
chmod +x "$TMP/bin/git" "$TMP/bin/docker"
export PATH="$TMP/bin:$PATH"
export SUITE_IMAGES_RETRY_PAUSE=0 # a failed step is tried a second time — without waiting here

# shellcheck disable=SC1091
. scripts/lib/images.sh

lauf() { # runs fetch_or_build in a subshell with the given environment; sets OUT, RC, RESULT
  : > "$LOG"
  OUT="$( "$@" bash -c '. scripts/lib/images.sh; suite_images_fetch_or_build -f a.yml --env-file .env; rc=$?; echo "RESULT=$SUITE_IMAGES_RESULT RC=$rc"' 2>&1)"
  RESULT="$(grep -o 'RESULT=[a-z]*' <<<"$OUT" | cut -d= -f2)"
  RC="$(grep -o 'RC=[0-9]*' <<<"$OUT" | cut -d= -f2)"
}
count() { grep -c -- "$1" "$LOG" || true; }

echo "== images =="

# --- Which checkout counts as a release ---
is "kein Tag: keine Version"            "$(env -u FAKE_TAG bash -c '. scripts/lib/images.sh; suite_release_version')" ""
is "v0.9.0 ist eine Version"            "$(FAKE_TAG=v0.9.0 bash -c '. scripts/lib/images.sh; suite_release_version')" "v0.9.0"
is "Vorabversion zählt"                 "$(FAKE_TAG=v1.0.0-rc.1 bash -c '. scripts/lib/images.sh; suite_release_version')" "v1.0.0-rc.1"
is "ein anderer Tag ist keine Version"  "$(FAKE_TAG=vor-umbau bash -c '. scripts/lib/images.sh; suite_release_version')" ""
is "Shell-Text im Tag ist keine Version" "$(FAKE_TAG='v1.0.0;id' bash -c '. scripts/lib/images.sh; suite_release_version')" ""

# --- The services come from Compose, with the names Compose itself uses ---
is "Dienste mit Bau, Namen aus dem Projekt" "$(suite_images_services -f a.yml | tr '\n' ' ')" \
  "apps-backend firma-apps-backend core-backend firma-core-backend core-migrate firma-core-migrate "

# --- Development state: built as before ---
lauf env -u FAKE_TAG
is "ohne Tag: gebaut"                   "$RESULT/$RC" "build/0"
is "…ohne einen Abruf"                  "$(count '^pull ')" "0"
is "…mit genau einem Bau"               "$(count ' build$')" "1"

# --- Release: fetched, verified, named, registry names dropped ---
lauf env FAKE_TAG=v0.9.0
is "Version: geholt, nicht gebaut"      "$RESULT/$RC/$(count ' build$')" "pull/0/0"
has "aus der Registry der Vorgabe"      "$(cat "$LOG")" "pull -q ghcr.io/morfira-app/morfira:apps-backend-v0.9.0"
is "jeder Dienst einmal"                "$(count '^pull ')" "3"
pruefung="$(grep '^run ' "$LOG" | head -1)"
has "Signatur: Workflow UND Tag"        "$pruefung" "--certificate-identity https://github.com/morfira-app/morfira/.github/workflows/release.yml@refs/tags/v0.9.0"
has "…ausgestellt von GitHub Actions"   "$pruefung" "--certificate-oidc-issuer https://token.actions.githubusercontent.com"
has "…geprüft am Digest, nicht am Tag"  "$pruefung" "ghcr.io/morfira-app/morfira@sha256:"
has "…mit festgenageltem cosign"        "$pruefung" "$SUITE_COSIGN_IMAGE"
has "lokaler Name wie von Compose"      "$(cat "$LOG")" "tag ghcr.io/morfira-app/morfira:core-migrate-v0.9.0 firma-core-migrate"
is "Registry-Namen wieder entfernt"     "$(count '^rmi ghcr.io/morfira-app/')" "3"
letzte_pruefung="$(grep -n '^run ' "$LOG" | tail -1 | cut -d: -f1)"
erster_name="$(grep -n '^tag ' "$LOG" | head -1 | cut -d: -f1)"
(( letzte_pruefung < erster_name ))
is "benannt wird erst nach ALLEN Prüfungen" "$?" "0"
[[ "$SUITE_COSIGN_IMAGE" == *@sha256:* ]]
is "cosign ist auf einen Digest festgelegt" "$?" "0"

# --- A signature that does not pass: nothing is named ---
lauf env FAKE_TAG=v0.9.0 FAKE_VERIFY_EXIT=1
is "ungültige Signatur: kein Abbild benannt" "$(count '^tag ')" "0"
is "…auto baut stattdessen"             "$RESULT/$RC/$(count ' build$')" "build/0/1"
has "…und sagt warum"                   "$OUT" "keine gültige Signatur"
lauf env FAKE_TAG=v0.9.0 FAKE_NO_DIGEST=1
is "ohne Digest: kein Abbild benannt"   "$(count '^tag ')/$(count '^run ')" "0/0"

lauf env FAKE_TAG=v0.9.0 FAKE_VERIFY_EXIT=1 MORFIRA_IMAGES=pull
is "pull verlangt: Fehlschlag, kein Bau" "$RC/$(count ' build$')/$(count '^tag ')" "2/0/0"

# --- One image missing: all or nothing ---
lauf env FAKE_TAG=v0.9.0 FAKE_PULL_FAIL=core-migrate-v0.9.0
is "ein Abbild fehlt: keines benannt"   "$(count '^tag ')" "0"
is "…auto baut stattdessen"             "$RESULT/$RC" "build/0"

# --- A single wrong answer of the registry does not cost a build ---
lauf env FAKE_TAG=v0.9.0 FAKE_PULL_ONCE="$TMP/einmal"
is "ein einzelner Fehlschlag: zweiter Versuch, geholt" "$RESULT/$(count ' build$')/$(count '^pull ')" "pull/0/4"

# --- The modes ---
lauf env FAKE_TAG=v0.9.0 MORFIRA_IMAGES=build
is "build: auch eine Version wird gebaut" "$RESULT/$(count '^pull ')/$(count ' build$')" "build/0/1"
lauf env -u FAKE_TAG MORFIRA_IMAGES=pull
is "pull ohne Version: Fehlschlag, kein Bau" "$RC/$(count ' build$')" "2/0"
lauf env FAKE_TAG=v0.9.0 MORFIRA_IMAGES=irgendwas
is "unbekannter Modus: Fehlschlag, nichts getan" "$RC/$(wc -l < "$LOG" | tr -d ' ')" "2/0"
lauf env -u FAKE_TAG FAKE_BUILD_EXIT=1
is "Bau scheitert: Rückgabe 1"          "$RC" "1"

# --- A registry of one's own ---
lauf env FAKE_TAG=v0.9.0 MORFIRA_IMAGE_REPO=registry.firma.example/morfira/ MORFIRA_IMAGE_SIGNER=https://github.com/firma/fork
has "eigene Registry wird benutzt"      "$(cat "$LOG")" "pull -q registry.firma.example/morfira/morfira:apps-backend-v0.9.0"
has "eigener Unterzeichner wird verlangt" "$(grep '^run ' "$LOG" | head -1)" "https://github.com/firma/fork/.github/workflows/release.yml@refs/tags/v0.9.0"
lauf env FAKE_TAG=v0.9.0 MORFIRA_IMAGES_UNSIGNED=1
is "ohne Signatur nur ausdrücklich"     "$RESULT/$(count '^run ')" "pull/0"
has "…und das wird gesagt"              "$OUT" "NICHT geprüft"
# Spike V4: the warning was followed by "Signaturen geprüft" — two statements, one of them false.
hasnt "…ohne zugleich „geprüft“ zu melden" "$OUT" "Signaturen geprüft"

# --- The places in the scripts ---
F=scripts/upgrade.sh
code="$(grep -n '' "$F" | grep -vE '^[0-9]+:\s*#')"
zeile() { grep -E "$1" <<<"$code" | head -1 | cut -d: -f1; }
tags="$(zeile 'docker tag "\$img" "\$\{base\}:pre-upgrade"')"
holen="$(zeile 'suite_images_fetch_or_build ')"
hoch="$(zeile '^[0-9]+:dc up -d')"
[[ -n "$tags" && -n "$holen" && -n "$hoch" ]] && (( tags < holen && holen < hoch ))
is "upgrade.sh: Rückweg-Punkt vor dem Holen, Holen vor dem Hochfahren" "$?" "0"
grep -qE '^if ! dc build' "$F"
is "upgrade.sh baut nicht mehr an der Bibliothek vorbei" "$?" "1"
grep -q 'up -d --no-build' scripts/install.sh && grep -q 'suite_images_fetch_or_build ' scripts/install.sh
is "install.sh holt oder baut, dann Start ohne Bau" "$?" "0"
# No Compose file names our registry: the local names stay the ones the return path knows.
fremd="$(grep -lE '^\s+image:.*morfira-(apps|core)' docker-compose.morfira*.yml || true)"
is "keine Compose-Datei nennt ein eigenes Abbild aus einer Registry" "$fremd" ""
# The release workflow and the library must mean the same label, version of cosign and name pattern.
grep -q 'app.morfira.release=\$VERSION' scripts/release-images.sh
is "Release-Abbilder tragen das Etikett für das Aufräumen" "$?" "0"
is "…dasselbe, nach dem das Aufräumen sucht" "$SUITE_IMAGE_LABEL" "app.morfira.release"
grep -q '\$REPO/morfira:\$service-\$VERSION' scripts/release-images.sh && grep -q 'morfira:\${service}-\${version}' scripts/lib/images.sh
is "Release und Abruf meinen denselben Namen" "$?" "0"
grep -q "cosign-release: $(sed -E 's/.*:(v[0-9.]+)@.*/\1/' <<<"$SUITE_COSIGN_IMAGE")" .github/workflows/release.yml
is "signiert und geprüft wird mit derselben cosign-Version" "$?" "0"
grep -q 'MORFIRA_IMAGES: pull' .github/workflows/release.yml
is "der Release-Lauf installiert aus den Abbildern, ohne Rückfall auf den Bau" "$?" "0"

# Third-party licenses of the released images (Apps ADR 0631): every image gets a documentation layer
# before the push, the release checks it in the images as published and attaches the package lists.
code="$(grep -n '' scripts/release-images.sh)"
doku="$(zeile '^[0-9]+:  add_doc_layer "\$service" "\$ref"')"
schieben="$(zeile '^[0-9]+:  retry docker push "\$ref"')"
[[ -n "$doku" && -n "$schieben" ]] && (( doku < schieben ))
is "release: documentation layer before the push" "$?" "0"
grep -q 'COPY doc/ /usr/share/doc/morfira/' scripts/release-images.sh
is "release: the layer lands in /usr/share/doc/morfira" "$?" "0"
grep -q '/usr/share/doc/morfira/\$f' .github/workflows/release.yml && grep -q 'packages/packages-\*.tsv' .github/workflows/release.yml
is "release workflow: checks the layer in the published images and attaches the package lists" "$?" "0"
fehlt=""
for f in THIRD-PARTY-SOURCES.md THIRD-PARTY-SOURCES.de.md third-party/licenses/GPL-2.0.txt \
         third-party/licenses/GPL-3.0.txt third-party/licenses/LGPL-2.1.txt third-party/licenses/LGPL-3.0.txt \
         third-party/licenses/MPL-2.0.txt; do
  [[ -s "$f" ]] || fehlt+=" $f"
done
is "license texts and source notice exist" "$fehlt" ""

# The package list reads the package database of the image; docker is imitated with a fixed database.
mkdir -p "$TMP/pk"
cat > "$TMP/pk/docker" <<'EOF2'
#!/usr/bin/env bash
cat "$FAKE_DB"
EOF2
chmod +x "$TMP/pk/docker"
printf '%s\n' '@os alpine 3.24.4' '@apk' 'P:busybox' 'V:1.37.0-r30' 'o:busybox' 'L:GPL-2.0-only' '' \
  'P:libgcc' 'V:15.2.0-r2' 'o:gcc' 'L:GPL-2.0-or-later AND LGPL-2.1-or-later' '' > "$TMP/apk.db"
out="$(FAKE_DB="$TMP/apk.db" PATH="$TMP/pk:$PATH" scripts/release-packages.sh some/image)"
is "packages (Alpine): header and two packages" "$(wc -l <<<"$out")" "3"
has "packages (Alpine): source package from the origin" "$out" $'alpine 3.24.4\tlibgcc\t15.2.0-r2\tgcc\t15.2.0-r2\tGPL-2.0-or-later AND LGPL-2.1-or-later'
printf '%s\n' '@os debian 13' '@dpkg' 'Package: bash' 'Status: install ok installed' 'Version: 5.2.37-2+b5' \
  'Source: bash (5.2.37-2)' 'Description: shell' ' continued line' '' \
  'Package: libc6' 'Status: install ok installed' 'Version: 2.41-12' 'Source: glibc' '' \
  'Package: gone' 'Status: deinstall ok config-files' 'Version: 1' '' \
  '@licenses' $'bash\tGPL-3+' $'bash\tGPL-3+' $'bash\tBSD-4-clause-UC' > "$TMP/dpkg.db"
out="$(FAKE_DB="$TMP/dpkg.db" PATH="$TMP/pk:$PATH" scripts/release-packages.sh some/image)"
has "packages (Debian): source version from the Source field" "$out" $'debian 13\tbash\t5.2.37-2+b5\tbash\t5.2.37-2\tGPL-3+; BSD-4-clause-UC'
has "packages (Debian): without copyright file the column says where to look" "$out" $'libc6\t2.41-12\tglibc\t2.41-12\tsee /usr/share/doc/libc6/copyright'
hasnt "packages (Debian): removed packages are not listed" "$out" $'\tgone\t'

# The shipped frontends carry the license notices of their packages (Apps ADR 0633): one plugin, used by both.
cmp -s morfira-apps/apps/frontend/third-party-licenses.ts morfira-core/frontend/third-party-licenses.ts
is "frontend licenses: Apps and Core use the same plugin file" "$?" "0"
grep -q 'thirdPartyLicenses()' morfira-apps/apps/frontend/vite.config.ts && grep -q 'thirdPartyLicenses()' morfira-core/frontend/vite.config.ts
is "frontend licenses: both builds call the plugin" "$?" "0"
grep -qE "exceljs>unzipper': '\^0\.1[2-9]" morfira-apps/pnpm-workspace.yaml && ! grep -q '^  buffers@' morfira-apps/pnpm-lock.yaml
is "the license-less buffers package stays out of the lockfile" "$?" "0"

echo
echo "images: $PASS/$TOTAL"
[[ "$PASS" == "$TOTAL" ]]
