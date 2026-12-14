---
source:
  start:
    "f7e8a7ed6ca46fe3"
  "#the-computer-where-your-first-mate-lives":
    "4b2f3b5445024d6a"
  "#add-a-computer":
    "672695e1ba6e8f81"
  "#control-your-first-mate-from-another-computer":
    "6611076f89277d62"
  "#keep-several-first-mates":
    "decff17a7e449bcd"
  "#rename-a-computer":
    "b1feef273d5da84f"
  "#choose-what-a-computer-can-do":
    "37e42fd77672a165"
  "#a-computer-that-runs-work":
    "356750b387362295"
  "#disk-space-on-a-computer-that-runs-work":
    "3f75e051c41b4c21"
  "#move-a-task-to-another-computer":
    "459a5044ad06307a"
  "#files-on-another-computer":
    "d6e1536f63b7c2d1"
  "#move-your-first-mate":
    "449f9eb234535c11"
  "#keep-a-copy-on-another-computer":
    "f1c10ea3e6bea4e4"
  "#take-over":
    "61da125faf22be56"
  "#if-the-lost-computer-comes-back":
    "1e3636cfd5fa6a15"
  "#how-computers-find-each-other":
    "cab0d4fde406a671"
  "#reach-your-first-mate-at-another-address":
    "a353ca76b8c6dcc7"
  "#built-in-tailscale":
    "ef3ac1b2f938abd2"
title: Deine anderen Computer
description: Füge deine anderen Computer hinzu, damit du deinen ersten Offizier von jedem aus steuern kannst, sie die Arbeit deiner Projekte ausführen lassen kannst und eine Kopie behältst, die übernehmen kann.
---

Dein erster Offizier lebt auf einem Computer.
Seine Aufgaben, Karten und Unterhaltung bleiben dort.
Von jedem Computer, den du hinzufügst, kannst du deinen ersten Offizier steuern, und jeder Computer, den du hinzufügst, kann die Arbeit eines Projekts ausführen.

Das alles findest du in den Einstellungen unter **Geräte**, bei **Deine Geräte**.
Öffne die Einstellungen mit ⌘, (Strg+, unter Linux und Windows).

## Der Computer, auf dem dein erster Offizier lebt {#the-computer-where-your-first-mate-lives}

Wähl einen Computer, der möglichst oft eingeschaltet bleibt.
Deine anderen Computer und dein Telefon brauchen ihn wach und mit geöffnetem Infinitary.

Solange er schläft oder außer Reichweite ist:

- Ein anderer Computer zeigt den letzten Stand, den er gesehen hat, und sagt „Änderungen sind aus“.
  Eine Nachricht, die du dort tippst, wird nicht gesendet, und deine Worte bleiben im Nachrichtenfeld, bis dieser Computer wieder da ist.
- Automatisierungen laufen nur, solange Infinitary dort geöffnet und der Computer wach ist.
  Ein Lauf, der in der Zwischenzeit ausfällt, wird einmal nachgeholt, wenn er zurückkommt.

## Einen Computer hinzufügen {#add-a-computer}

1. Öffne auf dem Computer, auf dem dein erster Offizier lebt, die Einstellungen → **Geräte**.
2. Drück **+ Einen Computer**.
3. Tipp die Adresse des anderen Computers ein und drück **Hinzufügen**.

Einen Computer über seine Adresse hinzuzufügen ist der Weg für den Anfang: Dieser Computer hält den anderen dann aktuell und erreicht ihn von selbst, ohne dass du nach der Einrichtung dorthin musst.
Tipp die Adresse ein, die du mit SSH für den anderen Computer benutzt, etwa `you@mini.local`.
Dort muss die „Entfernte Anmeldung“ aktiviert sein; unter Linux sein SSH-Server.
Computer im selben Netzwerk stehen unter **In diesem Netzwerk**, du kannst also einen auswählen.
Du kannst auch deinen ersten Offizier bitten, einen Computer hinzuzufügen, und er empfiehlt die Adresse.

