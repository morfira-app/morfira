"""The pre-filter of the content gardener (Knowledge expansion M7, ADR-062) — pure functions.

A language model can check two sections for a contradiction, but not all against all: With
600 sections that would be 180,000 questions. The pre-filter deterministically selects the pairs
where
it pays off — two sections that resemble each other (the vector distance decides that, not
this module) **and** name different values for the same thing. Measured in spike V2 on
77 documents (5,933 sections) and on 18 hand-written note pairs:

- **Dates are no contradiction signal.** 262 of 269 conflicts of the first run were
  dates — two events have different dates, nothing is wrong with that. They stay out;
  an expired “gilt bis” (valid until) is a finding of its own (`expired_deadlines`).
- **One shared noun in the sentence is enough.** Two demanded too much: Short notes often share
  only one (“Angebot”, “Lager”); the topic is already ensured by the similarity.
- **If the value of one side also stands on the other, it is a comparison**, not a second
  statement (“894,9 s gegen 142,1 s”) — the pair drops out.
- **Durations are converted**: “30 Tage” and “6 Wochen” are different values, “1 Tag” and
  “24 h” the same.

The verdict whether it really is a contradiction is made by a model afterwards (`contradictions.py`
delivers
the pairs, Apps asks). This module only decides what is asked — and that must be the
same on every run.
"""

import hashlib
import re
from dataclasses import dataclass, field
from datetime import date

MONATE = (
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
)
_MONATE_RE = "|".join(MONATE)
_NUM = r"\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?"

#: Units per kind. The order within a kind counts: `m³` before `m`, otherwise the shorter one wins.
_UNITS = {
    "dauer": (
        r"Tage|Tagen|Tag|Wochen|Woche|Monate|Monaten|Monat|Jahre|Jahren|Jahr|Stunden|Stunde|"
        r"Std\.?|h|Minuten|Minute|min|Sekunden|Sekunde|s|ms"
    ),
    "speicher": r"GB|MB|KB|TB|GiB|MiB",
    "mass": (
        r"Kilometern|Kilometer|km|Metern|Meter|m³|m²|cm|mm|m|Grad|°|Kubikmetern|Kubikmeter|"
        r"Quadratmetern|Quadratmeter|kg|Kilogramm|Tonnen|Litern|Liter"
    ),
    "uhrzeit": r"Uhr",
    "anzahl": (
        r"Nutzer|Nutzern|User|Mitarbeiter|Mitarbeitende|Mitarbeitenden|Lizenzen|Kunden|Betriebe|"
        r"Plätze|Geräte|Dokumente|Notizen|Zeichen|Anfragen|Aufrufe|Stück|Stk\.?"
    ),
}
_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("betrag", re.compile(rf"(?:€|EUR)\s?({_NUM})|({_NUM})\s?(?:€|EUR|Euro)(?!\w)")),
    ("prozent", re.compile(rf"({_NUM})\s?(?:%|Prozent)")),
    ("uhrzeit", re.compile(r"\b(\d{1,2}:\d{2})\b")),
    *(
        (kind, re.compile(rf"(?<![\w#.-])({_NUM})(?:\s|-)?(?:{units})(?![\wäöüß])"))
        for kind, units in _UNITS.items()
    ),
)
#: Identifiers are no values: ADR, PR, migration, version, phase, port numbers.
_IDENT = re.compile(
    r"(?:ADR[- ]?|PR\s?#?|#|Mig\.?\s?|Migration\s|Version\s|v|Phase\s|Stufe\s|Port\s|:)\d[\d.]*$",
    re.IGNORECASE,
)
#: Words that do not connect two sentences in content — function words, months and the units
#: themselves (“Tage” does not connect “14 Tage Zahlungsziel” with “30 Tage Rückgabe”).
_STOP = {
    *(
        "Die Der Das Ein Eine Und Oder Mit Für Bei Nach Vor Aus Wenn Ist Sind Wird Werden Kein "
        "Keine Nicht Auch Nur Noch Schon Jetzt Heute Dann Damit Dafür Dort Hier Was Wie Wer Wo "
        "Warum Im In Am An Auf Zu Zum Zur Von Vom Es Er Sie Wir Ich Man Alle Jede Jeder Jedes "
        "Diese Dieser Dieses So Bis Ab Je Pro Ohne Gegen Über Unter Seit Statt Stand Ja Nein Neu "
        "Neue Neuer Status Beispiel"
    ).split(),
    *MONATE,
}
_UNIT_WORDS = {
    "tage",
    "tagen",
    "wochen",
    "monate",
    "monaten",
    "jahre",
    "jahren",
    "stunden",
    "minuten",
    "sekunde",
    "kilomet",
    "metern",
    "meter",
    "grad",
    "kubikme",
    "prozent",
    "euro",
}
_SECONDS = (
    (r"ms", 0.001),
    (r"s|Sekunden?", 1.0),
    (r"min|Minuten?", 60.0),
    (r"h|Std\.?|Stunden?", 3600.0),
    (r"Tag|Tagen?|Tage", 86400.0),
    (r"Wochen?", 604800.0),
    (r"Monat|Monaten?|Monate", 2592000.0),
    (r"Jahr|Jahren?|Jahre", 31536000.0),
)


