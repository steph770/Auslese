# Die Auslese

Wöchentlich kuratierte Tipps zu Serien, Filmen, Musik (Alben), PS5-Spielen und Brettspielen, auf drei Stufen: Woche, 30 Tage, Jahr. Die Auswahl recherchiert Claude jeden Freitagabend und schreibt sie in `data/`.

## Ablauf

1. **Freitagabend:** Claude recherchiert, schreibt eine neue Ausgabe nach `data/editions/<Jahr>-W<KW>.json`, aktualisiert `data/levels/month.json`, `data/levels/year-<Jahr>.json` und `data/meta.json`, baut `data/index.json` (`python3 scripts/build_index.py`) und lädt alles hoch.
2. **Danach automatisch:** Die GitHub Action „Cover und Merkliste aktualisieren“ (`.github/workflows/update.yml`) sucht für neue Titel die Cover und speichert deren Adressen in `data/covers.json`. Sie läuft außerdem täglich in der Früh und Freitag kurz vor dem Wochenlauf und exportiert dabei die Merkliste aus Firebase nach `data/feedback.json`.
3. **Die Seite** (`index.html`, `app.js`) lädt diese Dateien. Merken und Markieren läuft über Firebase (`feedback.js`).

Von Hand starten: Reiter **Actions** → „Cover und Merkliste aktualisieren“ → **Run workflow**.

## Cover-Quellen

| Kategorie | Quelle |
|---|---|
| Filme, Serien | TMDB (über die IMDb-ID), bei „Staffel N“ das Staffelposter; Ersatz Wikipedia |
| Musik | Apple Music (iTunes-Suche), Ersatz MusicBrainz + Cover Art Archive |
| PS5 | Steam, Ersatz Wikipedia |
| Brettspiele | BoardGameGeek, Ersatz Wikipedia |

Falsches oder fehlendes Cover: in `data/cover_overrides.json` die id der Empfehlung mit einer Bild-URL eintragen.

## Einrichtung (einmalig)

- Repository-Secrets unter Settings → Secrets and variables → Actions: `TMDB_API_KEY`, `AUSLESE_CODE` (persönlicher Code der Merkliste), optional `BGG_TOKEN` (BGG-XML-API).
- Settings → Pages → „Deploy from a branch“ → Branch `main`, Ordner `/ (root)`.
- Firestore-Regel im Projekt nonstopkino:
  ```
  match /auslese/{code}/feedback/{item} {
    allow read, write: if code == "<AUSLESE_CODE>";
  }
  ```
- Persönlicher Link (einmal pro Gerät öffnen): `https://steph770.github.io/Auslese/?code=<AUSLESE_CODE>`

Dieses Projekt nutzt die TMDB-API, ist aber nicht von TMDB unterstützt oder zertifiziert. Texte sind eigene Zusammenfassungen, Wertungen und Cover gehören den jeweiligen Quellen.
