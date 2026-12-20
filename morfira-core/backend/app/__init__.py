"""Morfira Core.

**Out of the box nothing goes outward unasked** (release review 2026-12, B9): `litellm` loads
its price table, the Anthropic headers and a blog feed from GitHub or its
docs site on import — even on an instance that knows only a local model. With these switches it
takes
the versions from the installed package. They are set here because this package is loaded before
every `litellm`
import (the plugins import it only at runtime). Whoever wants the current tables
sets the variable in the environment to `False` — `setdefault` overrides nothing.
Guard: `tests/test_aussenaufrufe_ab_werk.py`.
"""

import os

#: The litellm switches that replace a fetch on import with the bundled file.
LITELLM_OHNE_NETZ = (
    "LITELLM_LOCAL_MODEL_COST_MAP",
    "LITELLM_LOCAL_ANTHROPIC_BETA_HEADERS",
    "LITELLM_LOCAL_BLOG_POSTS",
)

for _schalter in LITELLM_OHNE_NETZ:
    os.environ.setdefault(_schalter, "True")
