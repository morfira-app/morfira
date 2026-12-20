"""Filing a mail as a note (ADR-090).

The promises: the subject becomes the title, the header becomes typed properties, attachments become
attachments,
the original lies alongside; what is not taken over is named; the same mail twice yields
no second note — but only if you can see the first; it is filed "only for me" unless
told otherwise; only within the notebook's area. `.eml` and Outlook `.msg` take the same path.
"""

from email.message import EmailMessage
from pathlib import Path

from app.knowledge.mail_html import html_to_markdown
from app.knowledge.mail_read import escape_tags, fold_history
from tests.test_note_proposals import NOTES, _as, _setup

PROBEN = Path(__file__).parent / "fixtures" / "mail"
PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f"
    b"\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00"
    b"\x00IEND\xaeB`\x82"
)
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _mail(message_id: str = "<abc-123@example.org>") -> bytes:
    m = EmailMessage()
    m["From"] = "Erika Muster <erika@example.org>"
    m["To"] = "Anna <anna@example.org>, bob@example.org"
    m["Cc"] = "Chef <chef@example.org>"
    m["Subject"] = "Angebot Dach Meier"
    m["Date"] = "Wed, 25 Nov 2026 09:15:00 +0100"
    m["Message-ID"] = message_id
    m["X-Mozilla-Status"] = "0001"
    m.set_content(
        "Hallo Anna,\n\nanbei das Angebot. #dringend, Ticket #4711.\n\nGruß Erika\n\n"
        "Am 24.11.2026 um 17:02 schrieb Anna:\n> Kannst du das Angebot schicken?\n"
    )
    m.add_alternative(
        "<html><head><style>p{color:red}</style></head><body><p>Hallo <b>Anna</b>,</p>"
        '<p>anbei das Angebot.<br><img src="cid:logo@x"><img src="https://tracker.example/p.gif">'
        '</p><p><a href="https://example.org/a">Link</a> <a href="javascript:alert(1)">böse</a></p>'
        "<p>Am 24.11.2026 um 17:02 schrieb Anna:</p><blockquote>Kannst du?</blockquote>"
        "</body></html>",
        subtype="html",
    )
    m.get_payload()[1].add_related(PNG, "image", "png", cid="<logo@x>", filename="logo.png")
    m.add_attachment(
        b"%PDF-1.4 angebot", maintype="application", subtype="pdf", filename="Angebot.pdf"
    )
    m.add_attachment(
        b"PK\x03\x04xlsx",
        maintype="application",
        subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="Aufmass [v2].xlsx",
    )
    m.add_attachment(
        b"MZ\x90\x00", maintype="application", subtype="x-msdownload", filename="setup.exe"
    )
    return m.as_bytes()


def _ablegen(client, headers, data: bytes, **query: str):
    params = {"collection": "docs", **query}
    return client.post(
        f"{NOTES}/mail",
        params=params,
        headers={**headers, "Content-Type": "message/rfc822"},
        content=data,
    )


def _liste(client, headers) -> dict[str, dict]:
    return {n["title"]: n for n in client.get(f"{NOTES}?collection=docs", headers=headers).json()}


# --- rein ----------------------------------------------------------------------------------------


def test_html_wird_markdown_ohne_fremde_bilder_und_ohne_skript_links():
    md, genutzt = html_to_markdown(
        "<style>x{}</style><p>Ein <b>fetter</b> und <i>schräger</i> Satz.<br>Neue Zeile</p>"
        "<ul><li>eins</li><li>zwei</li></ul><ol><li>a</li><li>b</li></ol>"
        '<p><img src="cid:bild1"><img src="http://tracker/x.gif"> '
        '<a href="https://ok.example">ok</a> <a href="javascript:x()">nein</a></p><o:p></o:p>',
        {"bild1": "bild.png"},
    )
    assert "**fetter**" in md and "*schräger*" in md
    assert "Satz.\nNeue Zeile" in md
    assert "- eins\n- zwei" in md and "1. a\n2. b" in md
    assert "![[bild.png]]" in md and "tracker" not in md
    assert "[ok](https://ok.example)" in md and "javascript" not in md
    assert "x{}" not in md
    assert genutzt == {"bild1"}


def test_verlauf_wird_zugeklappt_eine_weiterleitung_nicht():
    antwort = "Passt so.\n\nVon: Anna\nGesendet: Montag\nAn: Erika\n\nAlter Text"
    gefaltet = fold_history(antwort)
    assert gefaltet.startswith("Passt so.\n\n> [!quote]- Frühere Nachrichten\n> Von: Anna")
    assert "> Alter Text" in gefaltet
    weiter = "---------- Forwarded message ---------\nVon: X\n\nText"
    assert fold_history(weiter) == weiter


def test_fremde_schlagworte_werden_entschaerft_nummern_und_code_nicht():
    assert escape_tags("Bitte #dringend, Ticket #4711") == "Bitte \\#dringend, Ticket #4711"
    assert escape_tags("```\n#include\n```") == "```\n#include\n```"
    assert escape_tags("# Überschrift") == "# Überschrift"


# --- Ablegen -------------------------------------------------------------------------------------


