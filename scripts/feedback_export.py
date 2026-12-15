"""Liest die Merkliste (Firestore) und schreibt sie nach data/feedback.json,
damit der wöchentliche Lauf deine Markierungen berücksichtigen kann.

Umgebungsvariable: AUSLESE_CODE (persönlicher Code, als Repo-Secret hinterlegt)
"""
import json
import os
import re
import sys
from pathlib import Path

import requests

DATA = Path(__file__).resolve().parent.parent / "data"
ROOT = Path(__file__).resolve().parent.parent


def firebase_cfg():
    txt = (ROOT / "firebase-config.js").read_text(encoding="utf-8")
    get = lambda k: re.search(rf'{k}:\s*"([^"]+)"', txt).group(1)
    return get("projectId"), get("apiKey")


def plain(v):
    if "stringValue" in v:
        return v["stringValue"]
    if "integerValue" in v:
        return int(v["integerValue"])
    if "doubleValue" in v:
        return v["doubleValue"]
    if "booleanValue" in v:
        return v["booleanValue"]
    if "nullValue" in v:
        return None
    if "timestampValue" in v:
        return v["timestampValue"]
    if "arrayValue" in v:
        return [plain(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v:
        return {k: plain(x) for k, x in v["mapValue"].get("fields", {}).items()}
    return None


def status(msg):
    print(msg)
    (DATA / "feedback_status.txt").write_text(msg + "\n", encoding="utf-8")


def main():
    code = os.environ.get("AUSLESE_CODE", "").strip()
    if not code:
        status("Kein AUSLESE_CODE gesetzt, Export übersprungen.")
        return 0
    project, key = firebase_cfg()
    base = f"https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/documents/auslese/{code}/feedback"
    out, token = {}, None
    while True:
        params = {"pageSize": 300, "key": key}
        if token:
            params["pageToken"] = token
        r = requests.get(base, params=params, timeout=30)
        if r.status_code != 200:
            status(f"Firestore antwortet {r.status_code}. Prüfen: Firebase-Regel für auslese/<code>/feedback veröffentlicht?")
            return 0
        j = r.json()
        for doc in j.get("documents", []):
            iid = doc["name"].rsplit("/", 1)[-1]
            out[iid] = {k: plain(v) for k, v in doc.get("fields", {}).items()}
        token = j.get("nextPageToken")
        if not token:
            break
    out = dict(sorted(out.items()))
    (DATA / "feedback.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    counts = {}
    for v in out.values():
        counts[v.get("status")] = counts.get(v.get("status"), 0) + 1
    status(f"Merkliste exportiert: {len(out)} Einträge {counts}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
