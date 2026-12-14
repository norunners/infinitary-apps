---
source:
  start:
    "97a4321c6dc93ec5"
  "#a-tasks-own-browser":
    "d4cc7135831250fe"
  "#how-it-finds-pages":
    "07592330cd06580f"
  "#watch-it-work":
    "5c437ad4a0b07294"
  "#take-control":
    "80e0d46038b47f19"
  "#point-at-a-place-on-the-page":
    "510b7d8da72dba9b"
  "#when-a-page-needs-you":
    "00899ce5117f2c30"
  "#signed-in-sites":
    "9238972fb5a402e0"
  "#private-sites":
    "06be0830f254c7a1"
  "#purchases-and-bookings-are-yours":
    "9ddf67213f52de9a"
  "#files-and-downloads":
    "e5a532ba7dfc59d5"
  "#on-your-other-computers":
    "74cb53fc5e7c75ef"
title: Der Browser der Crew
description: Ein Crewmitglied kann für seine Aufgabe Websites in einem eigenen Browser öffnen. Sieh ihm zu, übernimm die Steuerung, wenn eine Seite dich braucht, und entscheide, welche deiner Anmeldungen spätere Aufgaben nutzen dürfen.
---

Ein Crewmitglied kann für seine Aufgabe einen eigenen Browser haben.
Er öffnet Websites und Seiten, die dein Projekt bereitstellt, liest sie, klickt und tippt darin und macht Bilder davon für das Protokoll der Aufgabe.
Du kannst ihm bei der Arbeit zusehen, die Steuerung übernehmen, wenn eine Seite einen Menschen braucht, und sie wieder zurückgeben.
Ein Kauf, eine Buchung oder alles andere, das dich bindet, bleibt immer deine Sache.

Wenn Ihre Organisation Aufgabenbrowser auf dem Hauptcomputer oder auf dem Computer deaktiviert, auf dem die Aufgabe läuft, hat die Aufgabe keinen Browser-Tab. Ein geöffneter Aufgabenbrowser wird geschlossen. Links und Anmeldungen, die Sie öffnen, nutzen weiterhin Ihren Standardbrowser. Gespeicherte Website-Anmeldungen und private Websites können Sie weiterhin in den Einstellungen entfernen.

Ist der Arbeitscomputer nicht verbunden, wenn der Heimcomputer die Aufgabenbrowser ausschaltet, gilt dort bis zur nächsten Verbindung die zuletzt empfangene Richtlinie.

<img class="picture-dark" src="/pictures/browser-dark.webp" alt="Die Karte einer Aufgabe auf ihrem Tab „Browser“, während du die Steuerung hast: „Steuerung zurückgeben“ steht am Anfang der Adressleiste über einer ausgedachten Vereinsseite, die Zeile darunter sagt, dass das Crewmitglied die Seite nicht sieht. Daneben bittet die Entscheidungskarte des Crewmitglieds dich, dich auf der Seite des Vereins anzumelden." width="1272" height="636" />
<img class="picture-light" src="/pictures/browser-light.webp" alt="Die Karte einer Aufgabe auf ihrem Tab „Browser“, während du die Steuerung hast: „Steuerung zurückgeben“ steht am Anfang der Adressleiste über einer ausgedachten Vereinsseite, die Zeile darunter sagt, dass das Crewmitglied die Seite nicht sieht. Daneben bittet die Entscheidungskarte des Crewmitglieds dich, dich auf der Seite des Vereins anzumelden." width="1272" height="636" />

## Der eigene Browser einer Aufgabe {#a-tasks-own-browser}

