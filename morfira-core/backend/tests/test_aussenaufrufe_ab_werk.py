"""What the Core sends outward out of the box (release check 2026-12, B9).

The README promised “not a byte leaves the house”, and yet calls went out out of the box: the
update check (cannot be switched off) and, on import of litellm, its price table. This guard
establishes:

- Every external address hard-coded in the source is known and classified. If one is added, it
  turns red — then it belongs in the list **and** in the README section “Was nach außen geht” (what
  goes outward).
- ``UPDATE_FEED_URL=off`` switches the call off: no request goes out.
- litellm takes its price table and headers from the package, and the switches for that still exist
in
  the installed version (an update of litellm could rename them).
"""

import os
import re
from pathlib import Path

import pytest

import app
from app.core.config import get_config
from app.maintenance import update_check

BACKEND = Path(__file__).resolve().parents[1]
QUELLEN = [BACKEND / "app", BACKEND.parent / "plugins"]

#: Host → what for. “Out of the box” means: called without configuration. Everything else is a
#: default value
#: that only applies once an admin sets up the service, or an example in a description.
BEKANNTE_HOSTS = {
    "api.github.com": "ab Werk: Update-Prüfung (abschaltbar mit UPDATE_FEED_URL=off)",
    "api.openai.com": "nach Konfiguration: Modell-Anbieter",
    "api.anthropic.com": "nach Konfiguration: Modell-Anbieter",
    "openrouter.ai": "nach Konfiguration: Modell-Anbieter",
    "localhost": "nach Konfiguration: lokales Modell",
    "graph.microsoft.com": "nach Konfiguration: SharePoint-Quelle",
    "login.microsoftonline.com": "nach Konfiguration: SharePoint-Anmeldung",
    "your-domain.atlassian.net": "Beispiel in einer Beschreibung",
    "cloud.example": "Beispiel in einer Beschreibung",
    "intranet": "Beispiel in einer Beschreibung",
}

ADRESSE = re.compile(r"""["']https?://([A-Za-z0-9.-]+)""")


def _hosts_im_quelltext() -> dict[str, list[str]]:
    gefunden: dict[str, list[str]] = {}
    for wurzel in QUELLEN:
        for datei in wurzel.rglob("*.py"):
            for host in ADRESSE.findall(datei.read_text(encoding="utf-8")):
                gefunden.setdefault(host, []).append(str(datei.relative_to(BACKEND.parent)))
    return gefunden


def test_jede_feste_aussenadresse_ist_bekannt():
    neu = {h: f for h, f in _hosts_im_quelltext().items() if h not in BEKANNTE_HOSTS}
    assert not neu, (
        "Neue feste Außenadresse — in BEKANNTE_HOSTS einordnen und im README unter "
        f"„Was nach außen geht“ nennen: {neu}"
    )


def test_die_liste_hat_keine_toten_eintraege():
    tot = set(BEKANNTE_HOSTS) - set(_hosts_im_quelltext())
    assert not tot, f"Steht in BEKANNTE_HOSTS, aber nicht mehr im Quelltext: {tot}"


def test_ab_werk_ruft_nur_die_update_pruefung():
    ab_werk = [h for h, wofuer in BEKANNTE_HOSTS.items() if wofuer.startswith("ab Werk")]
    assert ab_werk == ["api.github.com"]


async def test_update_pruefung_laesst_sich_abschalten(monkeypatch):
    class KeinNetz:
        def __init__(self, *_a, **_k):
            raise AssertionError("abgeschaltet, und trotzdem wurde ein HTTP-Client gebaut")

    monkeypatch.setattr(update_check.httpx, "AsyncClient", KeinNetz)
    monkeypatch.setenv("UPDATE_FEED_URL", " Off ")
    get_config.cache_clear()
    try:
        ergebnis = await update_check.check_for_update()
    finally:
        get_config.cache_clear()
    assert ergebnis["disabled"] is True
    assert ergebnis["feed_error"] is None
    assert ergebnis["update_available"] is False


async def test_ohne_schalter_wird_gefragt(monkeypatch):
    gefragt: list[str] = []

    class Antwort:
        status_code = 200

        @staticmethod
        def json():
            return {"tag_name": "v9.9.9"}

    class Client:
        def __init__(self, *_a, **_k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_a):
            return False

        async def get(self, url, **_k):
            gefragt.append(url)
            return Antwort()

    monkeypatch.setattr(update_check.httpx, "AsyncClient", Client)
    monkeypatch.setenv("UPDATE_FEED_URL", "https://feed.test/releases/latest")
    get_config.cache_clear()
    try:
        ergebnis = await update_check.check_for_update()
    finally:
        get_config.cache_clear()
    assert gefragt == ["https://feed.test/releases/latest"]
    assert ergebnis["disabled"] is False


@pytest.mark.parametrize("schalter", app.LITELLM_OHNE_NETZ)
def test_litellm_nimmt_seine_tabellen_aus_dem_paket(schalter):
    assert os.environ.get(schalter, "").lower() == "true"


#: Where litellm reads the switch — an update that renames it would silently bring the call back.
LITELLM_LESESTELLE = {
    "LITELLM_LOCAL_MODEL_COST_MAP": "litellm_core_utils/get_model_cost_map.py",
    "LITELLM_LOCAL_ANTHROPIC_BETA_HEADERS": "anthropic_beta_headers_manager.py",
    "LITELLM_LOCAL_BLOG_POSTS": "litellm_core_utils/get_blog_posts.py",
}


@pytest.mark.parametrize("schalter", app.LITELLM_OHNE_NETZ)
def test_die_installierte_litellm_fassung_kennt_den_schalter(schalter):
    import importlib.util

    spec = importlib.util.find_spec("litellm")
    assert spec is not None and spec.origin is not None
    datei = Path(spec.origin).parent / LITELLM_LESESTELLE[schalter]
    assert datei.is_file(), f"{datei} fehlt — litellm hat umgebaut, Schalter neu prüfen"
    assert schalter in datei.read_text(encoding="utf-8"), (
        f"litellm liest {schalter} nicht mehr — dann lädt es wieder aus dem Netz"
    )


#: The public repo (decision proposal D5): an organization, not a personal account.
VORGABE_FEED = "https://api.github.com/repos/morfira-app/morfira/releases/latest"


def test_apps_und_core_fragen_dieselbe_quelle() -> None:
    apps = (BACKEND.parents[1] / "morfira-apps/apps/backend/src/config.ts").read_text(
        encoding="utf-8"
    )
    assert f"default('{VORGABE_FEED}')" in apps
    assert type(get_config()).model_fields["update_feed_url"].default == VORGABE_FEED
