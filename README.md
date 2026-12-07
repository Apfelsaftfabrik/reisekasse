# Reisekasse – Gruppenausgaben fair teilen

Mobile Web-App (PWA) zum Erfassen und Aufteilen von Ausgaben im Gruppenurlaub.
Kein Konto, keine Werbung, funktioniert offline und synchronisiert, sobald wieder Netz da ist.

## Was von Tricount und Splid übernommen wurde

| Funktion | Vorbild | Umsetzung |
|---|---|---|
| Beitritt per Link, ohne Konto | Tricount | Link teilen → Person wählt «Wer bist du?» |
| Offline erfassen, später synchronisieren | Splid | Alles lokal in IndexedDB, Sync im Hintergrund |
| Fremdwährungen mit automatischem Kurs | Splid | EZB-Kurs (frankfurter.dev), manuell überschreibbar |
| Ungleich aufteilen: gleich / Anteile / Beträge | beide | z.B. Paar = 2 Anteile, Kind = 0.5 |
| Minimale Ausgleichszahlungen | beide | «Erledigt» erfasst die Zahlung als Geldtransfer |
| Einnahmen (z.B. Kautionsrückzahlung) | Tricount | eigener Typ, wird anteilig gutgeschrieben |
| Geldtransfer zwischen Personen | beide | eigener Typ |
| Belegfoto | Tricount | wird komprimiert (~100 KB) und mitsynchronisiert |
| Statistik nach Kategorie / Person / Tag | Tricount | Tab «Statistik» |
| Kategorie automatisch erkennen | – | «Migros», «Hotel», «Taxi» … → Kategorie |
| «Du: +12.50» direkt in der Liste | Tricount | pro Eintrag sichtbar |
| Export | Splid | CSV (Excel, Semikolon, UTF‑8) inkl. Anteile & Salden |
| Als App installieren | – | «Zum Home-Bildschirm» (iOS/Android) |

Beträge werden intern in Rappen/Cent gerechnet; Rundungsreste werden fair verteilt (Largest-Remainder).

## Projektstruktur

```
public/                      Frontend (statisch, ohne Build-Schritt)
  index.html, app.js, style.css, sw.js, manifest.webmanifest, icons
functions/api/groups/[gid]/sync.js   Sync-API für Cloudflare Pages (D1)
schema.sql                   Datenbankschema (SQLite / D1)
wrangler.toml.example        Vorlage für Deploy per CLI (wrangler)
server.py                    Gleiche API als Python-Server (lokal / Self-Hosting)
```

## Lokal testen

```powershell
python server.py
```
→ http://localhost:8787 (Daten landen in `data/reisekasse.db`).
Zum Testen auf dem Handy im gleichen WLAN: `http://<IP-des-PCs>:8787` (ohne HTTPS laufen Offline-Modus/Installation nicht, die App selbst schon).

---

## Hosting – Empfehlung: Cloudflare Pages + D1

**Warum:** gratis für diesen Zweck, kein Server zu warten, schläft nie ein (anders als Supabase/Render-Free),
HTTPS automatisch, weltweit schnell, die Datenbank kann in Westeuropa liegen.

Free-Tier (Stand 2026, grob): 100'000 API-Aufrufe/Tag, 5 GB D1-Speicher, unbegrenzt statische Aufrufe.
Eine Reisegruppe braucht davon einen Bruchteil.

### Einrichtung (ca. 10 Minuten)

