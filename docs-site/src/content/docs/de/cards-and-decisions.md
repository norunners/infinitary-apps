---
source:
  start:
    "9d7e569be61670c2"
  "#the-stack":
    "825662c3f206eb1f"
  "#which-project-a-card-is-about":
    "18593b55bd1241fb"
  "#the-list":
    "67cce1561ba5ecb6"
  "#side-by-side-on-a-wide-window":
    "2de24cc20d9b6468"
  "#notes-and-decisions":
    "bf6b3aee1900440d"
  "#answering-a-decision":
    "bcfa5ef78ceec0be"
  "#old-and-new-wording":
    "c05bed1b00287465"
  "#the-reply-field-and-the-thread":
    "8861058583725f9d"
  "#pointing-at-part-of-a-card":
    "59a116f170d01d5d"
  "#pointing-at-a-picture":
    "fcd6ef23f15f740f"
  "#putting-a-card-aside":
    "991e188c22a3d426"
  "#maximizing-a-card":
    "85b900b8ab9b6012"
  "#when-a-card-no-longer-fits":
    "7933ab3dbe226270"
  "#finding-words-in-a-card":
    "b8d71a7e044ef381"
  "#links-in-a-card":
    "385e226415cbfc72"
  "#merge-cards":
    "2d88f0eeb6edcf79"
  "#critique-a-plan":
    "b0dd380476e9a04a"
  "#things-only-you-can-do":
    "025ed1270e1337c3"
  "#past-cards":
    "db44c21a731ab8a2"
title: Karten und Entscheidungen
description: Wie dein erster Offizier und deine Crew dir Antworten und Entscheidungen als Karten bringen und wie du sie beantwortest.
---

Eine Karte ist der Weg, auf dem dein erster Offizier oder ein Crewmitglied dir etwas bringt.
Sie trägt eine Antwort, einen Befund oder eine Entscheidung, mit den Belegen dahinter.
Karten erscheinen in der Mitte des Fensters, über deinem ersten Offizier.

## Der Stapel {#the-stack}

Wenn mehr als eine Karte wartet, bilden sie einen Stapel, und du siehst jeweils eine.
Eine neue Karte kommt an, ohne die zur Seite zu schieben, die du gerade liest.
Unter Karten derselben Art kommen die zu dringenderen Aufgaben zuerst, danach die ältesten; ändert sich die Priorität einer Aufgabe, ordnen sich die Karten neu, ohne die zu verschieben, die du gerade liest.

