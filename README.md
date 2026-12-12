# Vertragstracker

Private Web-App für Verträge, Kosten und Kündigungsfristen. Alle Verträge werden auf dem Gerät
verschlüsselt, bevor sie gespeichert werden.

**Stand:** Server und App sind eingerichtet. `npm start` öffnet weiterhin eine rein lokale Testversion ohne Server.

## Starten

    npm install   # nur beim ersten Mal
    npm start     # baut die App und öffnet http://localhost:5181

`npm test` prüft Fristen, Kosten, Klauselregeln, Verschlüsselung und Speicher.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/domain` | Fristen, Kosten, Kalenderdatei, Klauselprüfung. Ohne Oberfläche, vollständig getestet |
| `src/crypto` | Schlüssel und Verschlüsselung (Argon2id, AES-256-GCM) |
| `src/storage` | Verschlüsselte Ablage, getrennt nach Konto |
| `src/sync` | Anmeldung, Abgleich, Push |
| `src/sw.ts` | Service Worker: zeigt Push-Texte, startet die App offline |
| `src/ui` | Oberfläche |
| `supabase` | Datenbank, Serverfunktionen, Zeitplan und der Nachbau für Tests |

## Server einrichten

1. Supabase-Projekt in einer eigenen Organisation anlegen, Region Frankfurt.
2. `supabase/migrations/0001_vault.sql` anwenden, Funktionen `account` und `reminders` ohne JWT-Prüfung veröffentlichen.
3. Im Dashboard unter Authentication die freie Registrierung abschalten.
4. `supabase/cron.sql` mit der Projektkennung ausführen.
5. Adresse und Publishable Key in `.env.server` eintragen. `npm run deploy` prüft, baut und veröffentlicht über den Branch `gh-pages`.
6. Mit `supabase/einladung.sql` je Person einen Einladungscode erzeugen.

## Was der Server sieht

E-Mail-Adresse, Zahl und Größe der Einträge, Änderungszeiten, Tage der Erinnerungen und Push-Adressen.
Nicht: Vertragsdaten, Texte der Erinnerungen, Passphrase, Wiederherstellungsschlüssel.

## Regeln, die man dem Code nicht ansieht

- **Frist** ist immer der letzte Tag, an dem die Kündigung *eingegangen* sein muss (§§ 187, 188 BGB).
- **Gekündigt** ist ein Vertrag erst, wenn du die Kündigung festhältst. Danach fragt die App nach der Bestätigung: online nach 2, per E-Mail nach 7, per Brief nach 10 Tagen, dann wöchentlich (insgesamt dreimal) und noch einmal drei Tage vor Ablauf der Frist. Schreiben entstehen als PDF auf dem Gerät, verschickt wird nichts.
- **Probezeit:** Bis zum letzten kostenlosen Tag gilt eine eigene Frist (Standard: ein Tag Puffer) mit Erinnerungen 3 Tage und 1 Tag vorher und am letzten Tag. Die bezahlte Laufzeit beginnt am Tag nach der Probezeit.
- **Dokumente:** Pro Vertrag Dateien mit Art und Datum, auf dem Gerät verschlüsselt (AES-256-GCM, auch der Dateiname). Der Server sieht nur Anzahl und Größe. Höchstens 10 MB je Datei und 200 MB je Konto; Fotos werden auf 2000 Pixel verkleinert. Die Sicherung enthält sie auf Wunsch.
- **Preisverlauf:** Angekündigte Preise gelten ab ihrem Tag von selbst. Erhöht der Anbieter einseitig, nennt die App bei Telefon, Strom und Gas, Versicherung und Miete die Frist für eine Sonderkündigung (§ 57 TKG, § 41 EnWG, § 40 VVG, § 561 BGB) und erinnert 14 und 3 Tage vorher und am letzten Tag.
- **Laufend kündbar** heißt: Kündigungszyklus unter drei Monaten. Statt Fristwarnungen gibt es den Quartals-Check.
- **„Behalten“** gilt nur für genau eine Frist. Ändert sie sich, warnt die App wieder.
- **Klauselprüfung** ändert nie die berechnete Frist. § 309 Nr. 9 BGB in der Fassung vor dem 01.03.2022
  ist nur nach Sekundärquellen abgebildet.
- Das Repository wird öffentlich. Schlüssel, Sicherungen und Kalenderdateien gehören nicht hinein.
- **Abgleich:** Bei Änderungen auf zwei Geräten gilt die neuere Fassung, die App nennt den Vertrag. Änderung schlägt Löschung.
- **Erinnerungen** plant die App zwei Jahre im Voraus. Sie kommen auch, wenn sie lange geschlossen bleibt.
- **Push-Schlüssel:** Geräte mit Push speichern einen eigenen Schlüssel, der nur Erinnerungstexte öffnet, nie Verträge.
