---
source:
  start:
    "78e6646d23bafc62"
  "#when-a-new-version-is-out":
    "d311cf916f598c83"
  "#a-mac-copy-from-the-downloads-page":
    "fd5b2b314d8b1410"
  "#a-mac-copy-from-homebrew":
    "c6ad36d0920072a7"
  "#linux":
    "e0ce30057f1435ea"
  "#windows":
    "87eab9a58ad7fddf"
  "#stable-or-alpha":
    "0f0cd436ad84740e"
  "#your-other-computers-and-your-phone":
    "1405c36a95fea1a7"
  "#remove-infinitary":
    "6e29f8f528dc984c"
  "#what-deletes-your-saved-work":
    "349e8a9a01aed78c"
  "#reset-infinitary":
    "a7ac295a17a2ec48"
title: Infinitary aktualisieren und entfernen
description: Wie jede Art von Installation eine neue stabile Version bekommt und wie du Infinitary entfernst, ohne deine gespeicherte Arbeit zu verlieren.
---

Infinitary sucht alle paar Stunden nach einer neuen stabilen Version.
Das Suchen lädt nichts herunter, und nichts wird installiert, bevor du es willst.
Ein Update behält deine gespeicherte Arbeit.

## Wenn eine neue Version da ist {#when-a-new-version-is-out}

Oben rechts im Fenster erscheint eine runde Schaltfläche mit einem Pfeil nach unten.
Halte den Zeiger darauf, um „Update verfügbar“ und die Nummer der neuen Version zu lesen, und drück darauf, um zu sehen, was als Nächstes zu tun ist.
Einstellungen → **Allgemein** zeigt dasselbe unter **Version**.

Um selbst zu suchen, nimm eines davon:

- **Nach Updates suchen** unter **Version** in Einstellungen → **Allgemein**.
- **Nach Updates suchen** in der Befehlssuche.
- Auf einem Mac **Nach Updates suchen …** im Infinitary-Menü.

Was als Nächstes zu tun ist, hängt davon ab, wie du Infinitary installiert hast.

## Eine Mac-Kopie von der Download-Seite {#a-mac-copy-from-the-downloads-page}

1. Drück **Aktualisieren und neu starten**.
2. Infinitary lädt die neue Version herunter und prüft ihre Prüfsumme und ihre Apple-Signatur.
3. Es sichert die Arbeit deiner Crew.
   Laufende Arbeit beendet zuerst, was sie gerade tut, damit nichts verloren geht.
4. Infinitary startet mit der neuen Version neu und setzt die Arbeit fort, die das Update angehalten hat.

Solange es auf laufende Arbeit wartet, lässt dich **Später aktualisieren** das Update verschieben, bis du es wieder wählst.
Deine Arbeit läuft weiter.

Läuft nach 2 Minuten noch Arbeit, hält Infinitary sie an, wo sie steht, und aktualisiert.
Diese Arbeit geht nach dem Neustart weiter.

Wenn Infinitary den Neustart nicht abschließen konnte, heißt die Schaltfläche **Neu starten**.
Drück sie noch einmal, sobald deine laufende Arbeit stoppt.

Infinitary aktualisiert sich nur aus dem Ordner „Programme“ heraus.
Wenn es vom Disk-Image läuft, zieh es in „Programme“, wirf das Disk-Image aus und öffne die Kopie in „Programme“.

## Eine Mac-Kopie von Homebrew {#a-mac-copy-from-homebrew}

Eine Kopie, die du mit Homebrew installiert hast, wird über Homebrew aktualisiert.
Der Hinweis zeigt den Befehl, mit **Befehl kopieren**:

```sh wrap
brew update && brew upgrade --cask infinitary-labs/tap/infinitary
```

Führ ihn im Terminal aus.
Homebrew beendet Infinitary, während es es ersetzt, öffne Infinitary also wieder, wenn es fertig ist.

## Linux {#linux}

- **Ubuntu, Debian, Fedora und openSUSE**, aus dem .deb- oder .rpm-Paket: Drück **Installieren**.
  Infinitary lädt die neue Version herunter, prüft sie, sichert die Arbeit deiner Crew und fragt nach deinem Passwort, dann startet es wieder.
  Damit es nicht mehr nach deinem Passwort fragt, setz einmal das Häkchen bei **Updates ab jetzt ohne Passwort installieren** neben **Installieren**.
  Dein Passwort wird dieses eine Mal abgefragt, und spätere Updates installieren sich ohne Passwort, auch von einem anderen Computer aus und auf einem Computer, den du hinzugefügt hast.
  Auf einem Computer ohne Bildschirm führ die Zeile, die Einstellungen → **Allgemein** unter **Version** zeigt, mit **Zeile kopieren** einmal in einem Terminal dort aus.
  **Ausschalten** unter **Version** fragt ab dem nächsten Update wieder nach dem Passwort, und wenn du Infinitary entfernst, entfällt auch die Erlaubnis.
