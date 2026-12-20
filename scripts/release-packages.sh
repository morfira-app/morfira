#!/usr/bin/env bash
# Morfira — the distribution packages inside an image, as a tab-separated list (Apps ADR 0631).
#
# A released image passes on the packages of its base distribution (Debian, Ubuntu, Alpine), among
# them programs under GPL and LGPL. Whoever passes them on must be able to name and supply their
# source code. This list makes that possible: for every package its version, the source package it
# was built from, and its license. release-images.sh puts it into the image
# (/usr/share/doc/morfira/packages.tsv) and next to the GitHub release.
#
#   Usage: scripts/release-packages.sh <image>   → list on stdout
#
# Reads only the package database of the image (no network, no package manager run). Columns:
# distribution, package, version, source package, source version, license. Debian and Ubuntu name
# their licenses in /usr/share/doc/<package>/copyright; where that file is not machine-readable the
# column says so instead of guessing.
set -euo pipefail

IMAGE="${1:?Usage: scripts/release-packages.sh <image>}"

# One shell in the image prints the raw data; the parsing happens here, in Python, and not in
# whatever shell and awk the image happens to bring.
raw="$(docker run --rm --network none --user 0 --entrypoint /bin/sh "$IMAGE" -c '
  . /etc/os-release; echo "@os $ID $VERSION_ID"
  if [ -f /lib/apk/db/installed ]; then
    echo "@apk"; cat /lib/apk/db/installed
  elif [ -f /var/lib/dpkg/status ]; then
    echo "@dpkg"; cat /var/lib/dpkg/status
    echo "@licenses"
    for f in /usr/share/doc/*/copyright; do
      [ -f "$f" ] || continue
      p="${f#/usr/share/doc/}"; p="${p%/copyright}"
      grep -h "^License:" "$f" 2>/dev/null | sed "s/^License:[[:space:]]*/$p\t/"
    done
  fi
' < /dev/null)"

python3 -c '
import sys, re
lines = sys.stdin.read().splitlines()
os_name, mode, records, licenses = "unknown", None, [], {}
cur = {}
def flush():
    global cur
    if cur:
        records.append(cur)
    cur = {}
for line in lines:
    if line.startswith("@os "):
        os_name = " ".join(line.split()[1:]); continue
    if line in ("@apk", "@dpkg", "@licenses"):
        flush(); mode = line; continue
    if mode == "@licenses":
        pkg, _, lic = line.partition("\t")
        lic = lic.strip()
        if lic:
            licenses.setdefault(pkg, [])
            if lic not in licenses[pkg]:
                licenses[pkg].append(lic)
        continue
    if not line.strip():
        flush(); continue
    if mode == "@apk" and len(line) > 2 and line[1] == ":":
        cur[line[0]] = line[2:]
    elif mode == "@dpkg" and ":" in line and not line.startswith(" "):
        key, _, value = line.partition(":")
        cur[key.lower()] = value.strip()  # dpkg field names, read case-insensitively
flush()
print("distribution\tpackage\tversion\tsource\tsource_version\tlicense")
rows = []
for r in records:
    if mode == "@apk" or "P" in r:
        if "P" not in r:
            continue
        rows.append((r["P"], r.get("V", ""), r.get("o", r["P"]), r.get("V", ""), r.get("L", "")))
    else:
        if "package" not in r or "install ok installed" not in r.get("status", ""):
            continue
        src = r.get("source", r["package"])
        m = re.match(r"(\S+)(?:\s+\((\S+)\))?", src)
        src_name, src_ver = m.group(1), m.group(2) or r.get("version", "")
        doc = r["package"].split(":")[0]
        lic = "; ".join(licenses.get(doc, [])) or "see /usr/share/doc/%s/copyright" % doc
        rows.append((r["package"], r.get("version", ""), src_name, src_ver, lic))
for row in sorted(rows):
    print("\t".join([os_name, *row]))
' <<< "$raw"
