"""Sucht Cover-Bilder für alle Empfehlungen und speichert ihre Adressen in data/covers.json.

Quellen je Kategorie (in dieser Reihenfolge):
  filme, serien : TMDB (über die IMDb-ID oder Titelsuche), Staffelposter wenn "Staffel N" im Titel
  musik         : iTunes-Albumcover, dann MusicBrainz + Cover Art Archive
  ps5           : Steam (Hochformat-Bild), dann Wikipedia
  brettspiele   : BoardGameGeek (Bild der Spielseite), dann Wikipedia

Gespeichert werden nur Adressen, keine Bilder. Nicht Gefundenes wird nach zwei Tagen erneut versucht.
Handkorrekturen: data/cover_overrides.json  {"<id>": "<bild-url>"}

Umgebungsvariablen: TMDB_API_KEY (für Filme/Serien), BGG_TOKEN (optional, BGG-XML-API)
"""
import html
import json
import os
import re
import sys
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path
from urllib.parse import quote

import requests

DATA = Path(__file__).resolve().parent.parent / "data"
UA = "Auslese/1.0 (+https://github.com/steph770/Auslese)"
S = requests.Session()
S.headers["User-Agent"] = UA
TMDB_KEY = os.environ.get("TMDB_API_KEY", "").strip()
BGG_TOKEN = os.environ.get("BGG_TOKEN", "").strip()
RETRY_AFTER = timedelta(days=2)
MAX_LOOKUPS = 120
NOW = datetime.now(timezone.utc)
TODAY = NOW.strftime("%Y-%m-%d")


def log(*a):
    print(*a, flush=True)


