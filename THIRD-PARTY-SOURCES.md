<!-- translated from THIRD-PARTY-SOURCES.de.md, sha256:27379e0aa1fb -->
**English** · [Deutsch](THIRD-PARTY-SOURCES.de.md)

# Third-party components of the images and their source code

Morfira itself is licensed under Apache-2.0 (`LICENSE`, `NOTICE`). The ready-made images of a version
(`ghcr.io/morfira-app/morfira:<service>-<version>`) also contain programs by other authors: the packages of the
Linux distribution each image is based on, and a few runtimes. Some of them are licensed under the GPL or LGPL.
This file says what the images contain, where the source code is, and how to get it from me.

Whoever builds Morfira from source instead of fetching the images gets these components directly from their
publishers; Morfira passes nothing on along that path.

## What every image contains

Every released image has, under `/usr/share/doc/morfira/`:

- this file in English and German,
- `licenses/` with the license texts GPL-2.0, GPL-3.0, LGPL-2.1, LGPL-3.0 and MPL-2.0 (the Debian and Ubuntu
  images also bring them under `/usr/share/common-licenses/`, the Alpine images do not),
  in images with Node.js also its license file,
- `packages.tsv` with every package of the distribution: name, version, source package, version of the source
  package, and license.

The same package list is attached to every GitHub release as `packages-<service>.tsv`.

## Distributions

The base images are pinned by digest in the Dockerfiles (`FROM …@sha256:…`). This fixes, for every version, which
package versions it contains.

| Images | Distribution | Source code of a package version |
|---|---|---|
| `apps-backend`, `apps-migrate`, `apps-frontend`, `core-frontend` | Alpine Linux 3.24 | build recipe and patches in the `3.24-stable` branch of [aports](https://gitlab.alpinelinux.org/alpine/aports), folder `main/<source package>`; the archives of the original sources under [distfiles.alpinelinux.org/distfiles/v3.24](https://distfiles.alpinelinux.org/distfiles/v3.24/) |
| `core-backend`, `core-migrate`, `core-data-init`, `solver` | Debian 13 | `https://snapshot.debian.org/package/<source package>/<version>/` — the archive keeps every earlier package state |
| `blick` | Debian 12 | as Debian 13 |
| `einvoice-validator` | Ubuntu 24.04 | `https://launchpad.net/ubuntu/+source/<source package>/<version>` |

`<source package>` and `<version>` are in the columns `source` and `source_version` of `packages.tsv`.

## Components outside the package manager

| Component | Images | License | Source code |
|---|---|---|---|
| Node.js | `apps-backend`, `apps-migrate`, `blick` | MIT and the licenses of the libraries bundled in it; the `LICENSE` file of the built-in version is included as `licenses/node-LICENSE` | [nodejs.org/dist](https://nodejs.org/dist/) — version: `node --version` in the image |
| Python | `core-backend`, `core-migrate`, `core-data-init`, `solver` | PSF-2.0 | [python.org/downloads/source](https://www.python.org/downloads/source/) — version: `python3 --version` in the image |
| Eclipse Temurin (Java runtime) | `einvoice-validator` | GPL-2.0 with Classpath exception; notices under `/opt/java/openjdk/legal/` | [github.com/adoptium/jdk21u](https://github.com/adoptium/jdk21u) — version and source commit in `/opt/java/openjdk/release` |
| Chromium Headless Shell (via Playwright) | `blick` | BSD-3-Clause and others, see the license files next to the program under `/ms-playwright/` | [chromium.googlesource.com](https://chromium.googlesource.com/chromium/src) |
| FFmpeg (via Playwright) | `blick` | LGPL-2.1 (`/ms-playwright/ffmpeg-*/COPYING.LGPLv2.1`) | [ffmpeg.org/download](https://ffmpeg.org/download.html); build recipe in the [Playwright](https://github.com/microsoft/playwright) repository |
| npm and PyPI packages | all with Node.js or Python | per package, mostly MIT, BSD or Apache-2.0 | the license and source notices come with every package in the image (`node_modules/`, `site-packages/`) |

The dictation image (`docker-compose.morfira.diktat.yml`) is not part of this: Morfira neither builds nor
distributes it; it is fetched from its publisher when switched on.

## Written offer

For every released version of Morfira I will, for three years from its release and at least as long as I offer
its images, supply **any third party** on request with the complete corresponding source code of all
components of its images that are licensed under the GPL or LGPL. I charge no more than the cost of the
transfer.

Requests to: kontakt@morfira.de, naming the version and the image (`<service>-<version>`).
