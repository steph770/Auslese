"""Baut data/index.json aus den Dateien in data/editions und data/levels.

Ohne Netzwerk, läuft lokal und in der GitHub Action:  python3 scripts/build_index.py
"""
import json
from datetime import datetime, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"


def load(p: Path, default):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return default


def main():
    editions = []
    for p in sorted((DATA / "editions").glob("*.json")):
        d = load(p, {})
        editions.append({"id": p.stem, "label": d.get("label", p.stem), "published": d.get("published", "")})
    editions.sort(key=lambda e: (e["published"], e["id"]), reverse=True)

    years = sorted((p.stem.split("-", 1)[1] for p in (DATA / "levels").glob("year-*.json")), reverse=True)
    meta = load(DATA / "meta.json", {})

    out = {"editions": editions, "years": years, "meta": meta}
    idx = DATA / "index.json"
    old = load(idx, {})
    if {k: v for k, v in old.items() if k != "generated"} == out:
        print("index.json unverändert")
        return
    out["generated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    idx.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"index.json: {len(editions)} Ausgaben, Jahre {years}")


if __name__ == "__main__":
    main()
