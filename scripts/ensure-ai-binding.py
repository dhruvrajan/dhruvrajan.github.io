#!/usr/bin/env python3
"""Ensure Workers AI binding `AI` on Pages project dhruv-music.

Graceful when the API token lacks Pages write scope: logs and exits 0.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

PROJECT = "dhruv-music"
BINDING = "AI"


def api(method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
    token = os.environ["CLOUDFLARE_API_TOKEN"]
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}{path}"
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"errors": [{"message": raw}]}
        return e.code, parsed


def main() -> int:
    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if not token or not account:
        print("missing Cloudflare credentials; skipping AI ensure")
        return 0

    # Pages project AI bindings use deployment_configs.*.ai_bindings
    body = {
        "deployment_configs": {
            "production": {
                "ai_bindings": {
                    BINDING: {"project": "ai"},
                }
            }
        }
    }
    code, patched = api("PATCH", f"/pages/projects/{PROJECT}", body)
    if code == 403:
        print(
            f"cannot bind {BINDING} on Pages project {PROJECT}: token lacks "
            "Pages write permission. Bind Workers AI manually in the dashboard "
            f"as {BINDING}."
        )
        return 0
    if code >= 400 or not patched.get("success"):
        print("failed to bind AI on Pages project:", code, patched.get("errors"))
        print(
            "continuing deploy; bind Workers AI as AI on dhruv-music production "
            "manually if needed"
        )
        return 0

    print(f"bound {BINDING} (Workers AI) on {PROJECT} production")
    return 0


if __name__ == "__main__":
    sys.exit(main())