- **Ein AppImage**: Drück **Installieren**.
  Infinitary ersetzt die AppImage-Datei durch die neue Version und startet wieder, ohne Passwort.
  Es muss den Ordner ändern können, in dem das AppImage liegt.
- **Arch, Omarchy und NixOS** werden über ihre eigene Paketverwaltung aktualisiert.
  Der Hinweis zeigt den Befehl, mit **Befehl kopieren**; führ ihn in einem Terminal aus.

Wenn das Installieren nicht abgeschlossen werden kann, ändert sich nichts, und die Arbeit deiner Crew läuft weiter.
Der Hinweis zeigt dann einen Befehl, der dieselbe Version von Hand installiert.

## Windows {#windows}

1. Drück **Aktualisieren und neu starten**.
2. Infinitary lädt den neuen Installer herunter, prüft seine Prüfsumme und sichert die Arbeit deiner Crew.
3. Infinitary schließt sich, der Installer ersetzt es, und Infinitary öffnet sich wieder mit der neuen Version.

Wenn das Installieren nicht abgeschlossen werden kann, ändert sich nichts, und die Arbeit deiner Crew läuft weiter.

## Stabil oder Alpha {#stable-or-alpha}

Einstellungen → **Allgemein** hat unter **Version** eine Zeile **Update-Kanal**, auf einer Mac-Kopie von der Download-Seite, unter Windows und unter Linux aus dem .deb- oder .rpm-Paket oder als AppImage.
**Stabil** folgt den veröffentlichten Versionen, und **Alpha** bringt auch frühe Versionen.
Ein Kanalwechsel installiert nie eine ältere Version: Auf einer Alpha, die neuer als die letzte stabile Version ist, wartet **Stabil** auf die nächste stabile Version.
Eine Kopie von Homebrew, Arch, Omarchy oder NixOS folgt dem Kanal, den ihr Paket installiert hat.

## Deine anderen Computer und dein Telefon {#your-other-computers-and-your-phone}

Ein Computer, den du hinzugefügt hast, wird von dem Computer aus aktualisiert, auf dem dein erster Offizier lebt.
Wenn er sich mit einer älteren Version verbindet, bekommt er die Version jenes Computers von selbst.
Seine laufende Arbeit wird zuerst gespeichert und geht danach weiter.
Wenn er sich nicht von selbst aktualisieren kann, etwa weil das Update dort nach einem Passwort fragt, fragt dich stattdessen eine Karte.
Ein Ubuntu- oder Fedora-Computer, dessen Updates sich ohne Passwort installieren, wie oben unter Linux, aktualisiert sich von selbst.
Bis er aktualisiert ist, wartet eine Aufgabe, die dort die neuere Version braucht: Sie bleibt offen, die Aktivität sagt einmal, dass sie auf das Update jenes Computers wartet, und sie geht von selbst weiter, sobald er aktualisiert ist.
In Einstellungen → **Geräte** zeigt ein Computer mit einer anderen Version in seiner Zeile **Angleichen**.
Drück darauf, um ihn auf die Version dieses Computers zu bringen, ob diese Version neuer oder älter ist.

Die App, die auf einem Computer geöffnet ist, der deinen ersten Offizier steuert, folgt derselben Version.
Wenn sie älter ist, holt sie sich diese Version von selbst und startet damit neu, sobald niemand sie dort benutzt.
Ihre Zeile in Einstellungen → **Geräte** sagt, wie weit sie ist, und **App aktualisieren** holt die Version sofort.
Worte, die dort getippt und noch nicht gesendet wurden, halten den Neustart auf, bis sie gesendet oder gelöscht sind.
Eine Kopie von Homebrew führt ihr Homebrew-Upgrade aus, sobald Homebrew diese Version anbietet, und ein AppImage ersetzt seine Datei.
Wenn sich diese App nicht von selbst aktualisieren kann, etwa eine Kopie aus einem .deb- oder .rpm-Paket, das nach einem Passwort fragt, sagen ihre Zeile und eine Karte, was dort zu tun ist.