def load(p: Path, default):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return default


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    s = s.replace("&", " and ")
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def sim(a: str, b: str) -> float:
    a, b = norm(a), norm(b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if a in b or b in a:
        return 0.9
    return SequenceMatcher(None, a, b).ratio()


def get(url, **kw):
    kw.setdefault("timeout", 20)
    for i in range(3):
        try:
            r = S.get(url, **kw)
            if r.status_code in (429, 503):
                time.sleep(2 + i * 3)
                continue
            return r
        except requests.RequestException as e:
            log("  Netzfehler", url[:80], e.__class__.__name__)
            time.sleep(2)
    return None


def image_ok(url: str) -> bool:
    try:
        r = S.head(url, timeout=15, allow_redirects=True)
        if r.status_code == 405:
            r = S.get(url, timeout=15, stream=True)
        return r.status_code == 200 and r.headers.get("content-type", "").startswith("image")
    except requests.RequestException:
        return False


def search_title(item) -> str:
    t = item.get("search_title") or item.get("title") or ""
    t = re.sub(r"\s*\([^)]*\)\s*", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def season_no(item):
    m = re.search(r"(?:Staffel|Season|Teil|Part)\s+(\d+)", item.get("title", ""), re.I)
    return int(m.group(1)) if m else None


def year_of(item):
    m = re.match(r"(\d{4})", item.get("release_date") or "")
    return int(m.group(1)) if m else None


# ---------------- TMDB ----------------
def tmdb(path, **params):
    if not TMDB_KEY:
        return None
    headers = {}
    if TMDB_KEY.startswith("eyJ"):  # API-Lesezugriffstoken (langer Schlüssel)
        headers["Authorization"] = f"Bearer {TMDB_KEY}"
    else:  # API-Schlüssel (kurzer Schlüssel)
        params["api_key"] = TMDB_KEY
    params.setdefault("language", "de-DE")
    r = get(f"https://api.themoviedb.org/3{path}", params=params, headers=headers)
    if r is None or r.status_code != 200:
        return None
    return r.json()


def tmdb_img(path, size="w342"):
    return f"https://image.tmdb.org/t/p/{size}{path}" if path else None


def tmdb_lookup(item, kind):
    """kind: 'movie' oder 'tv'"""
    tid = None
    imdb = (item.get("links") or {}).get("imdb", "")
    m = re.search(r"(tt\d+)", imdb)
    if m:
        res = tmdb(f"/find/{m.group(1)}", external_source="imdb_id") or {}
        hits = res.get("movie_results" if kind == "movie" else "tv_results") or []
        if not hits:
            hits = res.get("tv_results" if kind == "movie" else "movie_results") or []
            if hits:
                kind = "tv" if kind == "movie" else "movie"
        if hits:
            tid = hits[0]["id"]
            poster = hits[0].get("poster_path")
    if tid is None:
        q = search_title(item)
        params = {"query": q, "include_adult": "false"}
        y = year_of(item)
        if kind == "movie" and y:
            params["primary_release_year"] = y
        res = tmdb(f"/search/{kind}", **params) or {}
        best, score = None, 0
        for h in (res.get("results") or [])[:8]:
            name = h.get("title") or h.get("name") or ""
            orig = h.get("original_title") or h.get("original_name") or ""
            s = max(sim(q, name), sim(q, orig))
            if s > score:
                best, score = h, s
        if not best or score < 0.75:
            return None
        tid, poster = best["id"], best.get("poster_path")
    if kind == "tv":
        n = season_no(item)
        if n:
            se = tmdb(f"/tv/{tid}/season/{n}") or {}
            if se.get("poster_path"):
                return tmdb_img(se["poster_path"]), "tmdb"
    if not poster:
        det = tmdb(f"/{kind}/{tid}", language="en-US") or {}
        poster = det.get("poster_path")
    return (tmdb_img(poster), "tmdb") if poster else None


# ---------------- Musik ----------------
def itunes_album(item):
    artist = item.get("creator", "")
    title = search_title(item)
    for country in ("AT", "US"):
        r = get("https://itunes.apple.com/search", params={"term": f"{artist} {title}", "entity": "album", "limit": 10, "country": country})
        if r is None or r.status_code != 200:
            continue
        for h in r.json().get("results", []):
            if sim(title, h.get("collectionName", "")) >= 0.8 and sim(artist, h.get("artistName", "")) >= 0.6:
                art = h.get("artworkUrl100")
                if art:
                    return art.replace("100x100bb", "600x600bb"), "itunes"
    return None


def musicbrainz_album(item):
    artist = item.get("creator", "")
    title = search_title(item)
    q = f'releasegroup:"{title}" AND artist:"{artist}"'
    r = get("https://musicbrainz.org/ws/2/release-group/", params={"query": q, "fmt": "json", "limit": 5})
    time.sleep(1.1)
    if r is None or r.status_code != 200:
        return None
    for rg in r.json().get("release-groups", []):
        if rg.get("score", 0) < 85:
            continue
        url = f"https://coverartarchive.org/release-group/{rg['id']}/front-500"
        if image_ok(url):
            return url, "coverartarchive"
    return None


# ---------------- Spiele ----------------
def steam_game(item):
    q = search_title(item)
    r = get("https://store.steampowered.com/api/storesearch/", params={"term": q, "cc": "at", "l": "english"})
    if r is None or r.status_code != 200:
        return None
    for h in r.json().get("items", [])[:5]:
        if sim(q, h.get("name", "")) < 0.85:
            continue
        app = h["id"]
        for u in (
            f"https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/{app}/library_600x900.jpg",
            f"https://cdn.cloudflare.steamstatic.com/steam/apps/{app}/library_600x900.jpg",
            f"https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/{app}/header.jpg",
        ):
            if image_ok(u):
                return u, "steam"
    return None


def wikipedia(item, hint):
    q = search_title(item)
    for lang in ("en", "de"):
        r = get(f"https://{lang}.wikipedia.org/w/api.php", params={"action": "query", "list": "search", "srsearch": f"{q} {hint}", "srlimit": 5, "format": "json"})
        if r is None or r.status_code != 200:
            continue
        for h in r.json().get("query", {}).get("search", []):
            if sim(q, re.sub(r"\(.*?\)", "", h["title"])) < 0.8:
                continue
            s = get(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{quote(h['title'].replace(' ', '_'))}")
            if s is None or s.status_code != 200:
                continue
            j = s.json()
            src = (j.get("thumbnail") or {}).get("source") or (j.get("originalimage") or {}).get("source")
            if src:
                return src, "wikipedia"
    return None


# ---------------- Brettspiele ----------------
def bgg_id(item):
    m = re.search(r"boardgamegeek\.com/boardgame(?:expansion)?/(\d+)", (item.get("links") or {}).get("bgg", ""))
    if not m:
        for s in item.get("sources") or []:
            m = re.search(r"boardgamegeek\.com/boardgame/(\d+)", s.get("url", ""))
            if m:
                break
    return m.group(1) if m else None


def bgg_game(item):
    gid = bgg_id(item)
    if not gid:
        return None
    if BGG_TOKEN:
        r = get("https://boardgamegeek.com/xmlapi2/thing", params={"id": gid}, headers={"Authorization": f"Bearer {BGG_TOKEN}"})
        if r is not None and r.status_code == 200:
            m = re.search(r"<image>\s*(.*?)\s*</image>", r.text)
            if m:
                return html.unescape(m.group(1)), "bgg"
    r = get(f"https://boardgamegeek.com/boardgame/{gid}", headers={"Accept": "text/html"})
    if r is not None and r.status_code == 200:
        m = re.search(r'<meta[^>]+property="og:image"[^>]+content="([^"]+)"', r.text) or re.search(r'content="([^"]+)"[^>]+property="og:image"', r.text)
        if m and "geekdo-images" in m.group(1):
            return html.unescape(m.group(1)), "bgg"
    return None


def lookup(item):
    cat = item["category"]
    steps = {
        "filme": [lambda i: tmdb_lookup(i, "movie"), lambda i: wikipedia(i, "film")],
        "serien": [lambda i: tmdb_lookup(i, "tv"), lambda i: wikipedia(i, "television series")],
        "musik": [itunes_album, musicbrainz_album],
        "ps5": [steam_game, lambda i: wikipedia(i, "video game")],
        "brettspiele": [bgg_game, lambda i: wikipedia(i, "board game")],
    }.get(cat, [])
    for fn in steps:
        try:
            res = fn(item)
        except Exception as e:  # eine kaputte Quelle soll den Lauf nicht stoppen
            log("  Fehler", fn, e)
            res = None
        if res:
            return res
    return None


def all_items():
    seen = {}
    files = sorted((DATA / "editions").glob("*.json"), reverse=True) + sorted((DATA / "levels").glob("*.json"))
    for p in files:
        d = load(p, {})
        for cat, items in (d.get("items") or {}).items():
            for it in items:
                if it.get("id") and it["id"] not in seen:
                    seen[it["id"]] = dict(it, category=cat)
    return seen


def main():
    covers = load(DATA / "covers.json", {})
    overrides = {k: v for k, v in load(DATA / "cover_overrides.json", {}).items() if not k.startswith("_")}
    items = all_items()
    log(f"{len(items)} Empfehlungen, {sum(1 for v in covers.values() if v.get('url'))} mit Cover, TMDB {'ja' if TMDB_KEY else 'NEIN'}")

    for k, url in overrides.items():
        if covers.get(k, {}).get("url") != url:
            covers[k] = {"url": url, "src": "manuell", "at": TODAY}

    done = 0
    for iid, item in items.items():
        c = covers.get(iid) or {}
        if c.get("url"):
            continue
        miss = c.get("miss")
        if miss and NOW - datetime.fromisoformat(miss).replace(tzinfo=timezone.utc) < RETRY_AFTER:
            continue
        if item["category"] in ("filme", "serien") and not TMDB_KEY and miss:
            continue
        if done >= MAX_LOOKUPS:
            break
        done += 1
        res = lookup(item)
        if res:
            covers[iid] = {"url": res[0], "src": res[1], "at": TODAY}
            log(f"  + {iid}  [{res[1]}]")
        else:
            covers[iid] = {"miss": TODAY}
            log(f"  - {iid}  nichts gefunden")

    covers = dict(sorted(covers.items()))
    (DATA / "covers.json").write_text(json.dumps(covers, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    have = sum(1 for k in items if covers.get(k, {}).get("url"))
    log(f"Fertig: {have} von {len(items)} Empfehlungen haben ein Cover ({done} gesucht).")


if __name__ == "__main__":
    sys.exit(main())