Voraussetzung: kostenloses Cloudflare-Konto und [Node.js](https://nodejs.org) (für das CLI `wrangler`).

1. **Anmelden**
   ```powershell
   npx wrangler login
   ```
2. **Datenbank anlegen** (in Westeuropa):
   ```powershell
   npx wrangler d1 create reisekasse --location=weur
   ```
   `wrangler.toml.example` nach `wrangler.toml` kopieren und die ausgegebene `database_id` eintragen.
   (Beim Weg über GitHub + Dashboard **keine** `wrangler.toml` ins Repo legen – dann gelten die Einstellungen im Dashboard.)
3. **Tabelle erstellen**
   ```powershell
   npx wrangler d1 execute reisekasse --remote --file=schema.sql
   ```
4. **Veröffentlichen**
   ```powershell
   npx wrangler pages deploy
   ```
   Beim ersten Mal nach einem Projektnamen fragen lassen → URL z.B. `https://reisekasse.pages.dev`.
5. Optional: eigene Domain unter *Pages → Custom domains*.

Alternativ geht's ohne CLI-Deploy: Ordner in ein GitHub-Repo pushen, in Cloudflare *Workers & Pages → Create → Pages → Connect to Git*
wählen (Build-Befehl leer, Output `public`), und unter *Settings → Bindings* eine D1-Datenbank mit Namen `DB` verbinden.
Danach baut jeder `git push` automatisch neu.

**Backup:** `npx wrangler d1 export reisekasse --remote --output=backup.sql` – D1 hat zusätzlich 30 Tage Time-Travel.

### Alternative: Self-Hosting mit `server.py`

Für Raspberry Pi, NAS oder einen kleinen VPS (z.B. Infomaniak, Hetzner). Nur Python 3.9+ nötig.

```bash
PORT=8787 DB_PATH=/srv/reisekasse/reisekasse.db python3 server.py
```

Davor zwingend einen HTTPS-Proxy schalten (Service Worker / Installation brauchen HTTPS), am einfachsten **Caddy**:

```
reisekasse.example.ch {
    reverse_proxy localhost:8787
}
```

Backup = die eine SQLite-Datei kopieren.

### Warum nicht …

| Option | Problem |
|---|---|
| Nur statisch (GitHub Pages, Netlify ohne Backend) | Funktioniert, aber jedes Handy hat nur seine eigenen Daten – kein Teilen |
| Supabase Free | Projekt pausiert nach 7 Tagen Inaktivität – ärgerlich zwischen Reisen |
| Firebase | Gut, aber Google-Konto, Security-Rules und SDK nötig; mehr Aufwand für gleichen Nutzen |
| Render/Railway Free | Schlafen ein (Kaltstart) bzw. kostenpflichtig |

## Datenschutz & Sicherheit

- Zugriff erfolgt wie bei Tricount über den **geheimen Link** (22 zufällige Zeichen ≈ 131 Bit). Wer den Link hat, kann lesen und schreiben.
  Link also nur in der Reisegruppe teilen.
- Es gibt keine Konten, keine E-Mail-Adressen, kein Tracking. Gespeichert werden nur Namen, Beträge, Notizen und Belegfotos.
- Wechselkurse werden direkt vom Handy bei `api.frankfurter.dev` (EZB-Daten) abgefragt – dabei werden nur Währungscodes übertragen.

## Wie der Sync funktioniert

- Jede Gruppe besteht aus Datensätzen (`meta`, Mitglieder, Einträge) mit `updatedAt`.
- Der Client schickt geänderte Datensätze an `POST /api/groups/<id>/sync` und erhält alles, was seit seinem letzten Cursor neu ist.
- Konflikte: *Last-Write-Wins pro Eintrag*. Zwei Leute können gleichzeitig verschiedene Ausgaben erfassen, ohne sich zu stören.
- Gelöschte Einträge werden als `deleted: true` markiert (Tombstone), damit alle Geräte davon erfahren.
- Sync läuft beim Öffnen, nach jeder Änderung, bei wiederkehrender Verbindung und alle 15 s, solange die Gruppe offen ist.

## Mögliche Erweiterungen

- QR-Code zum Beitreten, Push-Benachrichtigung bei neuen Einträgen
- Belegfotos in R2 statt in der Datenbank (bei sehr vielen Fotos)
- Optionaler PIN pro Gruppe