Auf einem neuen Mac oder einem neuen x64- oder ARM64-Linux-Computer zeigt der erste Start von Infinitary die Adresse, die du eintippst: Wähl **Vom Computer deines ersten Offiziers einrichten**.
Es zeigt zuerst die Adresse dieses Computers im privaten Netzwerk, etwa die von Tailscale, dann seine Adresse im lokalen Netzwerk, jeweils mit **Kopieren**.
Sobald der Computer, auf dem dein erster Offizier lebt, ihn hinzufügt, öffnet jenes Fenster deinen ersten Offizier von selbst, solange darin noch nichts eingerichtet wurde.
Ein Fenster, in dem du dich schon angemeldet, ein Projekt hinzugefügt oder mit seinem ersten Offizier gesprochen hast, behält seinen eigenen ersten Offizier, und ebenso ein Fenster neben einem Infinitary, das du selbst im Terminal gestartet hast.
War Infinitary auf jenem Computer geschlossen, als er hinzugefügt wurde, öffnet es beim nächsten Start deinen ersten Offizier, egal was darin eingerichtet wurde.
Ein Windows-PC tritt stattdessen mit **Link einfügen** bei.

Unter der Adresse bietet **Kannst du dort „Entfernte Anmeldung“ nicht aktivieren?** zwei andere Wege.
Jeder fügt dieselbe Art von Computer hinzu.

**Einen Link dort in Infinitary einfügen**, wenn du an jenem Computer bist oder er ein Windows-PC ist.
Kopier den Link und öffne dann Infinitary auf dem anderen Computer zum ersten Mal.
Wähl unter **Dein erster Offizier ist auf einem anderen Computer** die Option **Link einfügen**, füg den Link ein und drück **Weiter**.
Infinitary fragt einmal, ob du deinen ersten Offizier von dort aus steuern willst; drück **Von hier aus steuern**.

**Dort einen Befehl ausführen**, wenn du dort im Terminal tippen kannst, aber die „Entfernte Anmeldung“ aus ist.
Kopier den Befehl und führ ihn einmal im Terminal auf dem anderen Computer aus, als der Benutzer, der dessen Arbeit ausführen soll.
Er holt Infinitary von diesem Computer, daher brauchen beide dasselbe Netzwerk.

Wenn dein erster Offizier auf einem Windows-PC lebt, bietet **+ Einen Computer** nur den Link und den Befehl an.

Ein Link oder Befehl funktioniert einmal, zehn Minuten lang, und du kannst vorher **Stoppen** drücken.
Du kannst auch vom anderen Computer aus beitreten: Wähl beim ersten Start **Über die Adresse beitreten** und tipp die Adresse des Computers ein, auf dem dein erster Offizier lebt.

## Deinen ersten Offizier von einem anderen Computer steuern {#control-your-first-mate-from-another-computer}

Sobald ein Computer beigetreten ist, zeigt Infinitary dort deinen ersten Offizier.
Oben im Fenster steht „Du steuerst deinen ersten Offizier auf“ und der Name dieses Computers.
Deine Karten, Aufgaben und Unterhaltung bleiben auf dem Computer, auf dem dein erster Offizier lebt.

Jeder Computer behält sein eigenes Erscheinungsbild, seine eigene Tastatur und seine eigenen Panels.
Deine eigenen Designs und Musikstile sind die Ausnahme: Jeder Computer zeigt dieselben, gespeichert auf dem Computer, auf dem dein erster Offizier lebt, und jeder Computer wählt weiterhin selbst, welches Design er trägt und welchen Stil er spielt.
Wenn du deinen ersten Offizier von einem Computer aus bittest, eine dieser Einstellungen zu ändern, liest und ändert er sie auf diesem Computer, sofern du keinen anderen nennst.
Die anderen Bereiche der Einstellungen werden auf dem Computer gelesen und geändert, auf dem dein erster Offizier lebt.

Um aufzuhören, öffne auf diesem Computer die Einstellungen → **Geräte** und drück **Verlassen**.
Um einen Computer vom Computer deines ersten Offiziers abzutrennen, öffne sein Menü, die drei Punkte in seiner Zeile, und wähl **Entfernen**.
Ein Computer, der deinen ersten Offizier nur steuert, braucht einen neuen Link, um zurückzukommen.

