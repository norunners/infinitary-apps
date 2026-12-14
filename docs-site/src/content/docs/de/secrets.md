---
source:
  start:
    "db66a3082a8aaf6b"
  "#where-your-secrets-live":
    "16852abef944707e"
  "#keep-a-secret":
    "b7dcb4bb45ef7e5d"
  "#when-a-crewmate-needs-one-you-have-not-kept":
    "2d0a0e30b49fc07e"
  "#copy-a-value":
    "1cc54d3483dc7550"
  "#allow-a-use":
    "fa8a79cde4c8ae41"
  "#when-several-runs-wait":
    "9a2d13b3580ea915"
  "#saved-decisions":
    "764dcaf5f8b2a097"
  "#approve-from-your-phone":
    "b52e6b6584befbef"
  "#move-secrets-from-another-tool":
    "7d70b65ca7f3fe05"
  "#keys-for-your-integrations":
    "c72fde7454e5ffb9"
  "#use-history-and-backups":
    "027ef3c0cb929478"
  "#when-your-computer-cannot-confirm-you":
    "44b4eb3914c7fc03"
  "#when-secrets-cannot-open":
    "8afb7d7f8c1f1271"
  "#signed-in-sites":
    "3555cb855578838e"
  "#when-your-first-mate-moves":
    "eb30b42b53a84d06"
title: Geheimnisse
description: Bewahre die Passwörter und Schlüssel auf, die deine Crew braucht, erlaube jede Nutzung auf einer Karte und sieh, was sie genutzt hat.
---

Geheimnisse bewahrt die Passwörter und Schlüssel auf, die deine Crew für ihre Arbeit braucht, etwa den Schlüssel, der deine Website veröffentlicht.
Ein Crewmitglied nutzt ein Geheimnis über seinen Namen, und erst, nachdem du diese Nutzung erlaubt hast.
Jeder Wert geht direkt in Geheimnisse auf deinem Computer: Weder der erste Offizier noch die Crew bekommt ihn, und er bleibt verborgen, außer du kopierst ihn selbst.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Einstellungen, Bereich Geheimnisse: drei geschützte Geheimnisse, Newsletter mail key für Production, Shop database password für Staging und Weather service key für Personal, noch keines genutzt, die Zeile von Shop database password geöffnet mit den Schaltflächen Wert kopieren, Ersetzen und Vergessen, mit Geheimnisse durchsuchen, Geheimnis hinzufügen, Aus einem anderen Werkzeug übernehmen und Zugriff, Verlauf &amp; Wiederherstellung, darunter eine leere Liste Angemeldete Websites." width="1164" height="596" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Einstellungen, Bereich Geheimnisse: drei geschützte Geheimnisse, Newsletter mail key für Production, Shop database password für Staging und Weather service key für Personal, noch keines genutzt, die Zeile von Shop database password geöffnet mit den Schaltflächen Wert kopieren, Ersetzen und Vergessen, mit Geheimnisse durchsuchen, Geheimnis hinzufügen, Aus einem anderen Werkzeug übernehmen und Zugriff, Verlauf &amp; Wiederherstellung, darunter eine leere Liste Angemeldete Websites." width="1164" height="596" />

## Wo deine Geheimnisse liegen {#where-your-secrets-live}

Öffne die **Einstellungen**, dann **Geheimnisse**, oder such in der Befehlssuche nach **Geheimnisse öffnen**.

**Geschützte Geheimnisse** listet jedes Geheimnis mit Namen und Ort auf und sagt, welche Aufgabe es zuletzt genutzt hat und wann.
**Geheimnisse durchsuchen** findet eines über seinen Namen, seinen Ort oder die Aufgabe, die es zuletzt genutzt hat.

Auf einem Mac steht in der Zeile unter der Liste: „Auf diesem Computer aufbewahrt. Deine Crew nutzt sie, sieht sie aber nie, außer du kopierst eines.“
Unter Linux und Windows steht dort, dass deine Crew sie nur mit deiner Freigabe nutzt, dass aber jedes Programm, das du ausführst, sie erreichen kann, solange der Geheimnisspeicher deines Systems entsperrt ist.

