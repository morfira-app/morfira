"""Where a model sends its data — `local` (in the house) or `external` (leaves it).

Core ADR-050. The same rule as in Morfira
(`packages/builder-shared/src/datenort.ts`, Apps ADR 0186); both run against the shared
test cases `shared/pii/datenort-testfaelle.json`, otherwise Apps and Core would classify the same
address differently.

**The default comes from the text of the address**, without name resolution: loopback, private
networks (RFC 1918, `fc00::/7`, link-local) and service names without a dot (`ollama`, `vllm` —
the neighbors in the bundle) ⇒ `local`; everything else ⇒ `external`. When in doubt external —
the classification under which data is protected. The admin can set it on the model
(`llm_models.data_location`).

Without `api_base`, LiteLLM addresses the provider of the model name (`gpt-4o-mini` → OpenAI),
so external. The only exception are the Ollama prefixes: without an address LiteLLM asks
`localhost:11434` there.

Pure functions, no imports from the core.
"""

from __future__ import annotations

import re

DATA_LOCATIONS: tuple[str, ...] = ("local", "external")

# LiteLLM prefixes that address a local service without `api_base` (default localhost:11434).
_LOKALE_PRAEFIXE: tuple[str, ...] = ("ollama/", "ollama_chat/")

_IPV4 = re.compile(r"^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$")
_SCHEMA_UND_AUTORITAET = re.compile(r"^[a-z][a-z0-9+.-]*://([^/?#]*)", re.IGNORECASE)
_DIENSTNAME = re.compile(r"^[a-z][a-z0-9-]*$")
_HEX_ANFANG = re.compile(r"^[0-9a-f]*")


def _ipv4_lokal(host: str) -> bool | None:
    m = _IPV4.match(host)
    # A browser reads leading zeros as octal (`010.0.0.1` = 8.0.0.1) — then no `local` default.
    if m is None or any(len(o) > 1 and o.startswith("0") for o in m.groups()):
        return None
    a, b = int(m.group(1)), int(m.group(2))
    return (
        a == 127  # Loopback
        or a == 10  # RFC 1918
        or (a == 172 and 16 <= b <= 31)
        or (a == 192 and b == 168)
        or (a == 169 and b == 254)  # link-local
    )


def _ipv6_lokal(host: str) -> bool:
    """IPv6 without brackets, lower case. Unusual spellings fall back to `external`."""
    if host == "::1":
        return True
    # IPv4-mapped, as dotted form or as a URL parser writes it (`::ffff:a00:1`).
    punkt = re.match(r"^::ffff:([0-9.]+)$", host)
    if punkt:
        return _ipv4_lokal(punkt.group(1)) is True
    gemappt = re.match(r"^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$", host)
    if gemappt:
        hi, lo = int(gemappt.group(1), 16), int(gemappt.group(2), 16)
        return _ipv4_lokal(f"{hi >> 8}.{hi & 255}.{lo >> 8}.{lo & 255}") is True
    # Like `parseInt(…, 16)` in Apps: the leading hex digits of the first group, otherwise 0.
    anfang = _HEX_ANFANG.match(host.split(":")[0])
    erste = int(anfang.group(), 16) if anfang and anfang.group() else 0
    return (erste & 0xFE00) == 0xFC00 or (erste & 0xFFC0) == 0xFE80  # fc00::/7, fe80::/10


def _host_of(adresse: str) -> str | None:
    """The host name, lower case — without scheme, credentials, port and path; for IPv6 without
    brackets. `None` if none can be read."""
    m = _SCHEMA_UND_AUTORITAET.match(adresse.strip())
    if m is None:
        return None
    autoritaet = m.group(1)
    autoritaet = autoritaet[autoritaet.rfind("@") + 1 :].lower()
    if autoritaet.startswith("["):
        zu = autoritaet.find("]")
        return autoritaet[1:zu] if zu > 1 else None
    host = re.sub(r":[0-9]*$", "", autoritaet)
    return host or None


def location_of_address(adresse: str | None) -> str:
    """The default from an address; missing or unreadable ⇒ `external`."""
    if not adresse:
        return "external"
    host = _host_of(adresse)
    if host is None:
        return "external"
    if ":" in host:
        return "local" if _ipv6_lokal(host.split("%")[0]) else "external"
    if host == "localhost" or host.endswith(".localhost"):
        return "local"
    v4 = _ipv4_lokal(host)
    if v4 is not None:
        return "local" if v4 else "external"
    # A service name of the bundle is a single DNS label that begins with a letter. Only
    # digits (`134744072`) or `0x…` a browser reads as an IPv4 number — those stay external.
    if _DIENSTNAME.match(host):
        return "local"
    return "external"


def default_data_location(api_base: str | None, litellm_model: str) -> str:
    """The default of a model: from `api_base`, without an address from the LiteLLM prefix."""
    if api_base:
        return location_of_address(api_base)
    return "local" if litellm_model.startswith(_LOKALE_PRAEFIXE) else "external"


def effective_data_location(
    festgelegt: str | None, api_base: str | None, litellm_model: str
) -> str:
    """The admin's setting, otherwise the default."""
    if festgelegt is not None and festgelegt in DATA_LOCATIONS:
        return festgelegt
    return default_data_location(api_base, litellm_model)
