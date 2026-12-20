"""ChatMessage.text_content(): text consumers (routing, retrieval, run log) never see the
raw multimodal block array — strings are identity, block arrays reduce to text blocks."""

from app.pluginkernel.contracts import ChatMessage


def test_text_content_identity_on_plain_string():
    assert ChatMessage(role="user", content="Hallo Welt").text_content() == "Hallo Welt"


def test_text_content_reduces_block_array_to_text_blocks():
    message = ChatMessage(
        role="user",
        content=[
            {"type": "text", "text": "Was zeigt"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,x"}},
            {"type": "text", "text": "dieses Bild?"},
        ],
    )
    assert message.text_content() == "Was zeigt dieses Bild?"


def test_text_content_empty_for_image_only_content():
    message = ChatMessage(role="user", content=[{"type": "image_url", "image_url": {"url": "u"}}])
    assert message.text_content() == ""
