#!/usr/bin/env bash
# Login body for the dev login of the scripts (ADR 0163).
#
# The password is no longer a fixed `dev`: the dev login needs ALLOW_DEV_LOGIN=1 and a password of its
# own (at least twelve characters). It is in the .env as APPS_DEV_LOGIN_PASSWORD (generated
# by scripts/bootstrap.sh); DEV_LOGIN_PASSWORD in the environment takes precedence. The body is built
# through Python so that special characters in the password do not break the JSON.
#
# The body names the login route (`"provider": "local"`). If several password logins are active —
# for example `APPS_AUTH_PROVIDER=local,konten` for local user accounts (Apps ADR 0280) —,
# `POST /api/auth/login` rejects a body without `provider` with 400; without the field the
# seeds of that time failed on every instance with accounts (2026-10-17). Since Apps ADR 0451 no
# operations script logs in anymore — the library remains the one way for every future one. If only the
# dev login is active, the field changes nothing.
#
#   . scripts/lib/dev-login.sh
#   curl … -d "$(suite_dev_login_body)"

suite_dev_login_body() {
  DEV_PW="${DEV_LOGIN_PASSWORD:-${APPS_DEV_LOGIN_PASSWORD:-}}" python3 -c \
    'import json, os; print(json.dumps({"username": "admin", "password": os.environ["DEV_PW"], "provider": "local"}))'
}