@dataclass(frozen=True)
class Fact:
    """A value in the text: kind, compared value, the match verbatim, the sentence around it."""

    kind: str
    value: str
    raw: str
    match: str
    nouns: frozenset[str]
    sentence: str


@dataclass(frozen=True)
class Conflict:
    """Two values of the same kind for the same thing."""

    kind: str
    a: str
    b: str
    shared: tuple[str, ...] = field(default_factory=tuple)


def strip_code(text: str) -> str:
    """Code, inline code and link targets are no statements about the world."""
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"`[^`]*`", " ", text)
    text = re.sub(r"\]\([^)]*\)", "]", text)
    return re.sub(r"https?://\S+", " ", text)


def sentences(text: str) -> list[str]:
    """Sentences, lines and table cells — one unit each, in which a value has its context."""
    parts = re.split(r"(?<=[.!?])\s+(?=[A-ZÄÖÜ„])|\n|\s\|\s", text)
    return [part.strip() for part in parts if part.strip()]


def nouns(sentence: str) -> frozenset[str]:
    """The nouns of a sentence, shortened to seven characters (rough stem form)."""
    words = re.findall(
        r"\b[A-ZÄÖÜ][a-zäöüß]{3,}(?:-[A-ZÄÖÜa-zäöüß]+)*\b|\b[A-ZÄÖÜ]{3,}\b", sentence
    )
    return frozenset(w.lower()[:7] for w in words if w not in _STOP) - _UNIT_WORDS


def _number(raw: str) -> float:
    raw = raw.strip()
    if re.search(r"\.\d{3}", raw):
        raw = raw.replace(".", "").replace(",", ".")
    else:
        raw = raw.replace(",", ".")
    return float(raw)


def _value(kind: str, raw: str, match: str) -> str:
    if kind == "uhrzeit":
        return raw.replace(":00", "")
    number = _number(raw)
    if kind == "dauer":
        unit = match[len(raw) :].strip(" -") if match.startswith(raw) else ""
        for pattern, factor in _SECONDS:
            if re.fullmatch(pattern, unit):
                return f"{number * factor:g}s"
    return f"{number:g}"


def facts(text: str) -> list[Fact]:
    """All comparable values of a section."""
    found: list[Fact] = []
    for sentence in sentences(strip_code(text)):
        context = nouns(sentence)
        for kind, pattern in _PATTERNS:
            for m in pattern.finditer(sentence):
                raw = next(g for g in m.groups() if g)
                before = sentence[max(0, m.start() - 12) : m.start()] + raw
                if kind not in ("betrag", "prozent", "uhrzeit") and _IDENT.search(before):
                    continue
                found.append(
                    Fact(
                        kind=kind,
                        value=_value(kind, raw, m.group(0).strip()),
                        raw=raw,
                        match=m.group(0).strip(),
                        nouns=context,
                        sentence=sentence[:300],
                    )
                )
    return found


def _numbers(text: str) -> set[str]:
    return {n.replace(",", ".") for n in re.findall(_NUM, text)}