## Mehrere erste Offiziere behalten {#keep-several-first-mates}

Ein Computer kann mehrere erste Offiziere behalten, etwa seinen eigenen und einen auf einem anderen Computer, und sein Fenster zeigt jeweils einen.
Um einen hinzuzufügen, öffne die Einstellungen → **Geräte** und wähl unter **Weiteren ersten Offizier hinzufügen** **Link einfügen** oder **Über die Adresse beitreten**.
Deine anderen ersten Offiziere bleiben, und ein erster Offizier auf diesem Computer läuft weiter.
Beim ersten Start, bevor etwas eingerichtet wurde, ersetzt der Beitritt stattdessen den eigenen ersten Offizier dieses Computers, und die Frage vor dem Beitritt sagt, was passiert.
Ein Computer, der einen eigenen ersten Offizier hat oder Arbeit für einen ausführt, steuert die ersten Offiziere, die er hinzufügt, nur, und ihre Arbeit läuft dort nicht.

Bei mehr als einem nennt die obere linke Ecke des Fensters den gezeigten ersten Offizier.
Drück darauf oder auf ⌘I (Strg+I unter Linux und Windows), um zu wechseln: Das Menü listet jeden ersten Offizier und ob er von hier antwortet, dann **Weiteren ersten Offizier hinzufügen** und **Erste Offiziere verwalten**.
Jeder erste Offizier, den du behältst und der gerade nicht gezeigt wird, schickt seine Karten hierher als Mitteilungen, jede mit seinem Namen; klick auf eine, um diesen ersten Offizier und seine Karte zu zeigen.

**Verlassen** gilt für den gezeigten ersten Offizier, und das Fenster zeigt danach den, den du davor gezeigt hast.

## Einen Computer umbenennen {#rename-a-computer}

Jeder Computer, den du hinzufügst, dein Telefon und der Computer, auf dem dein erster Offizier lebt, können einen Namen tragen, den du wählst.
Öffne das Menü in seiner Zeile, die drei Punkte, und wähl **Umbenennen**, oder bitte deinen ersten Offizier, ihn umzubenennen.
Tipp den Namen ein und drück die Eingabetaste: Überall in Infinitary steht dann dieser Name, und sein eigener Name wählt ihn weiterhin aus, wenn du danach fragst.
Lass den Namen leer, um zu seinem eigenen Namen zurückzukehren.
Ein Name, den schon ein anderes deiner Geräte trägt, wird abgelehnt.

## Festlegen, was ein Computer kann {#choose-what-a-computer-can-do}

Jeder Computer in deiner Liste hat in seiner Zeile unter Einstellungen → Geräte zwei Schalter unter **Was er kann**.
**Kann deinen ersten Offizier steuern**: Dort geöffnetes Infinitary zeigt deinen ersten Offizier und seine Karten.
Schaltest du ihn aus, werden die Fenster dieses Computers sofort getrennt; er bleibt in deiner Liste und führt weiter Arbeit aus.
**Kann Arbeit übernehmen**: Dort können neue Aufgaben starten.
Schaltest du ihn aus, enden die Aufgaben, die schon dort laufen, dort, keine neue Aufgabe startet dort, und seine Projekte laufen auf dem Computer, auf dem dein erster Offizier lebt.
Bevor ein Schalter ausgeht, wirst du gefragt, und beim letzten Schalter eines Computers wirst du stattdessen gefragt, ob du ihn entfernen willst.
Ein Schalter, den ein Computer nicht nutzen kann, bleibt aus und sagt, warum: Ein Telefon steuert zum Beispiel nur.
Jeder Computer, den du hinzufügst, kann beides, bis du es änderst.

## Ein Computer, der Arbeit ausführt {#a-computer-that-runs-work}

