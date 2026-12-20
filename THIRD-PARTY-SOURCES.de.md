[English](THIRD-PARTY-SOURCES.md) · **Deutsch**

# Fremde Bestandteile der Abbilder und ihr Quelltext

Morfira selbst steht unter Apache-2.0 (`LICENSE`, `NOTICE`). Die fertigen Abbilder einer Version
(`ghcr.io/morfira-app/morfira:<dienst>-<version>`) enthalten daneben Programme anderer Urheber: die Pakete der
Linux-Distribution, auf der jedes Abbild aufbaut, und einige Laufzeiten. Ein Teil davon steht unter GPL oder LGPL.
Diese Datei sagt, was in den Abbildern steckt, wo der Quelltext liegt und wie Sie ihn von mir bekommen.

Wer Morfira aus dem Quellcode baut, statt die Abbilder zu holen, bekommt diese Bestandteile direkt von ihren
Herausgebern; für diesen Weg gibt Morfira nichts weiter.

## Was in jedem Abbild liegt

Unter `/usr/share/doc/morfira/` liegt in jedem veröffentlichten Abbild:

- diese Datei auf Deutsch und Englisch,
- `licenses/` mit den Lizenztexten GPL-2.0, GPL-3.0, LGPL-2.1, LGPL-3.0 und MPL-2.0 (die Debian- und
  Ubuntu-Abbilder bringen sie zusätzlich unter `/usr/share/common-licenses/` mit, die Alpine-Abbilder nicht),
  in Abbildern mit Node.js dazu dessen Lizenzdatei,
- `packages.tsv` mit jedem Paket der Distribution: Name, Fassung, Quellpaket, Fassung des Quellpakets und
  Lizenz.

Dieselbe Paketliste hängt als `packages-<dienst>.tsv` an jedem GitHub-Release.

## Distributionen

Die Basisabbilder sind in den Dockerfiles per Digest festgelegt (`FROM …@sha256:…`). Damit steht für jede Version
fest, welche Paketfassungen sie enthält.

| Abbilder | Distribution | Quelltext einer Paketfassung |
|---|---|---|
| `apps-backend`, `apps-migrate`, `apps-frontend`, `core-frontend` | Alpine Linux 3.24 | Bauanleitung und Patches im Zweig `3.24-stable` von [aports](https://gitlab.alpinelinux.org/alpine/aports), Unterordner `main/<quellpaket>`; die Archive der Originalquellen unter [distfiles.alpinelinux.org/distfiles/v3.24](https://distfiles.alpinelinux.org/distfiles/v3.24/) |
| `core-backend`, `core-migrate`, `core-data-init`, `solver` | Debian 13 | `https://snapshot.debian.org/package/<quellpaket>/<fassung>/` — das Archiv hält alle früheren Paketstände vor |
| `blick` | Debian 12 | wie Debian 13 |
| `einvoice-validator` | Ubuntu 24.04 | `https://launchpad.net/ubuntu/+source/<quellpaket>/<fassung>` |

`<quellpaket>` und `<fassung>` stehen in den Spalten `source` und `source_version` von `packages.tsv`.

## Bestandteile außerhalb der Paketverwaltung

| Bestandteil | Abbilder | Lizenz | Quelltext |
|---|---|---|---|
| Node.js | `apps-backend`, `apps-migrate`, `blick` | MIT und die Lizenzen der darin gebündelten Bibliotheken; die Datei `LICENSE` der eingebauten Fassung liegt als `licenses/node-LICENSE` bei | [nodejs.org/dist](https://nodejs.org/dist/) — Fassung: `node --version` im Abbild |
| Python | `core-backend`, `core-migrate`, `core-data-init`, `solver` | PSF-2.0 | [python.org/downloads/source](https://www.python.org/downloads/source/) — Fassung: `python3 --version` im Abbild |
| Eclipse Temurin (Java-Laufzeit) | `einvoice-validator` | GPL-2.0 mit Classpath-Ausnahme; Hinweise unter `/opt/java/openjdk/legal/` | [github.com/adoptium/jdk21u](https://github.com/adoptium/jdk21u) — Fassung und Quell-Commit in `/opt/java/openjdk/release` |
| Chromium Headless Shell (über Playwright) | `blick` | BSD-3-Clause und weitere, siehe die Lizenzdateien neben dem Programm unter `/ms-playwright/` | [chromium.googlesource.com](https://chromium.googlesource.com/chromium/src) |
| FFmpeg (über Playwright) | `blick` | LGPL-2.1 (`/ms-playwright/ffmpeg-*/COPYING.LGPLv2.1`) | [ffmpeg.org/download](https://ffmpeg.org/download.html); Bauanleitung im Repository von [Playwright](https://github.com/microsoft/playwright) |
| npm- und PyPI-Pakete | alle mit Node.js bzw. Python | je Paket, meist MIT, BSD oder Apache-2.0 | die Lizenz- und Quellenangaben liegen bei jedem Paket im Abbild (`node_modules/`, `site-packages/`) |

Das Diktat-Abbild (`docker-compose.morfira.diktat.yml`) gehört nicht dazu: Es wird nicht von Morfira gebaut oder
verbreitet, sondern beim Einschalten von seinem Herausgeber geholt.

## Schriftliches Angebot

Für jede veröffentlichte Version von Morfira liefere ich drei Jahre lang ab ihrer Veröffentlichung, und
mindestens so lange, wie ich ihre Abbilder anbiete, **jedem Dritten** auf Anfrage den vollständigen
entsprechenden Quelltext aller Bestandteile ihrer Abbilder, die unter GPL oder LGPL stehen. Ich verlange dafür
höchstens die Kosten der Übermittlung.

Anfrage an: kontakt@morfira.de, mit der Version und dem Abbild (`<dienst>-<version>`).