def conflicts(text_a: str, text_b: str) -> list[Conflict]:
    """The value conflicts of two sections — empty means: no candidate.

    A conflict requires the same kind, different values and at least one shared
    noun in the two sentences. If one of the values also stands in the other section, both
    only compare — then it is none."""
    plain_a, plain_b = strip_code(text_a), strip_code(text_b)
    facts_a, facts_b = facts(text_a), facts(text_b)
    numbers_a, numbers_b = _numbers(plain_a), _numbers(plain_b)
    values_a = {(f.kind, f.value) for f in facts_a}
    values_b = {(f.kind, f.value) for f in facts_b}
    out: list[Conflict] = []
    seen: set[tuple[str, str, str]] = set()
    for a in facts_a:
        for b in facts_b:
            if a.kind != b.kind or a.value == b.value:
                continue
            if (b.kind, a.value) in values_b or (a.kind, b.value) in values_a:
                continue  # both name both values — an enumeration
            if b.raw.replace(",", ".") in numbers_a or a.raw.replace(",", ".") in numbers_b:
                continue  # the number also stands over there — a comparison
            shared = a.nouns & b.nouns
            if not shared:
                continue
            key = (a.kind, a.value, b.value)
            if key in seen:
                continue
            seen.add(key)
            out.append(Conflict(kind=a.kind, a=a.match, b=b.match, shared=tuple(sorted(shared))))
    return out


def has_facts(text: str) -> bool:
    """Whether a section carries a comparable value at all — the pre-selection before the
    vector comparison (in V2 that applied to every fourth section)."""
    return bool(facts(text))


def content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def pair_key(text_a: str, text_b: str) -> str:
    """The key of a pair is its **content**, not the ID of the sections: A verdict
    holds for exactly these two versions. If someone changes one side, the pair is new — and is
    asked
    anew. The order does not count."""
    first, second = sorted([content_hash(text_a), content_hash(text_b)])
    return hashlib.sha256(f"{first}|{second}".encode()).hexdigest()


# ---------------------------------------------------------------- Deadlines in the past

_FRIST = re.compile(
    r"\b(?:gilt|gültig|befristet|läuft|laufen|endet|enden|verlängert|Frist|spätestens|bis)\b"
    r"[^.\n|]{0,40}?\bbis\s+(?:Ende\s+|zum\s+|einschließlich\s+)?"
    rf"(\d{{1,2}}\.\d{{1,2}}\.\d{{4}}|(?:{_MONATE_RE})\s\d{{4}}|Q[1-4]\s?\d{{4}}|\d{{4}})\b"
)
#: A quoted “gilt bis 2025” is an example, not a deadline — in V2 the only hit of the
#: entire data was exactly such a quote.
_QUOTED = re.compile(r"„[^“]*“|\"[^\"]*\"|»[^«]*«")


def _deadline_end(raw: str) -> date | None:
    """The first day **after** the deadline — before that it has not expired."""
    if m := re.fullmatch(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", raw):
        try:
            return date.fromordinal(date(int(m[3]), int(m[2]), int(m[1])).toordinal() + 1)
        except ValueError:
            return None
    if m := re.fullmatch(rf"({_MONATE_RE})\s(\d{{4}})", raw):
        month = MONATE.index(m[1]) + 1
        return date(int(m[2]) + (month == 12), month % 12 + 1, 1)
    if m := re.fullmatch(r"Q([1-4])\s?(\d{4})", raw):
        quarter = int(m[1])
        return date(int(m[2]) + (quarter == 4), (quarter * 3) % 12 + 1, 1)
    if re.fullmatch(r"\d{4}", raw) and 1990 < int(raw) < 2100:
        return date(int(raw) + 1, 1, 1)
    return None


@dataclass(frozen=True)
class Deadline:
    """An expired deadline: the match, the sentence and the last valid day before it."""

    match: str
    sentence: str
    ended: date


def expired_deadlines(text: str, today: date) -> list[Deadline]:
    """Deadlines in the text that expired before `today` — “gilt bis 31.12.2025”."""
    out: list[Deadline] = []
    seen: set[str] = set()
    for sentence in sentences(strip_code(text)):
        unquoted = _QUOTED.sub(" ", sentence)
        for m in _FRIST.finditer(unquoted):
            end = _deadline_end(m[1])
            if end is None or end > today:
                continue
            if sentence in seen:
                continue
            seen.add(sentence)
            out.append(
                Deadline(
                    match=m.group(0),
                    sentence=sentence[:300],
                    ended=date.fromordinal(end.toordinal() - 1),
                )
            )
    return out