Jeder Computer, den du hinzufügst, kann die Arbeit eines Projekts ausführen, ohne dass dort ein Fenster offen ist.
Er meldet sich bei seinen eigenen Abos an, und eine Aufgabe, die dort läuft, nutzt nur diese.
Melde ihn in den Einstellungen → **Intelligenz** bei einem Abo an, wo die Anmeldungen jedes Computers unter seinem Namen stehen.
Gib ihm dann ein Projekt.

Öffne in den Einstellungen → **Projekte** ein Projekt und stell **Läuft auf** ein: **Automatisch**, **Dieser Computer** oder einen von **Deine Computer**.
Solange dieser Computer außer Reichweite ist, warten die Aufgaben des Projekts und laufen nie stattdessen auf diesem Computer.

Ein Computer kann auch als anderer Benutzer auf dem Computer Arbeit ausführen, auf dem dein erster Offizier lebt.
Drück **+ Als anderer Benutzer**, um seinen Befehl zu erstellen.

Wenn du einen Computer entfernst, der Arbeit ausführt, kommt seine nicht zusammengeführte Arbeit zuerst zurück.

**Infinitary neu starten** in der Zeile eines Computers startet Infinitary dort neu, als würdest du es beenden und öffnen, ohne dort etwas zu ändern.
Die Arbeit seiner Crew wird zuerst gesichert, höchstens eine Minute lang, und **Später neu starten** lässt den Neustart fallen, solange gesichert wird.
Ein Computer, den du über seine Adresse hinzugefügt hast, startet über dein SSH neu, was auch funktioniert, wenn Infinitary dort hängt.
Dein erster Offizier kann einen auch neu starten, wenn du ihn darum bittest.

Dein erster Offizier weiß, welche deiner Computer er mit deinem SSH-Schlüssel erreicht: die, die du über ihre Adresse hinzugefügt hast.
Ein Computer, auf dem Infinitary seinen eigenen Schlüssel mit einem Passwort hinterlegen musste, gehört nicht dazu.
Auf einem davon nutzt er zuerst Aktionen aus den Einstellungen, etwa das Aktualisieren oder den Neustart.
Für einen Schritt, den keine Aktion abdeckt, etwa ein Protokoll dort zu lesen, startet er eine Aufgabe auf dem Computer, auf dem er lebt, die genau diesen einen Schritt über dein SSH ausführt und alles andere dort in Ruhe lässt.

Ein verbundenes Linux-Gerät, auf dem Infinitary aus einem Paket läuft, kann sich selbst aktualisieren, wenn es eine Kopie mit eingeschalteter Sandbox ausführen kann.
Unter Geräte steht dann, dass es eine eigene Kopie von Infinitary verwendet.
Das Paket und der Befehl `infinitary` bleiben auf der installierten Version. Beim Entfernen des Geräts wird die Kopie gelöscht, das Paket bleibt installiert.
Kann das Gerät keine eigene Kopie behalten, benötigt das Update des Ubuntu-Pakets weiterhin einen Klick und das Passwort des Kontos.

## Speicherplatz auf einem Computer, der Aufgaben ausführt {#disk-space-on-a-computer-that-runs-work}

Die Aktivität warnt einmal, wenn ein Datenträger voraussichtlich innerhalb von zwei Stunden voll ist oder weniger als 20 GiB frei hat, auch wenn die Crew gerade nicht arbeitet.
Dein Erster Offizier wendet sich an das Crewmitglied, dessen Aufgabe die Datei schreibt, oder fragt dich, wenn die Crew nicht helfen kann.
Eine Warnung verhindert nicht, dass neue Aufgaben starten.
Sinkt der freie Speicher auf einem Mac unter 10 GiB, kann Infinitary genau ein Aufgabenprogramm pausieren, dessen Datei weiter wächst und das Laufwerk innerhalb von 30 Minuten füllen würde.
Aktivität und Aufgabenprotokoll nennen das Programm. Andere Aufgaben laufen weiter, und dauerhaft knapper, aber unveränderter Speicher löst keine Pause aus.
Das Crewmitglied kann das Programm beenden oder fortsetzen. Infinitary setzt es nie automatisch fort.

## Eine Aufgabe auf einen anderen Computer verschieben {#move-a-task-to-another-computer}

