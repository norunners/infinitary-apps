---
source:
  start:
    "d3d868fc33767f98"
  "#a-subscription-needs-you-to-sign-in-again":
    "f42f9260cfecf48f"
  "#your-plans-allowance-ran-out":
    "80737f491e714212"
  "#your-first-mate-is-not-answering":
    "5387c94a2c8542df"
  "#a-crewmate-is-waiting":
    "cc82fce1890bbc60"
  "#the-checks-failed-on-a-pull-request":
    "d463089ee3437801"
  "#another-computer-is-out-of-reach":
    "d9438a4e80f53599"
  "#a-computer-is-listed-twice":
    "289823aac24ea8ee"
  "#the-window-stops-answering":
    "a961dd55a956a04f"
  "#infinitary-could-not-start":
    "4fe5c8eebae5340b"
  "#reset-from-a-terminal":
    "86d79a4f756d1371"
  "#macos-asks-about-other-apps-data":
    "200e1559573a7d1b"
  "#claude-code-is-missing":
    "c6c5482eb9430d5e"
  "#still-stuck":
    "0226f3408ff7aff0"
title: Fehlerbehebung
description: Häufige Probleme in Infinitary, die Worte, die die App für jedes zeigt, und was du tun kannst.
---

Jedes Problem unten beginnt mit den Worten, die Infinitary dir zeigt.

## Ein Abo braucht deine erneute Anmeldung {#a-subscription-needs-you-to-sign-in-again}

Vielleicht siehst du eine Karte mit dem Titel „Dein erster Offizier braucht deine erneute Anmeldung“ oder ein Abo in Einstellungen → **Intelligenz**, das „erneut anmelden“ sagt.
Die Arbeit mit diesem Abo wartet: „Die Arbeit ist pausiert, bis du dich erneut anmeldest.“

1. Drück **Anmelden** auf der Karte oder öffne Einstellungen → **Intelligenz**.
2. Melde dich bei diesem Abo so an, wie dein Anbieter es verlangt.
3. Die wartende Arbeit geht von selbst weiter.

Eine Aufgabe, die auf einem anderen Computer läuft, nutzt die eigene Anmeldung dieses Computers. Melde dich also für diesen Computer erneut an, unter seinem Namen.

## Das Kontingent deines Tarifs ist aufgebraucht {#your-plans-allowance-ran-out}

Dein erster Offizier zeigt eine Karte mit dem Titel „Dein erster Offizier hat sein Kontingent aufgebraucht“.
Eine Antwort an ein Crewmitglied mit diesem Abo steht als „Gespeichert, noch nicht gesendet“ da, mit der Angabe, wann das Kontingent zurückgesetzt wird.
Die Arbeit geht von selbst weiter, sobald es zurückgesetzt ist.

Um früher weiterzumachen:

- Drück **Kontingent erneut prüfen**, wenn du auf der Seite deines Anbieters etwas geändert hast.
- Findet die erneute Prüfung keine Änderung, bietet die Karte auch an, es bei deinem Anbieter noch einmal zu versuchen, etwa mit **Try Claude again**: Deine Worte gehen einmal raus, und ist das Kontingent noch aufgebraucht, pausiert der erste Offizier wieder.
- Drück **Wechseln zu** einem anderen Anbieter, wenn die Karte einen anbietet.
- Bitte deinen ersten Offizier, die Arbeit auf ein anderes Modell zu verlegen, oder [wechsle das Modell der Aufgabe](/de/tasks-and-crewmates/#switch-a-tasks-model) selbst.

Einstellungen → **Intelligenz** zeigt, wie viel vom Kontingent jedes Tarifs übrig ist und wann es zurückgesetzt wird.
Bei Claude und Codex lässt **Mit Guthaben weitermachen** ein Konto mit Guthaben weitermachen, das du bei deinem Anbieter eingerichtet hast.

## Dein erster Offizier antwortet nicht {#your-first-mate-is-not-answering}

Wenn eine Nachricht nichts zurückgebracht hat, steht auf einer Karte „Dein erster Offizier hat deine Nachricht nicht beantwortet“.
Drück **Erneut fragen**, um sie noch einmal zu senden, oder **Lassen**.

Wenn der Anbieter selbst nicht antwortet, steht auf einer Karte, dass er „deinem ersten Offizier gerade nicht antwortet“.
Drück **Claude erneut versuchen**, oder dieselbe Schaltfläche mit dem Namen deines Anbieters, oder **Einstellungen öffnen**, um ein anderes Abo zu wählen.
Wenn ein Anbieter ein kurzes Problem hat, sagt die Aktivität das, und die App versucht es von selbst erneut.

## Ein Crewmitglied wartet {#a-crewmate-is-waiting}

Eine Aufgabe mit **Wartet auf dich** hat eine Karte für dich.
Öffne die Aufgabe, drück **Karte anzeigen** und triff dann die Entscheidung.

Andere Worte bei einer Aufgabe sagen, was sie aufhält:

- „Wartet auf die Überprüfungen“: Ihr Crewmitglied wartet auf die Überprüfungen ihres Pull Requests.
- „Neuer Versuch beim Anbieter“: Der Anbieter ist fehlgeschlagen, und die App versucht es von selbst erneut.
- „Hängt beim Anbieter fest“: Der Anbieter hat dieselbe Anfrage dreimal abgelehnt, und dein erster Offizier wählt, was zu tun ist.
- „Von einer anderen Aufgabe blockiert“: Sie startet, sobald diese Aufgabe fertig ist.
- „Wartet auf“ und etwas außerhalb der App, etwa das Release eines anderen Projekts: Ein Teil eines genehmigten Plans startet, sobald das eintrifft.

## Die Überprüfungen eines Pull Requests sind fehlgeschlagen {#the-checks-failed-on-a-pull-request}

Wenn die Überprüfungen fehlschlagen, behebt das Crewmitglied, das den Pull Request erstellt hat, die Fehler und bringt eine neue Version.
Eine Karte zum Zusammenführen bietet dann **Nach dem Beheben der Fehler zusammenführen** an.
Wenn du es drückst, bleibt dein Zusammenführen vorgemerkt: „Dein Zusammenführen wartet auf eine Korrektur: Die Überprüfungen sind fehlgeschlagen.“
Es läuft, sobald die Überprüfungen der Korrektur erfolgreich sind, oder das Crewmitglied fragt dich auf einer neuen Karte erneut, wenn die Korrektur die Arbeit verändert hat.
Bei einer Aufgabe, die selbst zusammenführt, wird eine Korrektur, die die Arbeit verändert hat, zusammengeführt, sobald ihre Überprüfungen erfolgreich sind, ohne dich erneut zu fragen.

## Ein anderer Computer ist außer Reichweite {#another-computer-is-out-of-reach}

Ein Fenster auf einem anderen Computer sagt „Änderungen sind aus“, bis der andere Computer „wieder da ist. Er schläft vielleicht oder ist in einem anderen Netzwerk.“
Oder: „Infinitary ist geschlossen auf“ diesem Computer.

1. Weck den Computer auf, auf dem dein erster Offizier lebt, und öffne dort Infinitary.
2. Bring beide Computer ins selbe Netzwerk oder ins selbe private Netzwerk.
3. Drück in Einstellungen → **Geräte** auf seiner Zeile **Erneut versuchen**.

Wenn ein Computer, den du über seine Adresse hinzugefügt hast, eine neue Adresse hat, öffne sein Menü, die drei Punkte in seiner Zeile, und wähl **Adresse ändern**.
Auf einem Mac kann macOS Infinitary vom lokalen Netzwerk fernhalten, bis jemand an diesem Mac es erlaubt.
Seine Zeile bietet dann stattdessen **Über seine Adresse hinzufügen** an.
Siehe [Deine anderen Computer](/de/your-other-computers/).

## Ein Computer steht zweimal in der Liste {#a-computer-is-listed-twice}

Einstellungen → **Geräte** zeigt denselben Namen zweimal: eine Zeile in Reichweite und eine außer Reichweite, auf der noch Aufgaben liegen.
Das passiert, wenn sich ein Computer, der Arbeit ausführt, erneut verbindet, nachdem seine gespeicherte Arbeit gelöscht oder Infinitary dort neu installiert wurde.
Die Zeile in Reichweite sagt „Ein früherer Eintrag mit diesem Namen und Benutzer ist außer Reichweite“.

1. Drück in der Zeile in Reichweite **Seine Aufgaben hier weiterführen**.
2. Lies, was weiterläuft und was zurückbleibt, und drück dann **Weiterführen**.
3. Jede Aufgabe läuft ab dem letzten Commit weiter, den der Computer deines ersten Offiziers geholt hat.
   Die frühere Zeile verschwindet aus deiner Liste, sobald jede Aufgabe umgezogen ist.

Commits nach diesem, nicht committete Änderungen und Dateien in den alten Aufgabenordnern bleiben beim alten Eintrag.
Bei einer Zeile außer Reichweite ohne Gegenstück drück **Seine Aufgaben verschieben nach…** und wähl einen Computer.
Siehe [Was deine gespeicherte Arbeit löscht](/de/update-and-remove/#what-deletes-your-saved-work).

## Das Fenster antwortet nicht mehr {#the-window-stops-answering}

Warte zuerst einen Moment.
Wenn es hängen bleibt, beende Infinitary und öffne es erneut.
Nachrichten, die dein erster Offizier oder ein Crewmitglied noch nicht erledigt hatte, werden beim Öffnen wieder aufgenommen.

## Infinitary konnte nicht starten {#infinitary-could-not-start}

Nach zwei Starts, die endeten, bevor Infinitary fertig gestartet war, zeigt es einen Bildschirm mit dem Titel „Infinitary konnte nicht starten“.
Der Bildschirm sagt: „Es wurde zweimal beendet, bevor es fertig gestartet war. Deine gespeicherte Arbeit wurde nicht verändert.“

- **Erneut versuchen** startet Infinitary noch einmal.
- **Infinitary zurücksetzen** fängt wie frisch installiert neu an.
  Es fragt zuerst, mit **Alles behalten** zum Zurückgehen, und dein Computer bestätigt dann, dass du es bist.
  Es löscht alles, was Infinitary auf diesem Computer aufbewahrt, während Projekte in deinen eigenen Ordnern jede Datei und jeden Commit behalten.
- **Beenden** schließt den Bildschirm, der beim nächsten Start von Infinitary wieder erscheint.

Auch die Bildschirme, die Infinitary zeigt, wenn es deine gespeicherte Arbeit nicht öffnen kann, bieten **Infinitary zurücksetzen** an.
Siehe [Infinitary zurücksetzen](/de/update-and-remove/#reset-infinitary) dazu, was ein Zurücksetzen löscht.

### Aus einem Terminal zurücksetzen {#reset-from-a-terminal}

Wenn sich gar kein Fenster öffnet, beende Infinitary und führ das in einem Terminal aus:

```sh
infinitary reset
```

Auf einem Mac tippst du `/Applications/Infinitary.app/Contents/MacOS/Infinitary` statt `infinitary`, und bei einem AppImage den Pfad der Datei.
Dein Computer bestätigt, dass du es bist, und der Befehl antwortet: „Infinitary ist zurückgesetzt. Beim nächsten Mal öffnet es sich mit dem Willkommensbildschirm.“
Solange Infinitary auf diesem Computer geöffnet ist oder wenn du nicht bestätigst, sagt der Befehl, dass nichts zurückgesetzt wurde.

## macOS fragt nach Daten anderer Apps {#macos-asks-about-other-apps-data}

macOS fragt vielleicht: „Infinitary möchte auf Daten anderer Apps zugreifen.“
Das passiert, wenn die Suche eines Crewmitglieds Dateien erreicht, die eine andere App verwaltet.
Die Arbeit von Infinitary braucht sie selten, deshalb ist **Nicht erlauben** meist in Ordnung.
Das Protokoll der Aufgabe sagt „Wartet auf macOS“, bis du antwortest, und die Suche geht dann weiter.

## Claude Code fehlt {#claude-code-is-missing}

Um ein Claude-Abo zu nutzen, installiere zuerst Claude Code auf diesem Computer.
Ohne es sagt Infinitary: „Claude Code ist auf diesem Computer nicht installiert. Installiere es, um Claude hier zu nutzen.“
Wenn deines zu alt ist, nennt es die nötige Version und sagt, du sollst `claude update` ausführen.
Auf einem anderen Computer meldet sich Claude Code dort selbst an: Melde dich dort einmal bei ihm an, und Infinitary nutzt diese Anmeldung.

## Immer noch festgefahren {#still-stuck}

Siehe [Hilfe bekommen](/de/get-help/).
Sag, was du getan hast, was du erwartet hast und was stattdessen passiert ist.