Von einem Computer aus, der deinen ersten Offizier steuert, kannst du auch den Computer aktualisieren, auf dem dein erster Offizier lebt.
Einstellungen → **Allgemein** hat eine Zeile für Infinitary auf jenem Computer.
Wenn jener Computer ein Update bereit hat, drück die Schaltfläche mit seinem Namen und **aktualisieren**.
Infinitary fragt zuerst: Es nennt die laufende Arbeit, die vor dem Neustart fertig wird, und sagt, dass jemand an jenem Computer sein muss, falls die neue Version nicht startet.
Während diese Arbeit gespeichert wird, verschiebt **Später aktualisieren** das Update.
Auch dein Telefon kann dieses Update starten, nachdem es dich zuerst gefragt hat.
Siehe [Deine anderen Computer](/de/your-other-computers/) und [iPhone und iPad](/de/iphone-and-ipad/).

## Infinitary entfernen {#remove-infinitary}

Wenn du die App entfernst, bleibt deine gespeicherte Arbeit erhalten, sodass du beim erneuten Installieren von Infinitary dort weitermachst, wo du aufgehört hast.
Wenn dieser Computer Arbeit für einen anderen ausführt, drück vorher **Verlassen** in Einstellungen → **Geräte**.

- **Eine Mac-Kopie von der Download-Seite**: Beende Infinitary und zieh es aus „Programme“ in den Papierkorb.
- **Eine Mac-Kopie von Homebrew**: Führ `brew uninstall --cask infinitary` im Terminal aus.
  Häng nie `--zap` an: Es löscht deine gespeicherte Arbeit.
- **Linux**: Entfern das Paket mit dem Software-Installer oder der Paketverwaltung, mit dem du es installiert hast.
  Bei einem AppImage lösch die Datei.
- **Windows**: Wähl in den Windows-Einstellungen → **Apps** → **Installierte Apps** im Menü von Infinitary **Deinstallieren**.

Deine gespeicherte Arbeit liegt auf einem Mac in `~/Library/Application Support/infinitary`, unter Linux in `~/.config/infinitary` und unter Windows in `%APPDATA%\infinitary`.

### Was deine gespeicherte Arbeit löscht {#what-deletes-your-saved-work}

Diese Schritte löschen diesen Ordner, und was Infinitary dort aufbewahrt hat, geht mit:

- `brew uninstall --zap`.
- Ein Deinstallationsprogramm, das auch die Hilfsdateien einer App entfernt.
- Den Ordner selbst in den Papierkorb zu legen oder ihn zu löschen.
- **Infinitary zurücksetzen**, das für einen Neuanfang da ist: siehe [Infinitary zurücksetzen](#reset-infinitary).

Auf einem Computer, der Arbeit für einen anderen ausführt, enthält dieser Ordner den eigenen Schlüssel des Computers, seine Arbeitskopien und die Dateien seiner Aufgaben.
Ohne ihn verbindet sich der Computer erneut als neuer Eintrag, und Arbeit, die er noch nicht zurückgebracht hatte, bleibt verloren.
Siehe [Ein Computer steht zweimal in der Liste](/de/troubleshooting/#a-computer-is-listed-twice).

## Infinitary zurücksetzen {#reset-infinitary}

**Infinitary zurücksetzen**, eine Zeile in Einstellungen → **Allgemein**, setzt Infinitary auf diesem Computer in den Zustand direkt nach der Installation zurück und behält die App.
Es löscht alles, was Infinitary auf diesem Computer aufbewahrt, darunter Aufgaben, Anmeldungen, Geheimnisse, Einstellungen und gekoppelte Geräte.
Projekte in deinen eigenen Ordnern behalten jede Datei und jeden Commit.
Um nur Aufgaben zu löschen, nutze **Aufgabendaten endgültig löschen**, die Zeile darüber.

1. Drück **Zurücksetzen**.
   Infinitary sagt, was es löscht und wie viele offene Aufgaben beendet werden.
2. Drück **Infinitary zurücksetzen**, oder **Alles behalten**, um nichts zu ändern.
3. Bestätige, dass du es bist, so wie dein Computer es verlangt, etwa mit Touch ID oder deinem Passwort.
4. Infinitary wird beendet und öffnet sich dann mit dem Willkommensbildschirm, wie frisch installiert.

Ein Computer, der Arbeit für einen anderen ausführt, verlässt jenen Computer als Teil seines Zurücksetzens.
Auf einem Computer, der deinen ersten Offizier steuert, setzt die Zeile Infinitary auf beiden Computern zurück: auf diesem und auf dem Computer, auf dem dein erster Offizier lebt.
Wenn jener Computer nicht antwortet, wird auf keinem von beiden etwas zurückgesetzt.

Wenn sich Infinitary nicht öffnen lässt, kannst du es trotzdem zurücksetzen: siehe [Infinitary konnte nicht starten](/de/troubleshooting/#infinitary-could-not-start).