Eine gestartete Aufgabe kann auf einen anderen Computer wechseln, der Arbeit ausführt.
Öffne ihr Protokoll und drück **Auf einen Computer verschieben**, dann wähl, wohin sie geht.
Sie behält ihr Kürzel, ihren Branch, ihre Dateien und ihr Protokoll.
Die Aufgabe zieht um, sobald ihr Crewmitglied beendet hat, was es gerade tut; bis dahin kannst du **Verschieben abbrechen** drücken.

## Dateien auf einem anderen Computer {#files-on-another-computer}

Ein Crewmitglied kann eine Datei von einem anderen deiner Computer in seine Aufgabe kopieren, um sie zu lesen.
Es liest nur: Auf einen anderen Computer wird nichts geschrieben.
Jede Kopie fügt der Aktivität der Aufgabe eine Zeile hinzu, die die Datei und den Computer nennt, von dem sie kam.

## Deinen ersten Offizier umziehen {#move-your-first-mate}

Im Menü eines Computers, der Arbeit ausführt, den drei Punkten in seiner Zeile, zieht **Deinen ersten Offizier hierher umziehen** deinen ersten Offizier dorthin um.
Eine Liste zeigt zuerst, was im Weg steht.
Die Liste prüft auch, ob deine anderen Geräte deinen ersten Offizier dort erreichen würden: Dieser Computer lauscht kurz unter jeder Adresse, die er ihnen geben würde, und dieser hier wählt sie an.
Antwortet keine, nennt die Liste jede Adresse mit dem Grund, und **Jetzt umziehen** bleibt aus; hält die Firewall dieses Computers deine Geräte womöglich fern, zeigt die Liste den Befehl, der sie hereinlässt.
Auf einem Mac, auf dem macOS Infinitary dein lokales Netzwerk nicht nutzen lässt, sagt die Liste das und nennt, wo du es erlaubst: Systemeinstellungen › Datenschutz & Sicherheit › Lokales Netzwerk.
Deine [Geheimnisse](/de/secrets/#when-your-first-mate-moves) kommen mit, sobald du auf dem Computer bestätigst, den er verlässt, und du meldest dich dort erneut bei deinen Abos an.
Fehlt einem Computer der Speicherplatz, den der Umzug braucht, bittet **Platz zum Freigeben suchen** unter dieser Zeile deinen ersten Offizier, dort nachzusehen; seine Karte listet, was weg kann, und nichts wird gelöscht, solange du es nicht auswählst.

## Eine Kopie auf einem anderen Computer behalten {#keep-a-copy-on-another-computer}

Ein Computer, der Arbeit ausführt, kann eine aktuelle Kopie des Protokolls deines ersten Offiziers behalten.
Wenn der Computer, auf dem dein erster Offizier lebt, dann verloren geht oder lange außer Reichweite ist, kann dieser Computer [übernehmen](#take-over).

1. Öffne auf dem Computer, auf dem dein erster Offizier lebt, die Einstellungen → **Geräte** und wähl den anderen Computer.
2. Öffne sein Menü, die drei Punkte in seiner Zeile, und wähl **Hier eine Kopie behalten**.

Er legt eine vollständige Kopie an, dann jede Änderung, die dein erster Offizier speichert.
Seine Zeile sagt, wo die Kopie steht, etwa **Kopie aktuell** oder **Kopie holt auf · 3 Änderungen**, und solange er außer Reichweite ist, **Kopie von** einer Uhrzeit.
Du kannst auf mehr als einem Computer eine Kopie behalten.

Die Kopie enthält die Aufgaben, Karten, Unterhaltung, das Wissen und die Automatisierungen deines ersten Offiziers.
Dieser Computer öffnet sie nie, bis er übernimmt.
Für sich genommen enthält die Kopie keine deiner Projekte, Anmeldungen oder Geheimnisse:

- Wenn er übernimmt, wird jedes Projekt von dort, wo es liegt, erneut geklont.
  Ein Projekt, das nur auf dem verlorenen Computer lag, beginnt dort leer.
- **Bereit zur Übernahme** in seinem Menü listet auf, was dieser Computer noch bräuchte, etwa eine eigene Anmeldung bei jedem Abo, das dein erster Offizier nutzt, und dort, wo deine Projekte liegen.
  Eine Schaltfläche für jeden Punkt, etwa **Dort bei GitHub anmelden**, startet diese Anmeldung aus diesem Fenster.
- **Geheimnisse dort behalten** in derselben Liste behält deine Geheimnisse bei der Kopie, sobald du auf diesem Computer selbst bestätigst.
  Siehe [Geheimnisse](/de/secrets/#when-your-first-mate-moves).

**Keine Kopie mehr behalten** in dieser Liste beendet es, und dieser Computer löscht seine Kopie, sobald er in Reichweite ist.

Vor einem Zusammenführen, einem Push oder der Nutzung eines Geheimnisses wartet dein erster Offizier, bis jede Kopie in Reichweite jede Änderung bis dahin hat.
Ein Computer, der dann übernimmt, weiß, was schon getan wurde, und tut es nicht noch einmal.

## Übernehmen {#take-over}

Solange der Computer, auf dem dein erster Offizier lebt, außer Reichweite ist, kann ein Computer, der eine Kopie behält, übernehmen: Dein erster Offizier startet dort aus seiner Kopie.
Nichts übernimmt von selbst, und kein Timer entscheidet: Nur dein Klick zählt.

Öffne Infinitary auf einem Computer, der eine Kopie behält, und öffne die Einstellungen → **Geräte**.
Unter **Steuerung** sagt **Übernehmen**, von wann diese Kopie ist und ob der Computer deines ersten Offiziers gesagt hat, dass er schlafen geht oder dass Infinitary dort beendet wurde.
Es listet auch jede andere Kopie auf, markiert mit **vielleicht neuer**, wenn sie mehr Änderungen enthalten könnte.
Wenn eine neuere Kopie in Reichweite ist, holt dieser Computer sie zuerst.

1. Drück **Übernehmen**.
2. Drück zur Bestätigung noch einmal **Übernehmen**, oder **Bleiben**, damit alles bleibt, wie es ist.
3. Bestätige auf einem Mac mit Touch ID oder deinem Passwort, auf einem Windows-PC mit Windows Hello oder deinem Windows-Passwort.

Dein erster Offizier startet dann auf diesem Computer, der zum Computer wird, auf dem dein erster Offizier lebt.
Deine anderen Computer und dein Telefon finden ihn dort von selbst, ohne neuen Link.
Eine Karte dort fragt nach jeder Anmeldung, die fehlt, und du fügst deine Geheimnisse erneut hinzu, außer er hat sie behalten.

Dein Telefon kann einen Computer ebenfalls bitten zu übernehmen.
Solange dein Computer außer Reichweite ist, tipp auf die Zeile unter der oberen Leiste des Telefons, die das sagt, oder öffne die Einstellungen des Telefons und tipp auf **Dein Computer**.
Dort steht **Übernehmen** für jeden Computer, der eine Kopie behält, und danach wirst du nach Face ID oder deinem Code gefragt.

### Wenn der verlorene Computer zurückkommt {#if-the-lost-computer-comes-back}

Der Computer, der verloren war, ist nicht mehr der Computer deines ersten Offiziers, wenn er zurückkommt, und behält stattdessen eine Kopie.
Unter **Abgegeben** listen seine Einstellungen → **Geräte** auf, was er nach der Kopie gespeichert hat und was deinen ersten Offizier nie erreicht hat.
Er legt dieses Protokoll beiseite, und nichts öffnet es je wieder.

Wenn zwei Computer beide als dein erster Offizier antworten, fragt dich Einstellungen → **Geräte** unter **Zwei erste Offiziere**: **Diesen behalten** oder den anderen behalten.
Zusammenführungen, Pushes und Nutzungen eines Geheimnisses warten, bis du wählst, und der, den du nicht behältst, stoppt und behält eine Kopie des anderen.

## Wie Computer einander finden {#how-computers-find-each-other}

Einstellungen → **Geräte** zeigt **Wie andere Geräte diesen Computer finden**: **In diesem Netzwerk** und **In deinem privaten Netzwerk**.
**Über das Internet** lautet „Nie. Infinitary öffnet diesen Computer nicht zum Internet.“
Um deinen ersten Offizier von anderswo zu steuern, bring beide Computer in dasselbe private Netzwerk.

### Deinen ersten Offizier unter einer anderen Adresse erreichen {#reach-your-first-mate-at-another-address}

Ein Computer kann einen seiner Ports an einen anderen weitergeben, wie ein Windows-PC an ein Linux-System, das er ausführt.
Dein erster Offizier antwortet dann unter einer Adresse, die sein eigener Computer nicht kennt.
Öffne auf einem Computer, der ihn steuert, während er nicht erreichbar ist, Einstellungen → **Geräte** und drücke unter seiner Zeile **… unter einer anderen Adresse erreichen**.
Gib die Adresse ein, oder Adresse und Port, und drücke **Ausprobieren**.
Infinitary behält die Adresse nur, wenn dein erster Offizier dort mit seinem eigenen Schlüssel antwortet, und verbindet sich dann dort.
Dein erster Offizier bietet diese Adresse dann deinen anderen Geräten nach seinen eigenen an, unter **Adressen von deinen Geräten**, wo **Entfernen** sie wieder entfernt.

## Integriertes Tailscale {#built-in-tailscale}

Du kannst einen Computer mit Infinitary auch direkt mit deinem Tailscale-Netzwerk verbinden, ohne die separate Tailscale-App darauf zu installieren. Öffne **Einstellungen → Geräte**, schalte **Tailscale** ein und melde dich auf der Tailscale-Seite an. Von dem Computer, auf dem dein erster Offizier lebt, oder einem steuernden Computer aus kannst du integriertes Tailscale für jeden verbundenen Computer auch direkt in seiner Zeile unter **Einstellungen → Geräte** einschalten, anmelden und abmelden.
Auf einem Computer, der deinen ersten Offizier steuert, liegt der Schalter dieses Computers in seiner eigenen Zeile unter **Deine Geräte**, mit dem Titel **Tailscale auf diesem Computer**. Er bleibt dort, solange der Computer deines ersten Offiziers nicht erreichbar ist, dann in der Zeile dieses Computers allein.

**Deine Geräte** zeigt, welche deiner Geräte mit Tailscale verbunden sind. Jede Linie zwischen zwei Geräten zeigt **Kein Tailscale** in Orange, wenn eines der beiden Enden nicht mit Tailscale verbunden ist, und die Leiste zählt, wie viele deiner Geräte es sind. Ein Computer ohne Tailscale sagt in seiner Zeile, dass er aus einem anderen Netzwerk den Computer deines ersten Offiziers nicht erreicht. Ein Computer mit der separaten Tailscale-App zählt als verbunden, und die Linie eines Telefons warnt nur, solange der Computer deines ersten Offiziers nicht mit Tailscale verbunden ist.

Solange das integrierte Tailscale aktiv ist, erscheint dieser Computer in deinem Tailnet als `infinitary-<computer>`, neue Kopplungslinks enthalten seine Tailscale-Adresse und ein steuernder oder Arbeitscomputer mit aktiviertem integriertem Tailscale wählt ihn direkt über sein eigenes Gerät an, wenn lokale Adressen nicht antworten. Der Zugriff erfordert weiterhin die Infinitary-Kopplung und gepinnte Geräteschlüssel; der Tailscale-Anrufername dient nur als Hinweis.

Tailscale sieht nur, dass dieser Computer in deinem Tailnet online ist, und leitet verschlüsselte WireGuard-Pakete weiter, wenn keine direkte Verbindung möglich ist; deine Aufgaben, Nachrichten, Dateien und Schlüssel sieht es nie, und der Tailscale-Log-Upload ist beim Kompilieren entfernt.

Siehe auch [iPhone und iPad](/de/iphone-and-ipad/) und [Fehlerbehebung](/de/troubleshooting/).