- **Nächste Karte anzeigen**: ⇧⌘] (Ctrl+Shift+] unter Linux und Windows).
- **Vorherige Karte anzeigen**: ⇧⌘[ (Ctrl+Shift+[ unter Linux und Windows).

Um eine Karte direkt zu finden, öffne die Befehlssuche mit ⌘K (Ctrl+K unter Linux und Windows) und tippe einen Teil ihres Titels, Projektnamens oder Aufgabenschlüssels ein.
Wähle die Karte unter **Karten** aus und drücke Enter, um sie nach vorne zu holen, auch wenn du sie beiseitegelegt hast oder der Projektfokus sie zurückhält.
Wähle in der Befehlssuche **Zu einer Karte wechseln**, um alle offenen Karten ohne Filter aufzulisten.

Eine Aufgabe mit einer Karte, die auf dich wartet, steht in „Aufgaben“ unter „Wartet auf dich“.
Die Tasten auf dieser Seite sind die Standardtasten; [Tastatur](/de/keyboard/) listet jede Taste auf, für jeden Tastensatz, den du wählen kannst.

## Zu welchem Projekt eine Karte gehört {#which-project-a-card-is-about}

Eine Karte zu einer Aufgabe beginnt ihre oberste Zeile mit dem Schlüssel der Aufgabe, etwa `WEB-12`.
Sein Projektteil, `WEB`, ist heller als seine Nummer, damit du auf einen Blick siehst, welches Projekt eine Karte geschickt hat.
Zeig auf den Projektteil oder geh mit Tab zu ihm, um den Namen des Projekts zu sehen, wie viele seiner Aufgaben auf dich warten, gerade arbeiten oder untätig sind, und seine Repositorys, wenn es mehr als eins hat.
Zeig auf die Nummer, um die Zusammenfassung der Aufgabe zu sehen.
Ein Klick auf einen der beiden Teile oder Enter darauf öffnet die Aufgabe.
Ein Aufgabenschlüssel in den Worten einer Karte, in ihrem Verlauf oder im Bereich Aktivität teilt sich genauso, und seine Teile funktionieren genauso.
Eine Karte, die dein erster Offizier schreibt, nennt in ihrer obersten Zeile keine Aufgabe. Stattdessen nennt sie die Projekte der Aufgaben, auf die sie wirkt oder die sie erwähnt, etwa `APP · WEB · first mate`, und eine Zahl wie `+1` für die Projekte nach den ersten beiden.
Zeig auf ein Projekt oder geh mit Tab zu ihm, um seine Zusammenfassung zu sehen; ein Klick darauf öffnet die Aufgabe aus diesem Projekt.

## Die Liste {#the-list}

Um alle wartenden Karten auf einmal zu sehen, drücke **Liste** im Ansichten-Umschalter links neben den Kartennummern oder ⇧⌘U (Ctrl+Shift+U unter Linux und Windows).
Der Umschalter hat drei Teile, **Liste**, **Stapel** und **Unterhaltung**, und hebt die Ansicht hervor, die du siehst; ⌥⌘← und ⌥⌘→ zeigen die Ansicht links oder rechts davon.
In Ruhe zeigt er nur die Ansicht, in der du bist; die anderen beiden erscheinen, sobald der Zeiger oder die Tastatur ihn erreicht.
Jede Karte wird zu einer Zeile, in derselben Reihenfolge wie der Stapel, mit ihrer Art, ihrem Aufgabenschlüssel, ihrem Titel und wann sie ankam; ein blauer Punkt markiert eine Karte, die du noch nicht gelesen hast, und ein orangefarbener Punkt eine, an der gerade ein Crewmitglied arbeitet (er ersetzt den blauen Punkt, während der Titel hell und fett bleibt).
Drücke eine Zeile oder geh mit ↑ und ↓ zu ihr und drücke Enter, um ihre Karte zu öffnen.
Sobald du die Karte beantwortest oder beiseitelegst, kommt die Liste zurück, mit der nächsten Karte ausgewählt; Esc oder **Liste** im Umschalter kehrt zurück, ohne zu antworten.
Unter dem Mauszeiger bietet eine Zeile **Beiseitelegen** an, und eine Notiz zusätzlich ihr eigenes Häkchen, sodass du sie erledigen kannst, ohne sie zu öffnen.
Das Minus oben rechts in der Titelleiste der Liste legt alle Karten auf einmal beiseite, wie ⌥⇧⌘M (Ctrl+Alt+Shift+M unter Linux und Windows), und macht die Fenstermitte frei.
Karten, die du beiseitegelegt hast, liegen zusammengeklappt am Ende der Liste.
Drücke **Stapel**, um wieder eine Karte nach der anderen zu sehen; die App merkt sich deine Wahl.

## Nebeneinander in einem breiten Fenster {#side-by-side-on-a-wide-window}

In einem breiten Fenster erscheinen die Liste, die Karte und die Unterhaltung nebeneinander als Spalten, überall dort, wo die Mitte des Fensters neben einer Karte sonst leer bliebe.
Ist Platz für zwei, steht die Liste neben der Karte, und wenn du die Unterhaltung öffnest, erscheint sie an der Stelle der Liste; ist Platz für drei, stehen alle drei.
Immer nur eine Spalte nimmt ↑, ↓ und Enter an, und ihr Teil des Umschalters ist unterstrichen: ⌥⌘← und ⌥⌘→ wechseln zwischen den Spalten, und ⇧⌘U (Ctrl+Shift+U unter Linux und Windows) wechselt zwischen der Liste und der Karte.
In der Liste zeigen ↑ und ↓ jede Karte gleich daneben, und Enter wechselt zur Karte.
Esc kehrt zu der Spalte zurück, aus der du kamst; bei zwei Spalten schließt Esc in der Unterhaltung diese und bringt die Liste zurück.
Eine maximierte Karte überdeckt weiterhin die Spalten, und Esc bringt sie zurück.
Um immer nur eine Ansicht zu sehen, schalte **Ansichten in breiten Fenstern nebeneinander zeigen** unter Einstellungen, Erscheinungsbild aus.

## Notizen und Entscheidungen {#notes-and-decisions}

<img class="picture-dark" src="/pictures/window-dark.webp" alt="Eine Entscheidungskarte in der Mitte des Fensters, über dem Nachrichtenfeld: eine Frage mit zwei Optionen, das Antwortfeld und die Schaltflächen „Ablehnen“, „Sichern und aufschieben“ und „Bestätigen und bauen“." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="Eine Entscheidungskarte in der Mitte des Fensters, über dem Nachrichtenfeld: eine Frage mit zwei Optionen, das Antwortfeld und die Schaltflächen „Ablehnen“, „Sichern und aufschieben“ und „Bestätigen und bauen“." width="1280" height="720" />

Eine Karte ist von einer von zwei Arten, die oben auf ihr steht:

- Eine **Notiz** sagt dir etwas und fragt nichts.
  Ihre einzige Schaltfläche ist **Verstanden** oder **Fertig**, wenn das Lesen die Aufgabe abschließt, auf die sie antwortet.
- Eine **Entscheidung** bittet dich zu wählen.
  Sie bietet zwei oder drei Möglichkeiten, und die, die ihr Verfasser empfiehlt, ist die Hauptschaltfläche.

Die meisten Entscheidungen haben außerdem eine dezente Schaltfläche **Ablehnen**, um die Karte ohne eine ihrer Optionen zu beenden; tippe in das Feld darunter, wenn du den Grund nennen möchtest.

## Eine Entscheidung beantworten {#answering-a-decision}

Drück eine Schaltfläche, um zu wählen.
⌘1 (Ctrl+1 unter Linux und Windows) drückt die Hauptschaltfläche, und ⌘2 bis ⌘4 die anderen.

Manche Karten stellen in ihrem Text mehr als eine Frage, jeweils neben dem Teil, auf den sich die Frage bezieht.
Wähl für jede eine Antwort und drück dann eine Schaltfläche, um alle zusammen zu senden.
Ein Klick in die Karte sendet nie von selbst etwas.
Um deine Antworten zu senden, ohne zu wählen, drück in einer Frage ⌘Enter (Ctrl+Enter unter Linux und Windows): Sie gehen als Antwort mit allem, was im Antwortfeld steht, und die Karte bleibt.

- Nichts wird für dich vorgewählt.
  Die Möglichkeit, die ihr Verfasser empfiehlt, trägt das Etikett **Empfohlen**.
- Eine Frage, die du überspringen darfst, kennzeichnet diese Möglichkeit stattdessen mit **Standard**.
  Lässt du die Frage unberührt, ist deine Antwort der Standard.
- Eine Zahl bei den Schaltflächen sagt, wie viele Fragen noch eine Antwort brauchen.
  Passen die Schaltflächen nicht in eine Zeile, stehen die Zahl und **Ablehnen** neben dem Antwortfeld.
- Jede Frage mit Möglichkeiten endet mit **Etwas anderes**.
  Wähl es und schreib deine eigene Antwort in das Feld, das sich öffnet.

## Alte und neue Formulierung {#old-and-new-wording}

Wenn eine Karte dich bittet, eine neue Formulierung für etwas zu bestätigen, das bereits gilt, etwa eine Vorgabe, die Nachricht einer Automatisierung, einen Leitfaden oder die Anweisungsdatei eines Projekts, zeigt sie die aktuelle Formulierung neben der vorgeschlagenen.
Wörter, die die neue Formulierung entfernt, sind durchgestrichen, und Wörter, die sie hinzufügt, sind hervorgehoben.
Auf einer schmalen Karte steht die vorgeschlagene Formulierung unter der aktuellen.
Eine sehr lange Formulierung oder eine, die kaum etwas mit der aktuellen gemeinsam hat, wird ganz und ohne Markierungen gezeigt.

## Das Antwortfeld und der Verlauf {#the-reply-field-and-the-thread}

Jede Karte hat unter ihrem Text ein Feld mit dem Hinweis „noch etwas hinzuzufügen?“, außer der Begrüßungskarte.
Eine Antwort unter einer Karte, die erscheint, während dein erster Offizier ausfällt, wartet, bis er zurück ist, und die Karte bleibt, bis dein erster Offizier dort antwortet.

- Schreib hinein und drück auf **Chat**, um eine Antwort zu senden, ohne zu wählen.
- Schreib hinein und drück auf eine Möglichkeit, um deine Worte mit dieser Wahl zu senden.

Eine Antwort geht an den, der die Karte geschrieben hat.
Auf einer Karte, die Infinitary selbst zeigt, geht eine Antwort an das Crewmitglied, das sie angefragt hat, sonst an deinen ersten Offizier.
Die erste Antwort öffnet neben der Karte einen Verlauf, und der Verfasser antwortet dort.
Das Feld und die Knöpfe der Karte wandern an den Fuß des Verlaufs, und **Chat** bleibt der letzte, nach der Hauptwahl.
Ändert der Verfasser die Karte als Antwort, wird die Karte an Ort und Stelle überarbeitet, und der Verlauf sagt das.
Um den Verlauf wieder in die Karte einzuklappen, drück ⌘\ (Ctrl+\ unter Linux und Windows).

Die Karte bleibt an ihrem Platz, während ihr Verfasser an deiner Antwort arbeitet.
Ein Crewmitglied zeichnet seine Karte einmal neu, wenn es fertig ist.

Wenn deine Worte im Verlauf entscheiden, was eine Entscheidungskarte fragt, kann ihr Verfasser seine Antwort so markieren, dass sie die Karte erledigt.
Die Wahlmöglichkeiten der Karte verschwinden, und sie bleibt vor dir, markiert mit „Durch deine Antwort entschieden“, dem Entschiedenen und einem **Schließen**.
Deine Worte bleiben als Antwort der Karte erhalten, sodass dieselbe Frage nicht noch einmal gestellt wird.

## Auf einen Teil einer Karte zeigen {#pointing-at-part-of-a-card}

Um zu sagen, um welchen Teil einer Karte es dir geht, zeig darauf.

1. Drück **Zeigen auf**, den Zeiger oben rechts auf der Karte, vor der Lupe, oder ⇧⌘A (Ctrl+Shift+A unter Linux und Windows).
2. Klick auf einen Teil der Karte, oder geh mit den Pfeiltasten dorthin und drück Enter.
3. Schreib einen Kommentar, oder lass ihn leer, und drück **Vormerken**.

Du kannst auch Worte in der Karte markieren und darunter **Anmerken** drücken.
Daneben steht **Kopieren**, das die markierten Worte vollständig kopiert, wie ⌘C (Ctrl+C unter Linux und Windows).
Ein Rechtsklick auf markierte Worte im Hauptfenster von Infinitary öffnet ein Menü mit **Kopieren**, in einem Textfeld auch mit **Ausschneiden**, **Einsetzen** und **Alles auswählen**.
Eine Webseite im Browser-Tab einer Aufgabe, ein geöffnetes Bild und der Wissensgraph behalten ihren eigenen Rechtsklick.

Du kannst auch einen Cursor durch die Worte einer Karte bewegen und mit der Tastatur markieren oder antworten, wie im Normal- und visuellen Modus von Vim.
Mit den Vim- oder Tmux-Tasten zeigt eine Bewegungstaste auf einer Karte (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Pos1 oder Ende) den Cursor dort, wo du geklickt hast, oder bei den ersten sichtbaren Worten, während ↑, ↓ und Leertaste weiter scrollen und den Cursor mitnehmen.
Mit anderen Tasten suchst du in den Befehlen nach **Cursor in der Karte bewegen** (oder **Wörter in der Karte auswählen**, um sofort zu markieren).
Auf einer Entscheidungskarte springst du mit `{` und `}` unter Vim oder Tmux (oder **Nächste Frage** und **Vorherige Frage** mit anderen Tasten) zwischen Fragen und nach der letzten auf die unteren Schaltflächen; Leertaste wählt eine Option, Eingabetaste wählt eine Einzeloption und geht zur nächsten Frage, `1` bis `9` wählen nach Nummer, und `i` oder Eingabetaste öffnen ein Textfeld, aus dem Escape zurück zum Cursor führt.
Vom Cursor aus startet Umschalt mit einem Pfeil (oder `v` unter Vim oder Tmux) die Wortauswahl, Bewegungstasten erweitern sie (`o` tauscht die Enden unter Vim oder Tmux), und Eingabetaste schreibt eine Notiz, `y` kopiert und `V` (Umschalt+V) unter Vim oder Tmux zeigt auf den ganzen Teil.
Escape kehrt aus der Auswahl zum Cursor zurück und ein zweites Escape blendet den Cursor aus; nachdem du eine Notiz eingereiht hast, kehrt der Cursor an das Ende dieser Worte zurück.
Ein Streifen unten im Fenster nennt die aktiven Tasten jedes Modus.

Jede Notiz wartet im Verlauf, mit **Nicht gesendet** gekennzeichnet, mit **Bearbeiten** und **Entfernen**.
**Zeigen auf** schaltet sich nach jeder Notiz aus, drück es also für den nächsten Teil noch einmal.
Warten zwei Notizen, zeigt **Chat** **2 Notizen senden** und sendet sie zusammen als eine Antwort.
Der Verfasser der Karte liest jede Notiz mit dem Teil, auf den sie zeigt, und mit ihrer Stelle in Worten: die Option oder Zeile mit den gewählten Wörtern, die Frage oder Überschrift darüber und auf der Karte einer Automatisierung die Aufgabe, in deren Zeile sie stehen.
So erreicht eine Notiz auf einem Wort, das die Karte oft sagt, trotzdem die eine Frage, die du meinst.
Dein erster Offizier gibt eine Notiz nur an die Aufgabe oder den Punkt weiter, den diese Stelle nennt; kann die Stelle mehrere meinen, fragt er dich im Verlauf der Karte, welchen du meinst, bevor er die Notiz weitergibt.

### Auf ein Bild zeigen {#pointing-at-a-picture}

Klick auf ein Bild in einer Karte, um es größer zu sehen.
Drück dort **Zeigen auf**, um eine Stelle im Bild zu markieren.

- Mit **Rahmen oder Stelle** ziehst du einen Rahmen oder drückst auf eine Stelle.
- Mit **Freihandlinie** zeichnest du eine Linie.
- Mit der Tastatur bewegen die Pfeiltasten einen Rahmen, Shift mit einem Pfeil ändert seine Größe, und Enter schreibt die Notiz.

Jede Markierung bekommt eine Nummer, und ihre Notiz wartet im Verlauf mit einer kleinen Kopie des Bildes.
Wenn du sendest, bekommt der Verfasser das Bild mit allen eingezeichneten Markierungen.
Eine Antwort trägt Bilder bis zu 25 MB zusammen.

## Eine Karte beiseitelegen {#putting-a-card-aside}

Jede Karte hat in ihrer Ecke ein Minus, **Beiseitelegen**.
Es blendet die Karte aus, ohne sie zu beantworten.
Deine Auswahl und alles, was du getippt hast, bleiben bei ihr.
Die Karte wartet in „Aufgaben“ unter „Wartet auf dich“ und kommt zurück, wenn ihr Verfasser sie ändert.
Bei einer Entscheidung bleibt die Arbeit, die auf diese Entscheidung wartet, angehalten, bis du antwortest oder **Ablehnen** drückst.

- **Karte beiseitelegen**: ⇧⌘M (Ctrl+Shift+M unter Linux und Windows).
- **Alle Karten beiseitelegen oder zurückholen**: ⌥⇧⌘M (Ctrl+Alt+Shift+M unter Linux und Windows).

Um eine Karte zurückzuholen, klick in „Aufgaben“ auf ihre Aufgabe.

## Eine Karte maximieren {#maximizing-a-card}

**Karte maximieren**, die Pfeile direkt vor dem Minus in der Ecke einer Karte, gibt der Karte die volle Höhe des Fensters für einen langen Text; **Karte wiederherstellen** oder Esc gibt ihr die gewohnte Größe zurück.
Das Nachrichtenfeld tritt zur Seite, solange eine Karte maximiert ist.
Deine geöffneten Seitenpanels bleiben neben der Karte, solange der Platz zwischen ihnen noch für eine Karte in der Größe Voll reicht, und F6 erreicht sie weiterhin.
In einem schmaleren Fenster treten sie zur Seite, und die Karte füllt das Fenster; klapp deine Panels ein, um ihr auch in einem breiten Fenster das ganze Fenster zu geben.

## Wenn eine Karte nicht mehr passt {#when-a-card-no-longer-fits}

Für jeden Grund, aus dem eine Karte weg soll, gibt es einen Weg:

- **Nein, keine davon**: Drücke **Ablehnen**. Die Karte schließt sich, und ihr Verfasser macht ohne diese Optionen weiter.
- **Anderswo geklärt**: Tippe ein, wo es geklärt wurde, und drücke **Ablehnen**. Die Karte schließt sich, und ihr Verfasser liest diese Arbeit und macht von dort weiter, ohne sie zu wiederholen oder rückgängig zu machen.
- **Gilt nicht mehr**: Tippe warum und drücke **Ablehnen**. Die Karte schließt sich, und ihr Verfasser lässt die Frage fallen.
- **Noch nicht**: Drücke **Beiseitelegen**. Die Karte wird ausgeblendet, und ihre Arbeit wartet weiter auf dich.
- **Darüber sprechen**: Tippe deine Worte und drücke **Chat**. Die Karte bleibt offen, während ihr Verfasser antwortet, sie überarbeitet oder zurückzieht.
- **Gesehen und erledigt**: Drücke **Schließen** auf einer beendeten Karte oder **Verstanden** auf einer Notiz. Die Karte verschwindet vom Bildschirm, und das Protokoll bleibt unverändert.

## Worte in einer Karte suchen {#finding-words-in-a-card}

Drück ⌘F (Ctrl+F unter Linux und Windows) oder die Lupe oben in der Karte, um in der Karte auf dem Bildschirm nach Worten zu suchen.
Schreib in das Feld, das sich öffnet, und die Treffer leuchten auf, während du tippst.
Groß- und Kleinschreibung und Akzente spielen keine Rolle.
Ein Zähler wie „2 von 7“ sagt, bei welchem Treffer du bist.

- **Nächster Treffer**: Enter oder ⌘G (Ctrl+G unter Linux und Windows).
- **Vorheriger Treffer**: Shift+Enter oder ⇧⌘G (Ctrl+Shift+G unter Linux und Windows).
- **Suche schließen**: Esc.

Mit den Vim- oder Tmux-Tasten öffnet / die Suche in der angezeigten Karte, Enter verlässt das Feld zur Karte, die Treffer bleiben hervorgehoben, und N und Shift+N springen zum nächsten und vorherigen Treffer.

Die Suche geht durch die ganze Karte: ihren Titel, ihren Text, ihre eingeklappten Abschnitte und ihren Verlauf.
Ein eingeklappter Abschnitt öffnet sich, wenn der Treffer darin liegt.
Sie funktioniert genauso in einer früheren Karte, in [der ganzen Unterhaltung](/de/the-first-mate/#the-whole-conversation) und auf der Karte einer Aufgabe, außer auf ihrem Tab „Browser“.

## Links in einer Karte {#links-in-a-card}

Eine Webadresse in einer Karte öffnet sich in deinem Standardbrowser, wenn du sie anklickst, antippst oder auf ihr Enter drückst.
Das gilt auch für eine Adresse, die ein Crewmitglied als einfachen Text geschrieben hat, etwa in einem Schritt, der eine Anmeldeseite nennt, auf deinem Computer und auf deinem iPhone oder iPad.
Das betrifft Adressen, die mit https:// beginnen, und http://-Adressen auf deinem eigenen Computer.
Eine lange Adresse bricht innerhalb der Karte um.
Eine Adresse, die die App nicht öffnen kann, bleibt als Text stehen, in der Karte und in ihrem Verlauf, damit sie nie wie ein Link aussieht, der nichts tut.
Eine Adresse im Verlauf einer Karte, in deinen Antworten und in denen der Crew, öffnet sich genauso.

## Karten zum Zusammenführen {#merge-cards}

Wenn eine Änderung bereit ist, bringt ihr Crewmitglied eine Karte zum Zusammenführen.
Sie erzählt die Geschichte der Änderung: warum, was sich geändert hat und was geprüft wurde.

**Bilder Vorher und Nachher.**
Jeder Bildschirm, den die Änderung berührt, zeigt nebeneinander, wie er vorher aussah und wie er nachher aussieht.
Ein neuer Bildschirm zeigt nur Nachher.
Klick auf ein Bild, um es größer zu sehen und um [auf eine Stelle darin zu zeigen](#pointing-at-a-picture).
In der großen Ansicht gehen die Pfeiltasten oder die Pfeile an ihren Seiten durch alle Bilder der Karte, sodass Vorher und Nachher eines Bildschirms nur eine Taste auseinanderliegen.
Eine Demo-Aufnahme hat eine Wiedergabetaste.

**Die Risikozeichnung.**
Oben rechts auf der Karte bewertet eine kleine Zeichnung die Änderung nach sieben Punkten: Reichweite, Verhalten, Rückgängig, Belege, Sensibilität, Neuheit und Abhängigkeiten.
Jeder ist niedrig, mittel oder hoch, und die Form wächst zu den höheren hin.
Halt den Zeiger auf einen Punkt, um die Begründung des Crewmitglieds zu lesen.
Es gibt keine Gesamtnote.

**Dateien zum Sichern.**
Eine Änderung kann dir Dateien zum Behalten mitbringen, etwa ein Dokument, das sie bearbeitet, oder ein daraus erstelltes Bild.
Jede hat eine Zeile mit **Sichern**, und nichts erreicht deinen Computer, bevor du darauf drückst.
Brauchen die Worte der Karte den Platz, klappen zwei oder mehr Dateien zu einer Zeile ein, die sie nennt, mit **Alle anzeigen** und **Alle sichern**.
Ein PDF, eine Aufnahme, ein Bild oder ein Ton hat außerdem **Ansehen**, das die Datei im eigenen Betrachter der App über dem Fenster öffnet: Blättere oder zoome in einem PDF mit den Pfeiltasten und + oder -, spiel eine Aufnahme mit der Leertaste ab, sichere sie von dort und drück Esc zum Schließen.
Eine Datei in der Änderung stammt aus der angebotenen Version, und die Zeile sagt, wenn eine Datei aus einer früheren Version erstellt wurde.

**Die Schaltflächen.**
**Pull Request zusammenführen** führt ihn zusammen, **Sorgfältig prüfen** bittet zuerst um ein unabhängiges Review, und **Verwerfen** gibt die Arbeit auf.
Wenn der Host des Projekts noch das Review einer Person braucht, heißt die Schaltfläche **Zusammenführen, sobald genehmigt**: Dein Klick bleibt bestehen, die Aufgabe wartet auf die genannten Reviewer, und die Änderung wird zusammengeführt, sobald sie zustimmen. Wenn GitHub deiner Anmeldung erlaubt, ohne das Review zusammenzuführen, bleibt die Schaltfläche **Pull Request zusammenführen**, die Zeile **Genehmigung** sagt, dass deine Anmeldung ohne sie zusammenführen darf, und dein Klick führt sofort zusammen.
Wenn das Zusammenführen in einem Projekt ein Review braucht, öffnet sich sein Pull Request als Entwurf, und die Schaltfläche lautet **Zum Review senden**: Dein Klick markiert ihn als bereit für die Reviewer, die die Karte nennt, oder die Karte sagt, wer zustimmen darf, wenn der Host niemanden fragt, und die Änderung wird zusammengeführt, sobald sie genehmigt ist.
Unter [Deine erste Aufgabe](/de/your-first-task/) steht, was jede Schaltfläche tut, während die Überprüfungen laufen oder nachdem sie fehlgeschlagen sind.

## Einen Plan kritisieren lassen {#critique-a-plan}

Eine Plankarte, die bereit zur Freigabe ist, hat links neben ihrem Hauptknopf einen Knopf **Kritik**.
Drück ihn, damit ein unabhängiger Prüfer den Plan liest, bevor du ihn freigibst: Er liest die Karte, deine Worte und den Bericht des Planers, nie das Gespräch des Planers, und prüft, ob Richtung und Zuschnitt des Plans stimmen.
Nichts wird freigegeben oder geschlossen, und die Karte bleibt mit einer Kritik-Zeile stehen, die sagt, welches Modell sie liest.
Ist die Kritik fertig, zählt die Zeile ihre Befunde nach Ernst, und der Planer überarbeitet dieselbe Karte: Er ändert den Plan, wo er zustimmt, fragt dich, wo nur deine Wahl entscheidet, und nimmt die Befunde zusammengeklappt in die Karte auf.
Nachdem sich der Plan geändert hat, heißt der Knopf **Erneut kritisieren**.
Automatisch entscheiden und Wischen drücken ihn nie.

## Dinge, die nur du tun kannst {#things-only-you-can-do}

Manchmal braucht eine Änderung nach dem Zusammenführen etwas, das nur du tun kannst, etwa eine App auf einem anderen Computer zu aktualisieren.
Die Karte zum Zusammenführen listet es dann nach der Beschreibung der Änderung auf, unter „Nach dem Zusammenführen musst du …“, mit dem, was passiert, wenn du wartest.
Auch ein Plan kann so einen Schritt brauchen, etwa einen Kauf oder eine Anfrage in deinem Namen.
Seine Karte listet ihn unter „Schritte, die nur du erledigen kannst“ auf, und sobald du den Plan genehmigst, warten die Teile, die den Schritt brauchen, auf ihn.
Ein Plan in Teilen zeigt „Wann jeder Teil und Schritt startet“ als Diagramm nach seinem eigenen Text und seinen Fragen, mit diesen Schritten direkt danach; jeder andere Plan listet seine Schritte ganz oben auf.
Im Diagramm ist jeder Teil und Schritt ein Balken dort, wo er startet, etwa sobald du den Plan freigibst oder sobald ein früherer Teil zusammengeführt ist, mit einer gestrichelten Linie von allem, worauf er wartet.
Jeder Balken ist gleich lang: Die App kennt die Reihenfolge, in der Teile starten, nicht wie lange einer dauert.
Eine Legende unter dem Diagramm nennt jede Markierung, die es zeichnet, und ein Teil, der eine Änderung liefert, hat sein Häkchen für ein sorgfältiges Review in seiner Zeile; ein Teil, der nur eine Antwort findet, sagt, dass er nichts ändert, und hat kein Häkchen.
Wenn jeder Teil und Schritt startet, sobald du den Plan freigibst, listet die Karte sie ohne Diagramm auf, jeweils mit seinem Start, seiner Bedingung und seinem Häkchen für ein sorgfältiges Review.
Die Karte eines Schritts kommt erst, wenn die Crew die Arbeit erledigt hat, die der Schritt braucht.
Ein Schritt kann auch auf ein Release warten: Seine Karte kommt zurück, sobald eines der Tags deines Projekts diese Arbeit enthält, und nennt das Tag.
Ein Plan kann das schon auf seiner Karte sagen, für einen Schritt oder einen Teil, der erst starten soll, wenn ein Release die Arbeit enthält, die er braucht, und das Diagramm nennt diese Wartezeit in seiner Zeile.

Die Karte, die den Schritt ankündigt, und die Karte des Schritts selbst erklären, warum die Crew ihn nicht für dich erledigen kann.
Nachdem du die Änderung zusammengeführt oder den Plan genehmigt hast, kommt jedes davon als eigene Karte zurück.
Tu, was sie sagt, und drück dann ihre Schaltfläche zur Bestätigung.
Hat es nicht funktioniert, füg in ihr Feld ein, was du gesehen hast, und wähl **Es ist fehlgeschlagen**, und dein erster Offizier sorgt für eine Lösung.
Ein Schritt auf einer Website kann außerdem **Im Browser der Crew erledigen** anbieten: Dein erster Offizier startet eine Aufgabe, die den Schritt im Browser der Crew erledigt, und du meldest dich dort nur an, gibst einen Code ein, bezahlst oder wählst.
**Nicht jetzt** lässt es in „Aufgaben“ unter „Wartet auf dich“ liegen.
**Ablehnen** heißt, dass du es nicht tust: Die Karte schließt sich, der Schritt wird verworfen, und dein erster Offizier erfährt dein Nein mit allem, was du geschrieben hast.

Ein Schritt, der Administratorrechte braucht, etwa das Neuerstellen des Systems eines Macs, zeigt seinen genauen Befehl vollständig, mit **Kopieren**.
Im Infinitary-Fenster auf einem Computer, den der Schritt nennt, öffnet **Im Terminal ausführen** den Befehl dort in deinem eigenen Terminal.
Dein Terminal zeigt den Befehl noch einmal und führt ihn erst aus, wenn du Return drückst; das Fenster zu schließen führt nichts aus.
Wie er endete, kommt mit dem Ende seiner Ausgabe in den Verlauf der Karte zurück, und ein Schritt, der mit dem Erfolg seines Befehls erledigt ist, wird von selbst erledigt.
In einem Fenster auf einem anderen Computer oder auf deinem Telefon sagt die Karte, wo du **Im Terminal ausführen** drückst.

## Frühere Karten {#past-cards}

Eine Karte, die du beantwortet hast, bleibt erhalten.
Öffne ihre Aufgabe und wähl den Tab **Karten**, um sie noch einmal zu lesen, zusammen mit dem, was du gewählt hast.
Wenn die Karte Dateien enthielt, erscheinen sie wieder darunter mit **Sichern** (oder **Öffnen**, sobald gesichert) und **Alle sichern**, wenn sie eingeklappt sind, jeweils aus der neuesten Version der Karte; nichts wird kopiert, bis du darauf drückst.
Ein PDF, eine Aufnahme, ein Bild oder ein Ton hat dort auch **Ansehen**.
Auch [die ganze Unterhaltung](/de/the-first-mate/#the-whole-conversation) listet in ihrer Ansicht **Karten** die Karten, die du beantwortet hast.
