"""Active switch: truth values arrive from the console as TEXT.

The Core console (Morfira) switches resources through the inline editing of its
tables. Its write path transports every cell value as a **token string** — that is
intentional (`table-edit.ts`, `buildRowParams`: tokens are text). When toggling a
checkbox it therefore sends `{"active": "false"}`, not `{"active": false}`.

That this arrives depends on Pydantic's lenient conversion. If `strict` were ever set here,
the interface would look intact from the outside and every switch would be ineffective — an error
that nobody in Core notices, because its own tests send correctly typed JSON. That is why
the contract stands here, on the side that has to fulfill it.
"""

from tests.conftest import ADMIN_HEADERS
from tests.test_openai_gateway import setup_fake_model

MODELS_URL = "/api/v1/admin/models"


def test_active_als_text_schaltet_aus(client):
    erstellt = setup_fake_model(client)
    antwort = client.put(
        f"{MODELS_URL}/{erstellt['id']}", headers=ADMIN_HEADERS, json={"active": "false"}
    )
    assert antwort.status_code == 200
    assert antwort.json()["active"] is False


def test_active_als_text_schaltet_ein(client):
    erstellt = setup_fake_model(client)
    client.put(f"{MODELS_URL}/{erstellt['id']}", headers=ADMIN_HEADERS, json={"active": "false"})
    antwort = client.put(
        f"{MODELS_URL}/{erstellt['id']}", headers=ADMIN_HEADERS, json={"active": "true"}
    )
    assert antwort.status_code == 200
    assert antwort.json()["active"] is True


def test_leerer_wert_wird_abgewiesen(client):
    """The limit of the leniency — it lies at the empty field, not at the text.

    A checkbox never sends an empty value; a text field does. Whoever ever makes `active` editable
    via a
    different column gets an error here instead of a silent `False`.
    """
    erstellt = setup_fake_model(client)
    antwort = client.put(
        f"{MODELS_URL}/{erstellt['id']}", headers=ADMIN_HEADERS, json={"active": ""}
    )
    assert antwort.status_code == 422
