"""Put the read-aloud voices into the volume of the dictation service (Apps ADR 0575, spike V10).

Runs in the one-off service `diktat-modell` (image `speaches`, once with network) after the Whisper model.

WHICH VOICES: one per language the interface speaks, both ONNX (no pickle, loads no code), both without
the lessac checkpoint in their provenance, whose data is released for research only:

- German: `Thorsten-Voice/Piper-Thorsten-CC0`, file `de_DE-thorsten_cc0-medium.onnx` — CC0, trained only
  on Thorsten Müller's own recordings (63 MB).
- English: `rhasspy/piper-voices`, file `en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx` — the
  LJSpeech dataset (LibriVox recordings, public domain), trained from scratch by Bryce Beattie, who
  releases the voice as public domain (MODEL_CARD; `morfira-apps/docs/LICENSES.md`) (64 MB).

A **fixed version** of each repo is pulled, and every file is checked against its checksum; no other file
ends up in the volume.

WHY A REPO OF ITS OWN IN THE CACHE: `speaches` recognizes Piper voices only under a name of the form
`<owner>/piper-<language>-<voice>-<quality>` with `model.onnx`, `config.json` and a
`README.md` that carries `library_name: onnx` and the tags `speaches` and `piper`. The source repos
do not have this form. That is why each voice sits in the cache as `morfira/piper-…` — the Apps backend
uses the same names (`VORLESEN_STIMMEN` in `services/transkription/vorlesen.ts`; guard:
`scripts/__tests__/diktat-overlay.test.sh`).
"""

import hashlib
import os
import shutil
import sys
from pathlib import Path

STIMMEN = [
    {
        "quelle": "Thorsten-Voice/Piper-Thorsten-CC0",
        "fassung": "9beb8542b91ec176ad58adbf9f6085f96b6caa17",
        "dateien": {
            "model.onnx": (
                "onnx/de_DE-thorsten_cc0-medium.onnx",
                "3fb6d89734bba7b995e398955722a1aae8ccd237bf64ed67f5256f79300fb62f",
            ),
            "config.json": (
                "onnx/de_DE-thorsten_cc0-medium.onnx.json",
                "d5909431612ff35daa899ed89c26fffa0de037a64559a9e4aecd80c7fddb9c41",
            ),
        },
        "ziel": "morfira/piper-de_DE-thorstencc0-medium",
        "sprache": "de",
        "lizenz": "cc0-1.0",
        "herkunft": "onnx/de_DE-thorsten_cc0-medium.onnx and .onnx.json. CC0 1.0, Thorsten M\u00fcller / Thorsten-Voice.",
        # The source repo is no longer needed afterwards; it would only remain as a duplicate.
        "quelle_entfernen": True,
    },
    {
        "quelle": "rhasspy/piper-voices",
        "fassung": "3aa81dc90fa03bbac332095ba85e1f705d495d13",
        "dateien": {
            "model.onnx": (
                "en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx",
                "6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22",
            ),
            "config.json": (
                "en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx.json",
                "141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860",
            ),
        },
        "ziel": "morfira/piper-en_US-ljspeech-medium",
        "sprache": "en",
        "lizenz": "other",
        "herkunft": "en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx and .onnx.json. "
        "LJ Speech Dataset (public domain), trained from scratch by Bryce Beattie (public domain).",
        "quelle_entfernen": True,
    },
]

README = """---
language: {sprache}
library_name: onnx
pipeline_tag: text-to-speech
license: {lizenz}
tags:
- speaches
- piper
---
Read-aloud voice in Morfira (Apps ADR 0575): unmodified copy of
https://huggingface.co/{quelle} (revision {fassung}),
{herkunft}
"""


def pruefsumme(pfad: Path) -> str:
    h = hashlib.sha256()
    with pfad.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def lege_ab(cache: Path, stimme: dict) -> bool:
    """One voice into the cache under its `morfira/piper-…` name; `False` on a wrong checksum."""
    # Imported here, not at the top: the guard reads STIMMEN without huggingface_hub installed.
    from huggingface_hub import hf_hub_download

    ziel_repo = stimme["ziel"]
    fassung = stimme["fassung"]
    dateien = stimme["dateien"]
    ziel = cache / ("models--" + ziel_repo.replace("/", "--"))
    schnappschuss = ziel / "snapshots" / fassung
    if all((schnappschuss / n).is_file() for n in [*dateien, "README.md"]) and all(
        pruefsumme(schnappschuss / n) == s for n, (_q, s) in dateien.items()
    ):
        print("Voice ready:", ziel_repo, "(already in place)")
        return True

    geholt: dict[str, Path] = {}
    for name, (quelle, soll) in dateien.items():
        pfad = Path(hf_hub_download(stimme["quelle"], quelle, revision=fassung))
        ist = pruefsumme(pfad)
        if ist != soll:
            print(f"✗ Checksum of {quelle} does not match: {ist} instead of {soll}", file=sys.stderr)
            return False
        geholt[name] = pfad

    if ziel.exists():
        shutil.rmtree(ziel)
    schnappschuss.mkdir(parents=True)
    (ziel / "refs").mkdir()
    (ziel / "refs" / "main").write_text(fassung)
    for name, pfad in geholt.items():
        shutil.copyfile(pfad, schnappschuss / name)
    (schnappschuss / "README.md").write_text(
        README.format(
            sprache=stimme["sprache"],
            lizenz=stimme["lizenz"],
            quelle=stimme["quelle"],
            fassung=fassung,
            herkunft=stimme["herkunft"],
        )
    )
    if stimme["quelle_entfernen"]:
        quelle_cache = "models--" + stimme["quelle"].replace("/", "--")
        shutil.rmtree(cache / quelle_cache, ignore_errors=True)
        shutil.rmtree(cache / ".locks" / quelle_cache, ignore_errors=True)
    print("Voice ready:", ziel_repo)
    return True


def main() -> int:
    cache = Path(os.environ.get("HF_HUB_CACHE", Path.home() / ".cache/huggingface/hub"))
    ok = True
    for stimme in STIMMEN:
        ok = lege_ab(cache, stimme) and ok
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