Geheimnisse bleiben auf dem Computer, auf dem dein erster Offizier lebt.
Auf einem Computer, der deinen ersten Offizier von woanders aus steuert, zeigen **Einstellungen**, dann **Geheimnisse** dieselben Geheimnisse.
Dort kannst du ein Geheimnis hinzufügen, ersetzen und vergessen, Zugriff beenden, eine wartende Anfrage prüfen oder abbrechen und den **Nutzungsverlauf** exportieren oder löschen.
**Entsperren oder erneut prüfen**, **Sichern und Wiederherstellen**, **Neu beginnen** und das Einrichten freigebender Geräte bleiben auf dem Computer, auf dem dein erster Offizier lebt.
Ist der Geheimnisspeicher deines ersten Offiziers GNOME Keyring unter Linux, kannst du ihn auch von dort aus entsperren oder einrichten ([Wenn Geheimnisse sich nicht öffnen lassen](#when-secrets-cannot-open)).
Solange dieser Computer nicht bestätigen kann, dass du es bist, richtest du ein freigebendes Gerät stattdessen von einem Computer aus ein, der ihn steuert ([Wenn dein Computer dich nicht bestätigen kann](#when-your-computer-cannot-confirm-you)).
**Wert kopieren** funktioniert auch in einem verknüpften Mac-Fenster, das für Freigaben eingerichtet ist, nach Bestätigung mit Touch ID auf diesem Mac.
In einem verknüpften Fenster eines Macs oder Windows-PCs, das bereits Freigaben erteilt, kannst du mit Touch ID, dem Passwort oder Windows Hello dieses Computers eine gespeicherte Entscheidung entfernen oder die Freigaben eines Geräts beenden.
Änderungen an Geheimnissen, Zugriff und Nutzungsverlauf erscheinen in **Aktivität** mit dem Namen des Computers.

## Ein Geheimnis aufbewahren {#keep-a-secret}

1. Wähl **Geheimnis hinzufügen**.
2. Gib ihm einen **Namen**, zum Beispiel „Website-Veröffentlichung“.
3. Füg den Wert in **Wert des Geheimnisses** ein.
4. Wenn du zwei Geheimnisse mit demselben Namen aufbewahrst, unterscheide sie mit **Ort (optional)**, zum Beispiel Staging oder Production.
5. Wähl **Geheimnis speichern**.

Der Wert bleibt nach dem Speichern verborgen.
Nur eine Nutzung, die du erlaubst, erhält ihn, außer du kopierst ihn selbst.
Öffne die Zeile eines Geheimnisses, um [seinen Wert zu kopieren](#copy-a-value), ihn zu **ersetzen** oder es zu **vergessen**.
Vergessen entfernt es von dem Computer, auf dem dein erster Offizier lebt, schaltet den Schlüssel aber nicht dort ab, wo er erstellt wurde.

### Wenn ein Crewmitglied eines braucht, das du nicht aufbewahrt hast {#when-a-crewmate-needs-one-you-have-not-kept}

Ein Crewmitglied, das ein Geheimnis braucht, das du nicht aufbewahrt hast, fragt danach mit dem Namen, nie mit dem Wert.
Infinitary zeigt dann eine eigene Karte, zum Beispiel „Website-Veröffentlichung zu Geheimnisse hinzufügen?“, mit der Begründung des Crewmitglieds in seinen eigenen Worten.
Wenn du das Geheimnis selbst erstellen oder finden musst, zeigt die Karte auch **So bekommst du es**: die Schritte, Namen oder Orte, die das Crewmitglied für diesen Fall aufgeschrieben hat, und eine Zeile, die sagt, wer sie geschrieben hat.
Prüf jede Adresse, die sie zeigt, bevor du dich dort anmeldest.

Tipp oder füg jeden Wert in das verborgene Feld ein, das Infinitary auf der Karte zeichnet, und wähl dann **Geheimnis speichern**.
**Nicht speichern** speichert nichts.
Das Crewmitglied bekommt den Namen des Geheimnisses, nie seinen Wert, und jede Nutzung fragt trotzdem bei dir nach.

Gib ein Geheimnis nur in ein Feld ein, das Infinitary zeichnet, nie in das Antwortfeld einer Karte oder in dein Nachrichtenfeld.

## Einen Wert kopieren {#copy-a-value}

Wenn du einen Wert selbst brauchst, etwa um einen Schlüssel auf einer Website einzufügen, öffne die Zeile des Geheimnisses und wähl **Wert kopieren**.
Am Computer des ersten Offiziers akzeptiert macOS Touch ID oder dein Passwort, Linux fragt nach deinem Passwort und Windows akzeptiert Windows Hello oder dein Windows-Passwort.
In einem verknüpften Mac-Fenster, das für Freigaben eingerichtet ist, ist Touch ID auf diesem Mac nötig; ein Passwort bestätigt diese Kopie nicht.

Der Wert landet nur in der Zwischenablage des Computers, auf dem du das Kopieren bestätigt hast.
Auf einem Mac und unter Windows wandert er nicht auf deine anderen Geräte.
Unter Linux kann ein Verlaufswerkzeug der Zwischenablage ihn trotzdem behalten, und die Zeile sagt das.

Die Zeile sagt dann „Kopiert. Um … wird er aus der Zwischenablage entfernt.“ und nennt dabei die Uhrzeit, 90 Sekunden nach dem Kopieren.
Infinitary entfernt ihn dann, oder wenn du **Jetzt entfernen** wählst, oder wenn du Infinitary beendest.
Hast du inzwischen etwas anderes kopiert, lässt es deine Zwischenablage unberührt.

Auf dem Computer des Ersten Offiziers steht in der Zeile und im [Nutzungsverlauf](#use-history-and-backups) **Von dir kopiert**. Bei einem verknüpften Mac zeigt die Zeile den Zeitpunkt der Autorisierung. Der Verlauf nennt den Mac, der die Kopie autorisiert hat, ohne zu bestätigen, dass der Wert in seiner Zwischenablage angekommen ist.
Wo dein Computer nicht bestätigen kann, dass du es bist, ist die Schaltfläche aus, und die Zeile sagt, warum.

Dein erster Offizier kopiert nie einen Wert.
Bitte ihn um einen, und er bringt dir eine Karte, zum Beispiel „Website-Veröffentlichung in Geheimnisse öffnen“, deren Schaltfläche **Geheimnisse öffnen** die Zeile dieses Geheimnisses für dich öffnet.

## Eine Nutzung erlauben {#allow-a-use}

Wenn ein Crewmitglied ein Geheimnis nutzen möchte, zeigt Infinitary eine Karte, zum Beispiel „App-Store-Connect-Schlüssel an python3 geben?“, mit der Aufgabe, die gefragt hat, über dem Titel.
Die Karte sagt genau, was es erhalten würde:

- **Geheimnis**: jedes Geheimnis und der Name, unter dem das Programm es bekommt.
- **Führt aus**: der genaue Befehl.
- **Grund des Crewmitglieds**: der Grund des Crewmitglieds, in seinen eigenen Worten.

**Alles, was überprüft wurde** listet auf, was Infinitary am Programm überprüft hat und was es nicht überprüfen konnte.
Wähl dann:

- **Nur dieses Mal** gibt das Geheimnis nur diesem Lauf.
- **Für diese Aufgabe erlauben** gibt es diesem Lauf und lässt dasselbe Programm, etwa python3, dasselbe Geheimnis für diese Aufgabe erneut nutzen, mit beliebigen Argumenten oder Skripten.
  Das gilt, bis die Aufgabe geschlossen wird, Infinitary neu startet, du das Geheimnis ersetzt oder in Einstellungen → Geheimnisse in der Zeile des Geheimnisses auf **Zugriff beenden** drückst.
  Es wird nur für die Aufgabe eines Crewmitglieds angeboten und nie für ein Geheimnis, das jedes Mal fragen soll.
  Du kannst es auch auf einem Telefon, Mac oder Windows-PC wählen, der Geheimnisse freigibt, sodass eine Reihe von Läufen eines Skripts in einer Aufgabe dich nur einmal fragt.
  Läuft das Programm auf einem anderen Computer, der Arbeit ausführt, gilt es nur für die Läufe dieses Programms aus dieser Aufgabe auf diesem Computer, und die Zeile neben der Schaltfläche nennt den Computer.
- **Immer erlauben** gibt es diesem Lauf und speichert genau diesen Lauf, für jede Aufgabe: dasselbe Programm, dieselben Dateien, dieselben Argumente und denselben Ordner.
  Ein Lauf in der Arbeitskopie einer Aufgabe wird mit seinem Ort im Projekt gespeichert, sodass eine andere Aufgabe desselben Projekts ihn unverändert ausführen kann, auf diesem Computer oder auf jedem Computer, der deine Arbeit ausführt.
  Alles andere fragt erneut.
- **Nicht jetzt** lehnt ab, und der nächste Lauf fragt erneut.

Eine Zeile über den Schaltflächen sagt, wie weit jede reicht.

Jedes Erlauben bittet dich zuerst um eine Bestätigung: auf einem Mac mit Touch ID oder deinem Passwort, unter Linux mit deinem Passwort und unter Windows mit Windows Hello oder deinem Windows-Passwort.
Wo Windows Hello eingerichtet ist, fragt Windows nach deinem Gesicht, deinem Fingerabdruck oder deiner PIN statt nach deinem Passwort.
Was ein Geheimnis erhält, kann es behalten.
Erlauben bestätigt nie eine eigene Handlung, etwa ein Deployment oder das Senden von etwas.
Das Crewmitglied erfährt, wann sein Programm startet, damit es weiterarbeitet, und ob der Lauf zu Ende gegangen ist, nie, was er ausgegeben hat.
Eine Anfrage wartet auf dich, solange ihre Aufgabe offen ist, du kannst sie also auch Stunden später beantworten.
Hat sich inzwischen etwas geändert, das sie nutzen würde, etwa das Programm oder das Geheimnis, führt Infinitary nichts aus, und das Crewmitglied fragt erneut.
Fragt ein Crewmitglied erneut nach demselben Programm mit denselben Geheimnissen, aktualisiert es seinen wartenden Lauf, statt einen neuen hinzuzufügen.
Schließt sich Infinitary, während eine Anfrage wartet oder ihr Programm läuft, erfährt das Crewmitglied beim nächsten Öffnen von Infinitary, wie es ausgegangen ist.

Solange eine Anfrage wartet, zeigt Einstellungen → Geheimnisse sie ganz oben, mit **Anfrage prüfen**, um ihre Karte zu öffnen.

### Wenn mehrere Läufe warten {#when-several-runs-wait}

Fragen Crewmitglieder gleichzeitig nach mehreren Läufen, aus einer Aufgabe oder aus vielen, zeigt eine Karte jeden Lauf als eigene Zeile, mit der Aufgabe, die gefragt hat.
Jede Zeile ist schon angehakt, und die Zahl über den Schaltflächen sagt, wie viele du erlaubst; nimm den Haken bei einem Lauf weg, den du nicht willst.
Eine Bestätigung erlaubt jeden angehakten Lauf, jeden genau so, wie seine Zeile ihn zeigt, und ein Lauf ohne Haken wird abgelehnt, was sein Crewmitglied erfährt.
**Für jede Aufgabe erlauben** und **Immer erlauben** erscheinen nur, wenn jeder Lauf auf der Karte sie bekommen könnte, und jeder Lauf behält seine eigene Erlaubnis.
Ein Lauf, der fragt, während die Karte offen ist, kommt dazu, und ein Klick auf die Karte, wie sie vorher war, bewirkt nichts; lies sie also noch einmal und wähle.
Eine Anfrage, die Infinitary für sich selbst stellt und nicht für ein Crewmitglied, behält eine eigene Karte.
Ein Telefon, ein Mac oder ein Windows-PC, der für diesen Computer bestätigt, erlaubt alle angehakten Läufe mit einem Klick und einer Bestätigung dort, etwa Face ID, Touch ID oder Windows Hello, für dieses Mal oder für jede Aufgabe.
Ein Gerät mit einer älteren Version von Infinitary erlaubt pro Klick einen angehakten Lauf.

## Gespeicherte Entscheidungen {#saved-decisions}

Öffne **Zugriff, Verlauf & Wiederherstellung** unter der Liste der Geheimnisse, dann **Gespeicherte Entscheidungen**.
Jede Entscheidung, die du mit **Immer erlauben** gespeichert hast, steht dort als ein Satz.

Du speicherst eine Entscheidung nur auf der Karte einer Anfrage.
Hier kannst du eine **entfernen**: Dein Computer bittet dich um eine Bestätigung, und die Crew fragt dich vor der nächsten Nutzung erneut.

## Vom Telefon aus freigeben {#approve-from-your-phone}

Du kannst eine Nutzung von deinem iPhone oder iPad aus erlauben, während du nicht an deinem Computer bist.

1. Schalte in Einstellungen → **Geräte** in der Zeile deines Telefons **Gibt Geheimnisse frei** ein.
2. Öffne Infinitary auf dem Telefon, das dann seinen Code zeigt.
3. Wähl **Codes vergleichen** und prüf, ob der Code auf der Karte deines Computers mit dem in den Einstellungen des Telefons übereinstimmt.
4. Wähl auf deinem Computer **Bestätigen und erlauben**, der dich um eine Bestätigung bittet.

Von da an bietet die Karte einer Anfrage auf dem Telefon **Nur dieses Mal** und **Nicht jetzt** an, und **Für diese Aufgabe erlauben**, wenn die Karte es anbietet.
Jedes Erlauben fragt nach Face ID, Touch ID oder dem Code des Telefons.
Eine Entscheidung, die einen Lauf immer oder für 10 Minuten erlaubt, triffst du nur auf deinem Computer.
Ein Mac, der deinen ersten Offizier von woanders aus steuert, kann Nutzungen ebenfalls freigeben, auf dieselbe Weise eingerichtet in seiner Zeile.
Ein Windows-PC kann das ebenfalls, mit Windows Hello für jedes Erlauben.
Ist Windows Hello auf diesem PC nicht eingerichtet, sagt seine Zeile, dass du es dort zuerst einrichten sollst; dein Windows-Passwort gibt nie an seiner Stelle frei.

Zum Beenden schalte den Schalter aus oder wähl **Freigaben beenden** unter **Freigebende Geräte** in **Zugriff, Verlauf & Wiederherstellung**.

## Geheimnisse aus einem anderen Werkzeug übernehmen {#move-secrets-from-another-tool}

Wenn du Geheimnisse in einem anderen Werkzeug aufbewahrst, etwa in Automic Vault, einer .env-Datei oder im Schlüsselbund deines Macs, kann ein Crewmitglied sie in Geheimnisse übernehmen, ohne einen Wert zu sehen.

1. Wähl **Aus einem anderen Werkzeug übernehmen** in Einstellungen → Geheimnisse oder **Geheimnisse aus einem anderen Werkzeug übernehmen** in der Befehlssuche.
2. Dein Nachrichtenfeld beginnt die Anfrage an deinen ersten Offizier; nenn das Werkzeug und schick sie ab.
3. Das Crewmitglied zeigt eine Karte, zum Beispiel „3 Geheimnisse aus Automic Vault übernehmen?“, die den Befehl nennt, den es ausführt, oder die Datei, die es liest, und den Grund.
4. Hak jedes Geheimnis an, das du behalten willst, und wähl dann **In Geheimnisse übernehmen** oder **Nicht übernehmen**.

Infinitary führt den Befehl selbst aus oder liest die Datei selbst und behält nur, was du anhakst.
Bei einer Datei wie einer .env-Datei listet **Datei lesen** zuerst die Namen auf, die sie enthält.
Das Crewmitglied bekommt Namen, nie einen Wert, und die Kopie im anderen Werkzeug bleibt, wie sie ist.
Du kannst sie im Fenster von Infinitary auf dem Computer wählen, auf dem dein erster Offizier lebt, oder auf der Karte auf deinem iPhone oder iPad.
Wenn der Befehl einen Schlüssel braucht, den Geheimnisse aufbewahrt, etwa den Entsperrschlüssel deines Tresors, bittet dich **In Geheimnisse übernehmen** dort um Bestätigung, wo du es wählst, wie eine Erlaubnis: Auf einem Telefon, Mac oder Windows-PC muss dafür zuerst **Gibt Geheimnisse frei** eingeschaltet sein.

Wenn das Werkzeug auf einem anderen deiner Computer liegt, der Arbeit ausführt, nenn diesen Computer in deiner Anfrage, und ein Crewmitglied dort übernimmt die Geheimnisse von ihm.
Die Karte erscheint trotzdem auf dem Computer, auf dem dein erster Offizier lebt, mit einer Zeile **Auf Computer**, die den Computer nennt, auf dem der Befehl läuft.
Wenn du **In Geheimnisse übernehmen** wählst, führt dieser Computer den Befehl aus und schickt nur die angehakten Geheimnisse einmal über die Verbindung zwischen deinen Computern.
**Datei lesen** schickt jeden Wert der Datei einmal, damit die Karte ihre Namen auflisten kann, und Geheimnisse behält trotzdem nur, was du anhakst.
Wenn dieser Befehl einen Schlüssel braucht, den Geheimnisse aufbewahrt, bestätigst du das genauso, und Infinitary schickt den Schlüssel nur für diesen einen Lauf an diesen Computer.

## Schlüssel für deine Integrationen {#keys-for-your-integrations}

Wenn du dich in Einstellungen → **Integrationen** bei Google oder bei einem MCP-Server anmeldest oder einen MCP-Server mit Schlüsseln hinzufügst, bewahrt Infinitary diese Schlüssel in Geheimnisse auf.
Auch das Geheimnis des Google-Clients, den du dort einrichtest, bewahrt es auf.
Geheimnisse listet sie mit **In Integrationen verwalten** statt Ersetzen und Vergessen auf.
Der Schlüssel eines Servers bietet auch **Wert kopieren** an; der Eintrag einer Anmeldung nicht.
Infinitary nutzt sie ohne Rückfrage, denn das Anmelden oder das Hinzufügen des Servers mit seinen Schlüsseln war deine Zustimmung.
Deine Crew kann sie weder sehen noch ihre Nutzung anfragen.
Melde dich in Integrationen ab oder entferne den Server, um sie zu vergessen.
Siehe [Integrationen](/de/integrations/).

## Nutzungsverlauf und Sicherungen {#use-history-and-backups}

Der **Nutzungsverlauf** listet jede Nutzung auf: welche Geheimnisse, den Grund, das Programm, wie sie erlaubt wurde und wie sie endete, nie einen Wert.
Nutzungen, die die App selbst mit einem Schlüssel oder einer Anmeldung macht, die du ihr gegeben hast, etwa **Websuche** oder ein Entscheidungsmodell, zeigen ihre neuesten zehn einzeln und zählen ältere in einer Zeile pro Tag, mit ihrem Ausgang.
Er bleibt, bis du ihn löschst, mit **Verlauf exportieren** und **Verlauf löschen**.

**Sichern und Wiederherstellen** hat **Verschlüsselte Sicherung speichern**, das eine verschlüsselte Kopie und einen separaten Wiederherstellungsschlüssel speichert.
Bewahre sie getrennt auf: Wer beides hat, kann die gespeicherten Werte lesen, und der Schlüssel lässt sich nicht zurücksetzen.
**Aus Sicherung wiederherstellen** ersetzt deine gespeicherten Werte und löscht gespeicherte Entscheidungen, Freigaben per Telefon und befristeten Zugriff.

## Wenn dein Computer dich nicht bestätigen kann {#when-your-computer-cannot-confirm-you}

Manche Computer können nicht bestätigen, dass du es bist, etwa ein Linux-Computer, der das AppImage ausführt.
Dort bewahrt Geheimnisse weiter die Anmeldungen in **Integrationen** auf, aber keine neue Nutzung deiner Crew kann erlaubt werden.
Ein Hinweis oben im Bereich Geheimnisse sagt das und wie du es änderst, etwa indem du das .deb-, .rpm- oder Arch-Paket installierst.
Auf einem Linux-Computer mit dem .deb-, .rpm- oder Arch-Paket, der keinen Desktop an seinem eigenen Bildschirm hat oder den du über einen Remote-Desktop oder SSH erreichst, nennt der Hinweis stattdessen, ein Gerät einzurichten, das Geheimnisse freigibt, wie unten beschrieben.
**Geheimnis hinzufügen** und **Aus einem anderen Werkzeug übernehmen** sind aus, ebenso **Gibt Geheimnisse frei** in Einstellungen → **Geräte** auf diesem Computer, **entfernen** in **Gespeicherte Entscheidungen** und **Freigaben beenden**.
Eine Nutzung, die du mit **Immer erlauben** gespeichert hast, läuft weiter.
Wenn ein Telefon, Mac oder Windows-PC schon Geheimnisse freigibt, nennen der Bereich und jede wartende Nutzung es: Erlaube jede Nutzung von dort, einmal oder für ihre Aufgabe, und **Geheimnis hinzufügen** und **Aus einem anderen Werkzeug übernehmen** bleiben an.
Wenn ein verknüpftes Fenster eines Macs oder Windows-PCs Freigaben erteilen kann, sind Entfernen und Freigaben beenden in den Geheimniseinstellungen des ersten Offiziers wieder verfügbar.
Beantworte dort die Frage und öffne dann Geheimnisse auf dem genannten Computer, um mit dessen Touch ID, Passwort oder Windows Hello zu bestätigen.

Um ein freigebendes Gerät einzurichten, nutze einen Mac, Windows-PC oder Linux-Computer, der deinen ersten Offizier steuert:

1. Schalte in Einstellungen → **Geräte** auf diesem Computer **Gibt Geheimnisse frei** in der Zeile des Telefons, Macs oder Windows-PCs ein, das freigeben soll.
2. Wenn die Karte erscheint, prüf, ob ihr Code mit dem übereinstimmt, den dieses Gerät zeigt.
3. Wähl auf der Karte am Computer, den du gerade nutzt, **Bestätigen und erlauben**; er fragt nach seiner eigenen Touch ID, Windows Hello oder seinem Passwort.

**Aktivität** nennt dann den Computer, der es bestätigt hat.

## Wenn Geheimnisse sich nicht öffnen lassen {#when-secrets-cannot-open}

Wenn der Geheimnisspeicher deines Computers gesperrt ist, zeigt Geheimnisse **Speicher gesperrt** mit **Entsperren oder erneut prüfen**.
Anfragen warten weiter, bis er sich öffnet.

Unter Linux zeigt Geheimnisse **Kein Schlüsselbund** mit **Schlüsselbund einrichten**, wenn der Geheimnisspeicher noch keinen Schlüsselbund hat: Dein System fragt direkt auf dem Linux-Computer nach dem Passwort des neuen Schlüsselbunds; wähle dein Anmeldepasswort, damit sich der Schlüsselbund bei jeder Anmeldung öffnet.
Läuft kein Geheimnisspeicher, zeigt Geheimnisse **Kein Geheimnisspeicher**: Installiere GNOME Keyring oder schalte den Geheimnisspeicher in KWallet oder KeePassXC ein und drücke dann **Erneut prüfen**.
Eine Karte, die dich bittet, ein Geheimnis hinzuzufügen, zeigt denselben Schritt anstelle von **Geheimnis speichern**.

Lebt dein erster Offizier auf einem Linux-Computer ohne Bildschirm, kann sich die Abfrage des Geheimnisspeichers nirgends zeigen.
Ist dieser Speicher GNOME Keyring, öffne **Einstellungen**, dann **Geheimnisse** auf dem Computer, von dem aus du deinen ersten Offizier steuerst: **Schlüsselbund einrichten** fragt zweimal nach einem neuen Schlüsselbund-Passwort, und **Entsperren** fragt nach dem Schlüsselbund-Passwort.
Das Passwort geht einmal an den Computer ohne Bildschirm und wird nirgends aufbewahrt.
Bei einem anderen Geheimnisspeicher sagt Geheimnisse, dass ihn nur der eigene Bildschirm dieses Computers öffnet.

Wenn Infinitary nicht mehr lesen kann, was es aufbewahrt hat, zeigt Geheimnisse **Wiederherstellung nötig** und erlaubt keine Nutzung.
**Wiederherstellungsoptionen** öffnet **Sichern und Wiederherstellen**, um aus einer Sicherung wiederherzustellen.
**Neu beginnen** löscht deine gespeicherten Geheimnisse, gespeicherte Entscheidungen, Freigaben per Telefon und befristeten Zugriff und lässt sich nicht rückgängig machen.
Auf einem Computer, der nicht bestätigen kann, dass du es bist, sind **Aus Sicherung wiederherstellen** und **Neu beginnen** aus, und der Hinweis sagt, was du ändern musst, damit dieser Computer dich bestätigen kann.

## Angemeldete Websites {#signed-in-sites}

Am Ende von Geheimnisse stehen die **Angemeldeten Websites**: die Websites, bei denen du dich im Browser einer Aufgabe angemeldet hast.
Sie bleiben im Browserprofil dieses Computers, nicht im geschützten Speicher.
Siehe [Der Browser der Crew](/de/the-crews-browser/#signed-in-sites).

## Wenn dein erster Offizier umzieht {#when-your-first-mate-moves}

Wenn dein erster Offizier auf einen anderen Computer umzieht, kommen deine Geheimnisse mit.
Drücke **Jetzt umziehen** und bestätige einmal auf dem Computer, den er verlässt: auf einem Mac mit Touch ID oder deinem Passwort, unter Linux mit deinem Passwort und unter Windows mit Windows Hello oder deinem Windows-Passwort.
Sie gehen versiegelt hinüber, sodass nur der neue Computer sie öffnen kann, und dort wird nichts gefragt.
Ist der Schlüsselbund dieses Computers gesperrt, wenn dein erster Offizier dort startet, bittet dich eine Karte dort, ihn zu entsperren und **Erneut versuchen** zu drücken.
Deine freigebenden Geräte ziehen mit, und ein Mac, den dein erster Offizier verlässt, wird eines davon.
Gespeicherte Entscheidungen beginnen auf dem neuen Computer leer.
Bestätigst du nicht, bleibt dein erster Offizier, wo er ist.
Ein älterer Computer, oder einer, der sie nicht aufbewahren kann, bekommt keine: Deine Geheimnisse bleiben dann auf dem Computer, den dein erster Offizier verlässt, und du fügst sie auf dem neuen erneut hinzu.

Ein Computer, der [eine Kopie deines ersten Offiziers aufbewahrt](/de/your-other-computers/#keep-a-copy-on-another-computer), kann auch deine Geheimnisse aufbewahren.
Wähl **Geheimnisse dort behalten** in seiner Liste **Bereit zur Übernahme** in Einstellungen → **Geräte** und bestätige dann auf diesem Computer selbst.
Wenn dein erster Offizier später dorthin umzieht oder [von dieser Kopie aus startet](/de/your-other-computers/#take-over), bringt er die Werte mit.
Wenn dieser Computer schon eigene Geheimnisse aufbewahrt, fragt dort eine Karte, welcher Satz genutzt werden soll.
Gespeicherte Entscheidungen und freigebende Geräte bringt er nicht mit, daher fragt jede Nutzung erneut bei dir nach, und jedes Telefon wird neu eingerichtet.

Siehe auch [Deine anderen Computer](/de/your-other-computers/#move-your-first-mate) und [Was deinen Computer verlässt](/de/what-leaves-your-computer/#secrets).