def test_eml_wird_notiz_mit_kopf_anhaengen_und_original(client):
    alice, _, _ = _setup(client)
    res = _ablegen(client, alice, _mail(), folder="Post", filename="Angebot.eml")
    assert res.status_code == 201, res.text
    out = res.json()
    assert out["duplicate"] is False
    assert out["note"]["title"] == "Angebot Dach Meier"
    assert out["note"]["folder"] == "Post"
    # The HTML shows an image of the mail → HTML instead of text; the logo takes its place.
    assert sorted(out["attachments"]) == ["Angebot.pdf", "Aufmass v2 .xlsx", "logo.png"]
    assert out["original"] == "Angebot.eml"
    assert out["skipped"] == [{"name": "setup.exe", "reason": "type"}]

    note = client.get(f"{NOTES}/{out['note']['id']}", headers=alice).json()
    body = note["body_md"]
    assert body.startswith("---\nvon: Erika Muster <erika@example.org>\n")
    assert "message_id: abc-123@example.org" in body and "quelle: mail" in body
    assert "X-Mozilla" not in body
    assert "![[logo.png]]" in body and "tracker" not in body
    assert "- ![[Angebot.pdf]]" in body and "- ![[logo.png]]" not in body
    assert "setup.exe — Dateityp nicht zugelassen" in body
    assert "Original: ![[Angebot.eml]]" in body
    assert "> [!quote]- Frühere Nachrichten" in body
    props = note["properties"]
    assert props["an"] == ["Anna <anna@example.org>", "bob@example.org"]
    assert props["datum"].startswith("2026-11-25T09:15:00")
    namen = {
        a["filename"]: a["mime_type"]
        for a in client.get(f"{NOTES}/{out['note']['id']}/attachments", headers=alice).json()
    }
    assert namen["Angebot.eml"] == "message/rfc822" and namen["Aufmass v2 .xlsx"] == XLSX


def test_fremde_schlagworte_der_mail_werden_keine(client):
    alice, _, _ = _setup(client)
    m = EmailMessage()
    m["Subject"] = "Nur Text"
    m["Message-ID"] = "<nur-text@example.org>"
    m.set_content("Bitte #dringend erledigen, Ticket #4711.")
    out = _ablegen(client, alice, m.as_bytes()).json()
    note = client.get(f"{NOTES}/{out['note']['id']}", headers=alice).json()
    assert "dringend" not in note.get("tags", [])
    assert "\\#dringend" in note["body_md"]


def test_vorgabe_nur_fuer_mich_und_dubletten_nur_unter_dem_sichtbaren(client):
    alice, _, key = _setup(client)
    bob = _as(key, "bob")
    erste = _ablegen(client, alice, _mail()).json()
    assert "Angebot Dach Meier" not in _liste(client, bob)  # private is the default

    zweite = _ablegen(client, alice, _mail())
    assert zweite.status_code == 201
    assert zweite.json()["duplicate"] is True
    assert zweite.json()["note"]["id"] == erste["note"]["id"]

    # Bob does not see Alice's private store — he gets his own, under a free title.
    bobs = _ablegen(client, bob, _mail()).json()
    assert bobs["duplicate"] is False
    assert bobs["note"]["title"] == "Angebot Dach Meier (2)"

    geteilt = _ablegen(client, alice, _mail("<anders@example.org>"), visibility="shared").json()
    assert geteilt["note"]["title"] in _liste(client, bob)


def test_nur_im_bereich_und_nur_mails(client):
    alice, _, _ = _setup(client)
    raus = _ablegen(client, alice, _mail(), folder="Personal", scope="Kunden")
    assert raus.status_code == 400
    assert _ablegen(client, alice, b"hallo welt\n").status_code == 400
    kaputt = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 100
    assert _ablegen(client, alice, kaputt).status_code == 400
    # Short and without a null byte: olefile would take that for a file name on disk.
    pfadartig = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1/../../../etc/hostname"
    assert _ablegen(client, alice, pfadartig).status_code == 400
    assert _ablegen(client, alice, _mail(), visibility="alle").status_code == 400


def test_outlook_msg_mit_anhang_und_eingebettetem_bild(client):
    alice, _, _ = _setup(client)
    data = (PROBEN / "anhang-und-eingebettet.msg").read_bytes()
    out = _ablegen(client, alice, data, filename="anhang.msg").json()
    assert out["note"]["title"] == "Attach and inline"
    assert sorted(out["attachments"]) == ["attach.png", "image001.png"]
    assert out["original"] == "anhang.msg"
    body = client.get(f"{NOTES}/{out['note']['id']}", headers=alice).json()["body_md"]
    # The embedded image is in the text (HTML from the RTF), the real attachment under
    # "Attachments".
    assert "![[image001.png]]" in body.split("## Anhänge")[0]
    assert "- ![[attach.png]]" in body


def test_neues_outlook_nur_html_mit_message_id(client):
    alice, _, _ = _setup(client)
    data = (PROBEN / "neues-outlook-nur-html.msg").read_bytes()
    out = _ablegen(client, alice, data).json()
    assert out["note"]["title"] == "Microsoft Outlook テスト メッセージ"
    assert out["original"].endswith(".msg")
    note = client.get(f"{NOTES}/{out['note']['id']}", headers=alice).json()
    assert note["properties"]["message_id"] == "202509260143.58Q1hBM7074242@www3707.sakura.ne.jp"
    assert note["properties"]["von"] == "Microsoft Outlook <ku@digitaldolphins.jp>"
    assert _ablegen(client, alice, data).json()["duplicate"] is True
