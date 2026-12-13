#!/usr/bin/env python3
"""Ensure D1 database exists and is bound to Pages project as LIBRARY_DB.

Graceful when the API token lacks D1 write scope: logs a clear message and
exits 0 so static deploys still succeed. Migrations are a separate step.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

PROJECT = "dhruv-music"
DB_NAME = "dhruv-music-library"
BINDING = "LIBRARY_DB"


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
        print("missing Cloudflare credentials; skipping D1 ensure")
        return 0

    # List D1 databases
    code, listed = api("GET", "/d1/database")
    if code == 403:
        print(
            "D1 API permission denied (token needs Account.D1:Edit to auto-create/"
            f"bind {DB_NAME}). Create the database manually, bind it to Pages "
            f"project {PROJECT} as {BINDING}, then re-run. Continuing deploy."
        )
        return 0
    if code >= 400:
        print("failed to list D1 databases:", code, listed.get("errors"))
        print("continuing deploy without D1 ensure")
        return 0

    databases = (listed.get("result") or []) if listed.get("success") else []
    db_id = None
    for row in databases:
        if row.get("name") == DB_NAME:
            db_id = row.get("uuid") or row.get("id")
            break

    if not db_id:
        code, created = api("POST", "/d1/database", {"name": DB_NAME})
        if code == 403:
            print(
                f"cannot create D1 database {DB_NAME}: token lacks D1 write scope. "
                f"Create it in the dashboard, bind as {BINDING} on {PROJECT}, continue."
            )
            return 0
        if code >= 400 or not created.get("success"):
            print("failed to create D1 database:", code, created.get("errors"))
            print("continuing deploy without D1 ensure")
            return 0
        db_id = (created.get("result") or {}).get("uuid") or (
            created.get("result") or {}
        ).get("id")
        print(f"created D1 database {DB_NAME} id={db_id}")
    else:
        print(f"found D1 database {DB_NAME} id={db_id}")

    if not db_id:
        print("no database id; skipping Pages binding")
        return 0

    # Patch Pages project production d1_databases binding.
    # Keep existing env_vars untouched by only sending d1_databases.
    body = {
        "deployment_configs": {
            "production": {
                "d1_databases": {
                    BINDING: {"id": db_id},
                }
            }
        }
    }
    code, patched = api("PATCH", f"/pages/projects/{PROJECT}", body)
    if code == 403:
        print(
            f"cannot bind {BINDING} on Pages project {PROJECT}: token lacks "
            "Pages write / D1 bind permission. Bind manually in the dashboard."
        )
        return 0
    if code >= 400 or not patched.get("success"):
        print("failed to bind D1 on Pages project:", code, patched.get("errors"))
        print("continuing deploy; bind LIBRARY_DB manually if needed")
        return 0

    print(f"bound {BINDING} -> {DB_NAME} ({db_id}) on {PROJECT} production")
    # Write id for subsequent migrate step / wrangler
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"database_id={db_id}\n")
    print(db_id)
    return 0


if __name__ == "__main__":
    sys.exit(main())
