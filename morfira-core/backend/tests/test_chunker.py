from app.knowledge.chunker import chunk_text


def test_short_text_single_chunk():
    assert chunk_text("Hallo Welt", 100, 10) == ["Hallo Welt"]


def test_empty_text():
    assert chunk_text("   ", 100, 10) == []


def test_chunks_respect_size():
    text = " ".join(f"wort{i}" for i in range(200))
    chunks = chunk_text(text, 80, 20)
    assert len(chunks) > 1
    assert all(len(chunk) <= 80 for chunk in chunks)


def test_overlap_carries_words():
    text = " ".join(f"wort{i}" for i in range(100))
    chunks = chunk_text(text, 60, 15)
    for previous, current in zip(chunks, chunks[1:], strict=False):
        # The next chunk starts with the word-aligned tail of the previous one.
        assert current.split()[0] in previous.split()[-4:]


def test_no_overlap_when_zero():
    text = " ".join(f"w{i}" for i in range(100))
    chunks = chunk_text(text, 40, 0)
    seen: set[str] = set()
    for chunk in chunks:
        for word in chunk.split():
            assert word not in seen
            seen.add(word)


def test_full_coverage():
    words = [f"token{i}" for i in range(150)]
    chunks = chunk_text(" ".join(words), 70, 0)
    joined = " ".join(chunks)
    for word in words:
        assert word in joined


def test_hard_split_for_long_words():
    chunks = chunk_text("x" * 500, 100, 0)
    assert all(len(chunk) <= 100 for chunk in chunks)
    assert sum(len(c) for c in chunks) == 500