Der Browser läuft auf dem Computer, auf dem die Aufgabe läuft, und gehört genau zu dieser einen Aufgabe.
Er startet leer und bei nichts angemeldet und ist von deinem eigenen Browser getrennt, sodass er nie die Anmeldungen, den Verlauf oder die gespeicherten Passwörter deines eigenen Browsers nutzt.
Ist auf diesem Computer Google Chrome oder Microsoft Edge installiert, läuft der Browser der Aufgabe darin, auf dieselbe Weise getrennt; sonst nutzt er den von Infinitary.
Auf einem Computer, den deine Organisation verwaltet, kann ihr Administrator Chrome oder Edge vorschreiben: Dann startet jeder Browser mit einem frischen Profil unter der Browserrichtlinie der Organisation, und ist keiner nutzbar, öffnet sich der Browser nicht, und das Crewmitglied und der Browser-Tab sagen, warum.
Sein Fenster bleibt minimiert, und die Bilder, die das Crewmitglied von der Seite macht, holen es nie auf deinen Bildschirm.
Es kann kurz erscheinen, wenn eine Website eine zweite Seite öffnet, und unter Linux auch, wenn der Browser startet.
Nichts, was eine Seite verlangt, öffnet sich in deinem eigenen Browser oder in einer anderen App.
Auch eine Anmeldung, die eine App auf deinem Computer öffnen will, etwa einen Authenticator, wird abgelehnt.
Wenn du die Steuerung hast, sagt es dir die Zeile unter der Adressleiste: Melde dich anders an, etwa mit einem Code.

Der Browser eines Crewmitglieds darf Folgendes öffnen:

- öffentliche Websites über https;
- Seiten auf demselben Computer, etwa ein Projekt, das das Crewmitglied dort laufen lässt;
- eine Website in deinem Büro-, Heim- oder VPN-Netzwerk, sobald du sie unter [Private Websites](#private-sites) einträgst.

Solange das Crewmitglied steuert, sagt der Browser Nein, wenn eine Seite deine Kamera, dein Mikrofon, die Zwischenablage oder Mitteilungen verlangt.
Eine Website, die einen Passkey verlangt, erfährt, dass es keinen gibt, und bietet deshalb einen anderen Weg an, etwa ein Passwort oder einen Code.
Braucht eine Seite eine Anmeldung, einen Code oder eine Zahlung, fragt das Crewmitglied dich ([weiter unten](#when-a-page-needs-you)).

Der Browser stoppt, wenn das Crewmitglied ihn schließt, wenn du **Browser stoppen** drückst, wenn seine Aufgabe geschlossen wird, nach 30 Minuten ohne Nutzung, solange niemand zusieht, oder wenn Infinitary beendet wird.
Jeder Computer führt so viele Aufgabenbrowser gleichzeitig aus, wie sein Arbeitsspeicher zulässt: einen pro 4 GB, höchstens einen pro Prozessor und nie mehr als 16.
Ein Computer mit 16 GB führt vier aus, einer mit 8 GB zwei.

## Wie es Seiten findet {#how-it-finds-pages}

Ein Crewmitglied findet Seiten im Web mit einem Suchwerkzeug, nicht mit seinem Browser, sodass seine Suchen nie ein Browserfenster öffnen und keine Prüfung einer Suchmaschine, ob ein Mensch da ist, es aufhält.
Es sucht mit den Quellen, die du unter **Websuche** in Einstellungen → **Intelligenz** erlaubst: mit der Suche seines eigenen Tarifs, wenn diese Quelle erlaubt ist, sonst mit der ersten erlaubten Quelle der Liste ([Websuche](/de/subscriptions-and-quota/#web-search)).
Crewmitglieder auf Antigravity suchen mit ihrem eigenen Suchwerkzeug.
Sie öffnen den Browser nur, um eine Seite zu benutzen, etwa um sich anzumelden, zu klicken oder ein Formular auszufüllen.
Ist jede Quelle ausgeschaltet, hat ein Crewmitglied kein Suchwerkzeug: Es sucht weiter im Browser und versucht eine andere Suchmaschine, wenn eine fragt, ob es ein Mensch ist.
Antwortet keine Suchmaschine, öffnet es Adressen, die es schon kennt, und sagt in seinem Bericht, was es nicht finden konnte.
Ein Crewmitglied liest eine gefundene Seite, wo es geht, ohne seinen Browser.
Fragt eine Seite, die die Aufgabe braucht, ob es ein Mensch ist, fragt das Crewmitglied dich ([weiter unten](#when-a-page-needs-you)).

## Bei der Arbeit zusehen {#watch-it-work}

Öffne die Karte der Aufgabe und wähl ihren Tab **Browser**, der **Browser** und den Titel der Seite zeigt.
Auch **Browser anzeigen** in der Befehlssuche öffnet ihn, wenn du auf einer Karte zur Aufgabe bist.
Die Karte eines Crewmitglieds kann außerdem eine Schaltfläche tragen, etwa „Try it“ oder „View booking“, die den Browser neben dieser Karte öffnet.

Die Zeile über der Seite zeigt **Zurück**, **Vorwärts** und **Neu laden**, das Adressfeld, **Zeigen auf** und **Mehr**.
Das Adressfeld beginnt mit **Steuerung übernehmen**, dessen Punkt zeigt, wer gerade steuert, und zeigt dann die Adresse der Seite und was das Crewmitglied zuletzt getan hat.
Solange du zusiehst, ist die Seite ein Bild dessen, was das Crewmitglied sieht, und deine Klicks erreichen sie nicht.
Unter **Mehr** findest du **Einpassen** oder **Originalgröße**, **Browser stoppen**, **Seitenadresse kopieren** und **Problem melden**, was eine Nachricht an deinen ersten Offizier beginnt, die du zu Ende schreibst.

Unter der Seite zeigt eine eingeklappte Zeile „Crewmitglied“ die jüngsten Worte des Crewmitglieds.
Klapp sie auf, um die Unterhaltung des Crewmitglieds neben der Seite zu lesen und ihm zu schreiben.
Mit „Ausblenden“ oder Esc legst du die Ansicht weg, und der Browser läuft weiter.

Ein gestoppter Browser nennt den Grund.
**Erneut öffnen** startet einen frischen Browser auf der Seite, auf der er war, nur bei den Websites angemeldet, die diese Aufgabe noch nutzen darf; die Schaltfläche gibt es nicht mehr, sobald die Aufgabe geschlossen ist.

## Die Steuerung übernehmen {#take-control}

1. Drück in der Zeile über der Seite **Steuerung übernehmen**.
   Das Crewmitglied beendet zuerst seine aktuelle Aktion, und die Zeile zeigt „das Crewmitglied beendet seine aktuelle Aktion …“.
2. Die Zeile färbt sich violett, ihre Schaltfläche heißt **Steuerung zurückgeben**, und die Zeile darunter sagt, dass das Crewmitglied diese Seite nicht sieht.
   Deine Klicks, dein Scrollen, Tippen und Einfügen erreichen jetzt die Seite.
3. Drück **Steuerung zurückgeben**, um sie zurückzugeben.
   Bevor du das tust, erinnert dich die Ansicht: „Wenn du die Steuerung zurückgibst, kann das Crewmitglied diesen Browser lesen und nutzen, auch angemeldete Seiten.“

Nichts anderes verschiebt die Steuerung: kein Klick auf die Seite, keine Anmeldung, keine Weiterleitung, kein Ausblenden, keine geschlossene Karte und kein Zeitablauf.
**Browser übernehmen oder zurückgeben** in der Befehlssuche tut dasselbe für den Browser, der gerade auf dem Bildschirm ist.

Solange du die Steuerung hast:

- wird nichts, was du auf der Seite tust, aufgezeichnet, und das Crewmitglied erfährt nie, was die Seite in deiner Zeit gezeigt hat, außer dem Namen einer Website, die eine andere App öffnen wollte;
- du kannst eine Webadresse ins Adressfeld tippen oder einfügen, in das dich ein Klick oder ⌥⌘L (Strg+Alt+L unter Linux und Windows) bringt, und sie mit Enter öffnen; nichts hält fest, was du dort tippst, also muss ein Anmeldelink aus deinen E-Mails nie durch eine Karte;
- eine Website, die über https nicht antwortet, oder ein Link, der zu einfachem http führt, bietet in der Zeile unter dem Adressfeld **Über http öffnen** an; dein Klick öffnet diese Website über http, bis du die Steuerung zurückgibst, das Feld zeigt dort **Nicht sicher**, und das Crewmitglied öffnet Websites weiterhin nur über https;
- fragt dich eine Seite, die deine Kamera, dein Mikrofon, die Zwischenablage oder Mitteilungen verlangt, in einer Zeile über der Seite, mit **Einmal erlauben** und **Nicht jetzt**, und „Steuerung zurückgeben“ nimmt zurück, was du erlaubt hast;
- öffnet eine Seite, die eine Datei verlangt, die eigene Dateiauswahl von Infinitary für dich.

Nachdem du die Steuerung zurückgegeben hast, sieht sich das Crewmitglied die Seite neu an.
Was du in die Felder der Seite getippt hast, liest es nicht: Sie erscheinen als ausgefüllt, ihre Worte bleiben verborgen.
Ein Bild der Seite macht es nur mit einem Grund, den es angibt und der in der Aktivität der Aufgabe steht, und nie von einer Seite, die enthält, was du getippt hast.

## Auf eine Stelle der Seite zeigen {#point-at-a-place-on-the-page}

Um dem Crewmitglied etwas zu einer Stelle der Seite zu sagen, zeig darauf.

1. Drück in der Zeile über der Seite **Zeigen auf**, oder ⇧⌘A (Ctrl+Shift+A unter Linux und Windows).
   Die Seite wird angehalten, und nichts, was du tust, erreicht sie.
2. Drück auf eine Stelle, zieh einen Rahmen, oder wähl **Freihandlinie** und zeichne eine Linie.
   Mit der Tastatur gehst du mit den Pfeiltasten durch die Dinge auf der Seite und drückst Enter.
3. Schreib einen Kommentar, oder lass ihn leer, und drück **Vormerken**.
   Die Notiz zeigt genau das Bild, das gesendet wird.

Esc verlässt **Zeigen auf** ohne Notiz.

Liegt neben der Seite eine Karte, wartet die Notiz bei den Notizen dieser Karte und geht mit deiner Antwort.
Liegt dort keine Karte, wartet sie über dem Nachrichtenfeld „Crewmitglied“ neben der Seite und geht mit deiner nächsten Nachricht an das Crewmitglied.
Nichts erreicht das Crewmitglied, bevor du sendest.
Dann bekommt das Crewmitglied das Bild mit deinen Markierungen, die Adresse und den Titel der Seite und den Namen dessen, was du markiert hast.

**Zeigen auf** funktioniert, während du zusiehst und während du die Steuerung hast.
Während du die Steuerung hast, sagt die Notiz: „Beim Senden sieht das Crewmitglied dieses Bild der Seite.“

## Wenn eine Seite dich braucht {#when-a-page-needs-you}

Ein Crewmitglied, das auf der Seite einen Menschen braucht, für eine Anmeldung, einen Code oder eine Zahlung, fragt dich auf einer Entscheidungskarte.
Die Karte nennt die Website und den Grund, mit einer Schaltfläche für deinen Teil, etwa „Open browser and sign in“, neben einer wie „Leave waiting“.
Währenddessen wartet der Browser auf dich, und die Browser-Zeile der Aufgabe zeigt „pausiert, wartet auf deine Hilfe“.

Drück die Schaltfläche der Karte, und die Seite öffnet sich unter deiner Kontrolle, mit der Karte daneben.
Die Karte hält ihre Anweisungen und alle Werte zum Kopieren im Blick, und mit ihrem Feld kannst du dem Crewmitglied schreiben, während du arbeitest.
Wenn du fertig bist, drück **Steuerung zurückgeben**.
Die Karte verschwindet, das Crewmitglied macht weiter, und alle Worte, die noch im Feld der Karte stehen, gehen mit deiner Rückgabe mit.

## Angemeldete Websites {#signed-in-sites}

Wenn ein Crewmitglied dich bittet, dich anzumelden oder ein Konto anzulegen, bleibt das, wobei du dich anmeldest, im eigenen Browserprofil dieses Computers.
Die Anmeldung gilt für die ganze Website, sodass eine Anmeldung auf der eigenen Anmeldeseite von example.com auch für ihre anderen Seiten gilt, etwa developer.example.com.
Wenn du **Steuerung zurückgeben** drückst, fragt dich eine Zeile über der Seite, was spätere Aufgaben tun dürfen, etwa „Deine Anmeldung bei example.com bleibt auf diesem Computer. Spätere Aufgaben:“:

- **Ohne Nachfrage nutzen** steht vorn und ist für eine neue Website ausgewählt.
  Eine spätere Aufgabe öffnet die Website angemeldet, ohne Karte, und ihre Aktivität nennt es jedes Mal.
  Eine Zahlung oder eine endgültige Übermittlung deckt das nie ab.
- Bei **Jedes Mal fragen** fragt eine spätere Aufgabe, die die Website braucht, auf ihrer Karte, die neben **Selbst anmelden** zusätzlich **Meine Anmeldung bei example.com nutzen** zeigt.
  Ein Klick lässt den Browser dieser Aufgabe die Website angemeldet nutzen, und du tippst nichts.

Eine Regel gilt für Aufgaben aus allen Projekten auf diesem Computer.
Ein Browser, der eine angemeldete Website nutzt, öffnet nur diese Website und die Anmeldeseiten, über die er gekommen ist; jede andere Website öffnet sich abgemeldet.
Eine Aufgabe behält die angemeldeten Websites, die sie nutzen darf, wenn ihr Browser von selbst stoppt oder die App neu startet, bis du **Browser stoppen** drückst oder die Aufgabe geschlossen wird.
Meldest du dich aus einem anderen Grund an, etwa nachdem du selbst **Steuerung übernehmen** gedrückt hast, hält die Anmeldung meist nur, bis dieser Browser stoppt.
Die Zeile unter der Seite sagt, welcher Fall es ist, etwa „vorübergehend · behält, wobei du angemeldet bist, bis er stoppt“.

Jeder Computer behält seine eigenen Anmeldungen, und keine wird auf einen anderen Computer oder in eine Datei kopiert.
Sie bleiben im Browserprofil dieses Computers, nicht im geschützten Speicher, und sind daher so sicher wie die Anmeldung und die Festplatte dieses Computers selbst.

Auf dem Computer, auf dem dein erster Offizier lebt, steht die Liste in den Einstellungen → **Geheimnisse** unter **Angemeldete Websites**, mit den Websites jedes Computers unter seinem Namen.
Auf einem Computer, der deinen ersten Offizier von woanders aus steuert, steht sie in den Einstellungen → **Allgemein** unter **Website-Anmeldungen**.
Jede Website zeigt, wann du dich angemeldet hast, ihre Regel **Spätere Aufgaben** und **Entfernen**, was dich auf diesem Computer sofort abmeldet.
**Alle entfernen** meldet diesen Computer bei jeder Website ab, auch bei Anmeldungen, die nie in die Liste kamen.

Websites beenden ihre Anmeldungen von Zeit zu Zeit selbst, und das Crewmitglied fragt dich dann erneut.
Hat eine gespeicherte Anmeldung die Seite nicht angemeldet, steht auf der nächsten Karte **Selbst anmelden** vorn, und **Meine Anmeldung nutzen (hat letztes Mal nicht funktioniert)** bleibt als zweite Wahl.

## Private Websites {#private-sites}

Eine Website in deinem Büro-, Heim- oder VPN-Netzwerk ist nur erreichbar, wenn du sie einträgst.
Braucht ein Crewmitglied eine, fragt dich dein erster Offizier auf einer Karte, etwa „Let task browsers reach wiki.corp.example?“.
Drück **Erlauben**, um sie hinzuzufügen, oder **Nicht jetzt**; dein erster Offizier trägt nie selbst eine ein.

Die Liste steht unter **Private Websites** in den Einstellungen → **Integrationen** und gilt auf allen deinen Computern.

- Drück **Website**, tipp einen Namen wie `wiki.corp.example` und drück **Hinzufügen**.
- Ein Suffix wie `.corp.example.com` deckt jeden Namen darunter ab.
- Ein Eintrag ist ein Name, nie eine numerische Adresse.
- **Entfernen** nimmt eine Website von der Liste, und Aufgabenbrowser erreichen sie sofort nicht mehr.

Eine eingetragene Website öffnet sich über https oder http, von jeder Seite aus, wie in einem gewöhnlichen Browser.
Sie erreicht nie ein Programm, das nur innerhalb des Computers selbst lauscht.

## Käufe und Buchungen sind deine Sache {#purchases-and-bookings-are-yours}

Ein Kauf, eine Buchung oder jede andere Übermittlung, die dich bindet, ist deine Sache, auf der eigenen Seite der Website, unter deiner Kontrolle.
Das Crewmitglied füllt sie bis zur letzten Schaltfläche aus und hält dort an.

Dann fragt es auf einer Prüfkarte, die nennt, wozu du dich verpflichtest, gelesen von der Seite, wie sie jetzt ist.
Bei einer Reise sind das die Strecke, Daten und Uhrzeiten, Fahrgäste, Verkäufer, Gesamtpreis und Währung sowie die Gepäck- und Tarifbedingungen.
Die Karte nennt auch alles, was noch unsicher ist, und was sich seit deiner letzten Wahl geändert hat.
Ihre Schaltfläche nennt deinen Teil, etwa „Open browser and pay“, neben einer wie „Stop here“.

- Ändern sich Preis oder Bedingungen nach der Prüfung, hält das Crewmitglied an und fragt erneut.
- Nachdem du bezahlt und die Steuerung zurückgegeben hast, liest das Crewmitglied, was die Seite als Ergebnis zeigt, und behält nur das Resultat, etwa eine Buchungsnummer.
  Die Kartendaten, die du getippt hast, bleiben vor ihm verborgen.
- Bestätigt die Seite es nicht, sagt das Crewmitglied klar, dass es nicht weiß, ob es durchgegangen ist.
  Es sendet es nie erneut und sieht dort nach, wo die Website es auflistet, etwa bei deinen Buchungen, bevor es dich fragt.
- Der Browser sendet ein Formular nie zweimal: Das Neuladen einer Seite, die ein Formular beantwortet hat, sendet es nicht noch einmal.

## Dateien und Downloads {#files-and-downloads}

Eine Datei, die eine Seite herunterlädt, auch eine, die du herunterlädst, während du die Steuerung hast, wird bei den Nachweisen der Aufgabe gespeichert, und die Aktivität der Aufgabe vermerkt jede einzelne.
Verlangt eine Seite eine Datei, kann das Crewmitglied ihr nur eine Datei aus der Arbeitskopie der Aufgabe geben.
Eine Datei, die es nicht hat, musst du geben: Es fragt dich auf einer Karte, die dir den Browser übergibt.

## Auf deinen anderen Computern {#on-your-other-computers}

Eine Aufgabe, die auf einem deiner anderen Computer läuft, hat ihren Browser dort.
Du siehst ihm zu und übernimmst die Steuerung aus jedem Fenster, wie bei einem Browser auf diesem Computer.
Dieser Computer behält seine eigenen angemeldeten Websites, und die Liste der [privaten Websites](#private-sites) gilt auch dort.
Eine Seite dort, die eine Datei verlangt, während du die Steuerung hast, wartet auf das Crewmitglied, weil die Dateiauswahl von Infinitary diesen Computer nicht erreicht.
Siehe [Deine anderen Computer](/de/your-other-computers/).
