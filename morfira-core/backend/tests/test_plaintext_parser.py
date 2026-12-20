from plaintext_parser import PlaintextParser


def test_supports_text_mime_and_extensions():
    parser = PlaintextParser()
    assert parser.supports("text/plain", "notes.bin") is True
    assert parser.supports(None, "readme.txt") is True
    assert parser.supports(None, "archive.zip") is False
    assert parser.supports("application/pdf", "doc.pdf") is False


async def test_parse_decodes_utf8():
    parser = PlaintextParser()
    document = await parser.parse("Hällo Wörld".encode(), "hello.txt")
    assert document.text == "Hällo Wörld"
    assert document.metadata["filename"] == "hello.txt"
    assert document.metadata["characters"] == len("Hällo Wörld")
