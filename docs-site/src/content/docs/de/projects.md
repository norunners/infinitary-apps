---
source:
  start:
    "ffd055e0083c7e6c"
  "#add-a-project":
    "090669ea089c0625"
  "#your-github-gitlab-or-bitbucket-sign-in":
    "aa29f8ec21026628"
  "#several-repositories-in-one-project":
    "32a59e372a5d527f"
  "#move-a-repository-to-another-project":
    "c8f36ce7b626de8d"
  "#tags":
    "6943174dfe3fb49d"
  "#working-copies":
    "d41ec02a271c0d74"
  "#focus-on-one-project":
    "063e21dd28f4633a"
  "#how-changes-reach-your-project":
    "5d43118fa2735990"
  "#settings-from-a-projects-files":
    "0a8db2ad1713381e"
  "#the-accounts-a-project-uses":
    "a5e960276b4c3c6e"
  "#remove-a-project":
    "075fb61057ceb150"
  "#next":
    "064e29330dd32907"
title: Projekte
description: Wie du ein Projekt zu Infinitary hinzufügst, mehrere Repositorys in einem zusammenfasst, ihm Tags gibst, das Fenster auf eines konzentrierst, wählst, wie seine Änderungen zusammengeführt werden, und es entfernst.
---

Ein Projekt ist das, woran deine Crew arbeitet: ein Repository oder mehrere, die zusammengehören, etwa eine App und ihr Dienst.
Ein Repository ist ein Ordner von dir, der mit git verwaltet wird.
Jede Aufgabe gehört zu einem Projekt, und jedes Aufgabenkürzel beginnt mit dem Kürzel seines Projekts, etwa `WEB-12`.
Deine Projekte stehen unter **Einstellungen → Projekte**, und wenn du auf die Zeile eines Projekts drückst, öffnet sich seine Seite.

## Ein Projekt hinzufügen {#add-a-project}

Du kannst ein Projekt auf zwei Wegen hinzufügen.

- **Bitte deinen ersten Offizier.**
  Sag, an welchem Projekt gearbeitet werden soll, zum Beispiel „Klone das Projekt unter“ und dann seinen Link, oder bitte um Arbeit in einem neuen Projekt.
  Wenn deine Bitte konkrete Arbeit nennt, stellt die Einrichtungskarte diese Arbeit voran, klappt die vorgeschlagenen Einstellungen in einer Zeile ein und startet, sobald du **Starten** drückst.
  Wenn noch keine Arbeit ansteht, nennt die Karte das Projekt und seine Einstellungen, und es wird nichts hinzugefügt, bis du **Projekt hinzufügen** drückst.
- **Füg es selbst hinzu.**
  Öffne **Einstellungen → Projekte** und nutze die Zeile **Projekt hinzufügen** am Ende der Liste.

Die Zeile **Projekt hinzufügen** hat vier Schaltflächen:

1. **Ordner auf diesem Computer** fügt einen Ordner hinzu, den du schon hast.
   Wenn der Ordner noch kein git nutzt, startet Infinitary dort git mit einem leeren ersten Commit.
2. **Projekt auf GitHub**, **Projekt auf GitLab** oder **Projekt auf Bitbucket** klont ein Projekt von dort, wo es liegt.
   Wähl es unter **Deine Projekte auf GitHub**, such es mit **Projekt suchen** oder füg seinen Link ein.
   Bei vielen Projekten sind vielleicht nicht alle geprüft, und die Liste sagt das; füg den Link ein, um ein fehlendes Projekt hinzuzufügen.
3. **Neues Projekt** startet ein leeres Projekt mit dem Namen, den du eintippst.
4. **Ein kunchenguid/firstmate-Setup übernehmen** öffnet auf dem Computer deines ersten Offiziers die Ordnerauswahl und entwirft die Umzugsbitte mit dem Pfad dieses Ordners im Nachrichtenfeld, ohne sie abzuschicken (oder entwirft von einem anderen Computer nur den Text); siehe [Von kunchenguid/firstmate umziehen](/de/from-firstmate/).

Ein geklontes oder neues Projekt kommt in deinen Projektordner.
Die Zeile **Neue Projekte kommen in** zeigt diesen Ordner, und **Ordner wählen** ändert ihn.
Projekte, die du schon hinzugefügt hast, wandern dabei nie um.

Das **Aufgabenkürzel** ist optional.
Gib bis zu vier Buchstaben oder Ziffern ein, und die Aufgaben des nächsten Projekts werden damit nummeriert.
Lass es leer, und Infinitary bildet ein Kürzel aus dem Namen des Projekts.

Für ein Projekt bei einem anderen Host frag deinen ersten Offizier.

Wenn Konten auf ausgewählte Projekte beschränkt sind, listet **Projekt hinzufügen** sie mit leeren Kontrollkästchen auf. Markiere nur die Konten, die das neue Projekt verwenden darf. Bei **Alle Projekte** ist es bereits eingeschlossen.

## Deine Anmeldung bei GitHub, GitLab oder Bitbucket {#your-github-gitlab-or-bitbucket-sign-in}

Um ein Projekt zu klonen und seine Änderungen anzubieten, nutzt Infinitary deine Anmeldung bei GitHub, GitLab oder Bitbucket.

Bist du nicht angemeldet, wenn du auf **Projekt auf GitHub**, **Projekt auf GitLab** oder **Projekt auf Bitbucket** drückst, zeigt die Zeile statt deiner Projekte **Bei GitHub anmelden**, **Bei GitLab anmelden** oder **Bei Bitbucket anmelden**.
Diese Schaltfläche öffnet **Einstellungen → Integrationen**, wo deine Anmeldungen liegen; siehe [Integrationen](/de/integrations/).
Bei GitHub gibst du einen Code auf der Seite von GitHub in deinem Browser ein.
Bei GitLab kannst du dich in deinem Browser anmelden oder einen Schlüssel einfügen, auf gitlab.com oder auf deinem eigenen GitLab-Server.
Bei Bitbucket erstellst du in deinem Atlassian-Konto ein API-Token und fügst es ein, für Projekte auf bitbucket.org.
Das Schlüsselformular nennt die Berechtigungen, die du auf der Seite von Atlassian ankreuzen musst.
Für deinen eigenen Bitbucket-Data-Center-Server ab Version 8.19 gibst du seine Adresse ein und fügst ein HTTP-Zugriffstoken mit den Berechtigungen Project read und Repository write ein.
Die Änderungen eines Data-Center-Projekts werden als Pull Requests angeboten, und zusammengeführt wird nur die Version, die du freigegeben hast: Wenn in der Zwischenzeit jemand pusht, wird nichts zusammengeführt, und die Aufgabe sagt das.
Ein Data-Center-Projekt kann auch gebündelte Pull Requests wählen, und deine Crew kann auf dem Server lesen und schreiben, über deinen Fork beitragen und bei neuen Kommentaren zu ihrem Pull Request und bei einer fehlgeschlagenen Überprüfung auf dem Hauptbranch aufwachen.
Ein Data-Center-Server hat keine eigenen Prüfprotokolle, Läufe oder Release-Dateien: Seine Überprüfungen kommen von einem anderen Dienst, und jede verlinkt, wo ihr Protokoll steht.
Deine Bitbucket-Projekte werden aus den Arbeitsbereichen aufgelistet, zu denen du gehörst; bei vielen sind vielleicht nicht alle geprüft, und die Liste sagt das.
Die Änderungen eines Bitbucket-Projekts werden als Pull Requests angeboten, wie bei GitHub und GitLab; ein Projekt, das du vorher hinzugefügt hast, funktioniert ab seiner nächsten Aufgabe genauso.
Die Beschreibung eines Bitbucket-Pull-Requests enthält die Geschichte als Text, und ihre Bilder bleiben auf der Karte.
Ein Bitbucket-Projekt kann auch gebündelte Pull Requests wählen, und sein Zusammenführen folgt den Strategien und der Merge-Warteschlange, die sein Hauptbranch auf bitbucket.org hat.
Bei einem Bitbucket-Projekt kann deine Crew außerdem die Pipelines des Projekts und das Log eines Schritts lesen, eine Release-Datei in seine Downloads legen und bei neuen Kommentaren zu seinem Pull Request aufwachen, wie bei GitHub und GitLab; Bitbucket bietet keinen Download der Artefakte einer Pipeline.
Deine Anmeldung bleibt auf diesem Computer.

Wenn eine Anmeldung nicht mehr funktioniert, bittet dich eine Karte, dich erneut anzumelden.
Arbeit, die sie braucht, wartet, bis du das getan hast.

Drücke unter **Einstellungen → Integrationen** bei **Commits als**, unter einer Anmeldung in der Gruppe eines Computers, auf **Ändern**, um Namen und E-Mail-Adresse für neue Aufgaben-Commits auf diesem Computer festzulegen.
Mit **Git-Einstellungen verwenden** behältst du die Voreinstellung.
Deine Anmeldung und frühere Commits bleiben unverändert.

## Mehrere Repositorys in einem Projekt {#several-repositories-in-one-project}

Ein Projekt beginnt mit einem Repository und kann weitere aufnehmen.
Seine Seite listet sie unter **Repositorys** auf, mit einem Tab für jedes.

Du kannst ein Repository auf zwei Wegen zu einem Projekt hinzufügen.

- **Bitte deinen ersten Offizier.**
  Sag, zu welchem Projekt das Repository gehören soll.
  Dein erster Offizier bringt dir eine Karte, und es wird nichts hinzugefügt, bis du auf ihr **Repository hinzufügen** drückst.
- **Füg es selbst hinzu.**
  Drück hinter dem letzten Tab auf **Ein Repository hinzufügen** und wähl einen Ordner, ein Projekt zum Klonen oder **Neues Repository**, so wie beim Hinzufügen eines Projekts.

Die Aufgaben des Repositorys tragen das Aufgabenkürzel des Projekts.
Jede Aufgabe arbeitet in einem Repository, und ihr Tab **Info** nennt es neben dem Projekt.
Jedes Repository behält seine eigenen Einstellungen, etwa **Wohin Änderungen gehen**, **Vor dem Zusammenführen fragen** und **Sorgfalt**: Wähl seinen Tab, um sie zu ändern.
Ein Projekt mit mehreren Repositorys hat einen eigenen Namen, den du unter **Name** im Kasten **Projekt** änderst.

## Ein Repository in ein anderes Projekt verschieben {#move-a-repository-to-another-project}

Ein Repository lässt sich in ein anderes Projekt verschieben oder in ein eigenes.

- **Bitte deinen ersten Offizier.**
  Sagst du genau, welches Repository wohin soll, geschieht das sofort.
  Schlägt dein erster Offizier eine Verschiebung vor, zeigt eine Karte, wohin jedes Repository geht und welche Aufgaben folgen, und nichts wird verschoben, bis du **Verschiebung anwenden** drückst.
- **Verschieb es selbst.**
  Wähl auf dem Tab des Repositorys ein Projekt in der Zeile, die anbietet, das Repository in ein anderes Projekt zu verschieben, drück auf **Verschieben** und drück zur Bestätigung noch einmal auf **Verschieben**.

Das Repository behält seinen Namen, seinen Ordner und seine Einstellungen.
Seine Aufgaben gehen mit, und jede Aufgabe behält ihr Kürzel.
Ein Projekt, dem kein Repository bleibt, verlässt die Liste: Seine übrigen Aufgaben, seine Tags und seine Automatisierungen kommen zum anderen Projekt, und sein Kürzel wird nie wieder vergeben.
Um zwei Projekte zusammenzulegen, verschieb die Repositorys des einen in das andere.

## Tags {#tags}

Jedes Projekt führt seine eigene Liste von Tags, etwa Fehler, Funktion oder Idee.
Ein Tag hat einen Namen und eine Beschreibung, die sagt, welche Aufgaben dazugehören.
Tags helfen dir, Aufgaben zu finden und zu gruppieren, und sonst bewirkt ein Tag in Infinitary nichts.

Die Seite eines Projekts listet seine Tags unter **Tags** auf, jedes mit der Zahl der Aufgaben, die es tragen.

- **Tags vorschlagen** erscheint, solange ein Projekt keine Tags hat, und bittet deinen ersten Offizier, die Aufgaben des Projekts zu lesen und mit einer Karte vorgeschlagener Tags zu antworten, die du per Antwort ändern kannst.
- **Tag hinzufügen** fragt nach dem Namen des Tags und danach, welche Aufgaben dazugehören.
- **Bearbeiten** ändert den Namen oder die Beschreibung eines Tags.
  Ein umbenanntes Tag bleibt an den Aufgaben, die es tragen.
- **Entfernen** nimmt das Tag von jeder Aufgabe, die es trägt, nach einer Rückfrage, die sagt, wie viele das sind.

Du kannst auch deinen ersten Offizier bitten, einem Projekt Tags hinzuzufügen, sie zu ändern oder zu entfernen.
Eine Aufgabe, die in ein anderes Projekt wechselt, verliert ihre Tags, es sei denn, ihr ganzes Projekt ist in dem anderen aufgegangen.
Wie du eine Aufgabe taggst und Aufgaben nach Tag findest, steht unter [Aufgaben und Crewmitglieder](/de/tasks-and-crewmates/#tags).

## Arbeitskopien {#working-copies}

Deine Crew arbeitet nie direkt im Ordner deines Projekts.
Jedes Crewmitglied arbeitet in seiner eigenen Arbeitskopie deines Projekts, auf seinem eigenen Branch.
Deine Dateien bleiben unverändert, bis du eine Änderung zusammenführst.

## Auf ein Projekt konzentrieren {#focus-on-one-project}

Bei zwei oder mehr Projekten zeigt die obere Leiste eine Projektauswahl.
Drück darauf oder drück ⇧⌘P (Ctrl+Shift+P unter Linux und Windows), um eine Reihe deiner Projekte zu öffnen.
Jede Auswahl zählt die Aufgaben, die auf dich warten, die Crew, die gerade arbeitet, und die Aufgaben, die unter „In Arbeit“ im Leerlauf sind, etwa eine, die auf ihre Prüfungen wartet.
Wähl ein Projekt, um das Fenster darauf zu konzentrieren.

Solange ein Projekt im Fokus ist:

- Das Panel „Aufgaben“ und die Aufgabenboard zeigen nur die Aufgaben dieses Projekts.
- Aktivität zeigt nur die Zeilen zu diesem Projekt und die Zeilen, die zu keiner Aufgabe gehören.
- Karten zu anderen Projekten warten, bis der Fokus wechselt.
  Nichts wird geschlossen, und jedes Projekt sendet weiterhin Mitteilungen.
- Die Zeilen über dem Nachrichtenfeld und [die ganze Unterhaltung](/de/the-first-mate/#the-whole-conversation) zeigen nur die Nachrichten und Karten dieses Projekts und die, die zu keinem Projekt gehören.
- Eine kurze Zeile neben der Auswahl sagt, wie viele Aufgaben anderswo auf dich warten, etwa „2 warten woanders“.
- Dein erster Offizier erfährt die Auswahl mit jeder Nachricht, die du sendest.
  Solange du kein anderes Projekt nennst, legt er neue Arbeit in diesem Projekt an, und seine Antworten und Aktionen über viele Aufgaben betreffen nur dieses Projekt und sagen, was sie ausgelassen haben.

Um zu sehen, wo die Arbeit eines Projekts läuft, ohne die Ansicht darauf zu beschränken, zeig auf ein Crewmitglied in der Mitte des Fensters oder tipp es auf deinem Telefon an.
Solange seine Übersicht offen ist, leuchtet jedes Crewmitglied eines anderen Projekts nur noch mit einem Viertel seines Lichts, auf jedem Computer, und niemand bewegt sich.
Schließ die Übersicht, und das Licht kehrt zurück.

Jeder Aufgabenschlüssel im Kopf einer Karte, in ihren Worten, in ihrem Titel und Verlauf, auf der Seite einer Aufgabe, im Bereich Aktivität und in den Einstellungen hat einen Projektteil, etwa `WEB` in `WEB-12`: Zeig darauf, um die Zahlen und Repositorys dieses Projekts zu sehen.

Drück auf das **×** neben der Auswahl (**Alle Projekte anzeigen**) oder wähl **Alle Projekte** in der Reihe, um wieder alles zu sehen.
Infinitary merkt sich deinen Fokus, wenn du es neu startest.

Auf deinem iPhone oder iPad tippst du rechts in der oberen Leiste auf **Filter**, um das Telefon auf ein Projekt zu konzentrieren.
Das Telefon behält für jeden Computer seinen eigenen Fokus, getrennt von dem auf deinem Computer.
Solange er an ist, nennt eine Zeile unter der oberen Leiste das Projekt; tipp auf ihr **×**, um wieder alle Projekte zu sehen.
Wie auf deinem Computer warten Karten zu anderen Projekten außerhalb von **Übersicht**, bis du ihr Projekt oder **Alle Projekte** wählst; tipp auf die Mitteilung einer Karte, um sie trotzdem zu sehen.

## Wie Änderungen in dein Projekt kommen {#how-changes-reach-your-project}

Öffne ein Projekt unter **Einstellungen → Projekte**, um zu wählen, wie seine fertige Arbeit zusammengeführt wird.

**Arbeitsbranch** nennt den Branch, von dem neue Arbeit startet, mit dem sie auf den neuesten Stand gebracht wird und auf den sie angeboten wird.
Der Projektordner wird nach einer Zusammenführung auf diesem Branch auf den neuesten Stand gebracht.
Ein gekoppelter Computer wird gebeten, sich zu aktualisieren, bevor neue Arbeit in diesem Projekt dort startet.
Leer lassen heißt, den Standardbranch des Projekts zu verwenden.
Ein Name, der dort kein Branch ist, wird abgelehnt, und die Arbeit startet nicht von einem anderen Branch.
Ein Pull Request, den du auf einen anderen Branch zielst, bleibt dort gezielt.
Wenn du für ein einzelnes Stück Arbeit einen Branch nennst, startet diese Aufgabe von ihm, und ihre Änderung geht in ihn.
Diese Änderung öffnet ihren eigenen Pull Request und wird allein zusammengeführt, wenn du sie freigibst, auch wenn das Projekt in Stapeln zusammenführt.
Die Details der Aufgabe und ihre Merge-Karte nennen diesen Branch.
**Wohin Änderungen gehen** bietet:

- **Pull Requests**: Jede Änderung wird als Pull Request auf GitHub, GitLab oder Bitbucket angeboten.
- **Gebündelte Pull Requests**: Deine bestätigten Änderungen werden zu einem Bündel-Pull-Request zusammengefasst, mit einem Commit je Änderung, und zusammengeführt, sobald seine Überprüfungen erfolgreich sind.
- **Lokal zusammenführen**: Die Änderung wird auf diesem Computer in das Projekt zusammengeführt, ohne Pull Request.

Ein Projekt, das nur auf diesem Computer liegt, bietet allein **Lokal zusammenführen**.

Wenn eine Änderung bereit ist, bringt dir ihr Crewmitglied eine Karte zum Zusammenführen.
Die Schaltfläche der Karte sagt, was sie tut, etwa **Pull Request zusammenführen**, **Branch zusammenführen** oder **Im nächsten Bündel zusammenführen**.
Laufen die Überprüfungen noch, steht auf der Schaltfläche **Zusammenführen, sobald die Überprüfungen erfolgreich sind**, und Infinitary führt zusammen, sobald sie erfolgreich waren.

Bei einem Projekt mit gebündelten Pull Requests lässt dich das Panel **Bündel** seine Bündel von Hand steuern, und dein erster Offizier tut dasselbe, wenn du ihn darum bittest.
**Jetzt starten** startet das wartende Bündel, bevor die Wartezeit zwischen Bündeln endet.
**Pausieren** hält neue Bündel zurück, auch über diese Wartezeit hinaus und nach einem Neustart, bis du **Fortsetzen** drückst.
Diese Knöpfe funktionieren genauso im Infinitary-Fenster auf einem anderen Computer, der deinen ersten Offizier steuert.
**Stoppen** schließt nach einer Rückfrage das Bündel, das gerade überprüft wird: Seine Änderungen kommen zurück an den Anfang der Reihe, behalten ihre Genehmigung und warten pausiert, bis du sie startest.
Seine noch laufenden Überprüfungen werden dort, wo das Projekt liegt, abgebrochen, außer bei Bitbucket Data Center, dessen Überprüfungen ein anderer Dienst ausführt.
**Erneut versuchen** steht bei einem angehaltenen Bündel an erster Stelle, wenn eine Einstellung das Zusammenführen blockiert, keine Reparatur daran arbeitet oder nichts es voranbringt (seine Reparatur hat angehalten, keine Überprüfung läuft und keine Korrektur ist unterwegs); es setzt das Bündel neu zusammen und führt alle Überprüfungen noch einmal aus.
Wenn nichts ein angehaltenes Bündel voranbringt, erfährt dein erster Offizier es einmal und bringt es wieder in Gang: Er stößt die Reparatur an, versucht das Bündel erneut oder sagt dir, was es aufhält.
Ein Bündel wartet auf die Überprüfungen, die sein eigener Pull Request ausführt, auch wenn der Branch keiner seiner Änderungen welche ausgeführt hat.
Wartet ein Bündel zwei Stunden, ohne dass eine Überprüfung beginnt, erfährt dein erster Offizier es einmal und bietet einen Ausweg an, etwa **Überprüfungen für Pull Requests verlangen** auszuschalten, wenn die Pull Requests des Projekts keine Überprüfungen ausführen.
Während eine Reparatur läuft oder eine Korrektur auf deine Bestätigung wartet, zeigt das Panel **Bündel** nur den Status (mit **Korrektur prüfen** oder **Karte öffnen**, wenn eine Karte auf dich wartet), und manuelle Eingriffe bleiben in **Einstellungen → Projekte** unter **Selbst eingreifen**.
Das Panel sagt, was gerade geschieht, etwa **wird seit 14 Min. repariert** oder **braucht dich seit 14 Min.**, wer den nächsten Schritt hat und die letzte Berichtszeile der Reparatur, und zeigt seinen Überprüfungsbalken nur, während Überprüfungen laufen.
Unter den wartenden Änderungen zählt eine Zeile, wie viele ins nächste Bündel passen, neu bauen, auf eine Reparatur warten, auf eine andere Änderung warten, auf der sie aufbauen (mit deren Schlüssel genannt), oder noch nicht geprüft sind, und nennt die dort wartende Korrektur eines angehaltenen Bündels, sodass die Zahlen zusammen die wartenden Änderungen ergeben.
Während die Überprüfungen eines angehaltenen Bündels erneut mit seiner Korrektur laufen, zählt diese Zeile die wartenden Änderungen gegen die Version dieses Laufs, markiert mit **auf frühem Lauf**, und bittet keine Änderung um einen Neubau, bis dieser Lauf die Version des Bündels wird; ohne einen solchen Lauf sagt sie, wie viele auf die Reparatur des Bündels warten.
Seine Detailkarte, über die Schaltfläche im Kopf des Panels oder die Zeile eines Bündels, die sie bei diesem Bündel öffnet, listet jede fehlgeschlagene Überprüfung, die Korrektur und die Änderungen im Bündel auf und wie jede wartende Änderung ins nächste Bündel passt, auch wenn gegen den Stand eines angehaltenen Bündels geprüft wird, ohne wartende Arbeit in dessen Reparatur zu mischen.

Wenn die Überprüfungen deines Projekts seine generierten Dateien in einem Bündel neu schreiben (die Dateien, die seine `.gitattributes` als `linguist-generated` markiert), kommt eine Änderung, die nur in solchen Dateien mit dem Bündel kollidiert, trotzdem hinein.
Diese Dateien behalten die Fassung des Bündels, das Bündel schreibt sie neu, und die Beschreibung des Pull Requests des Bündels nennt sie.

**Vor dem Zusammenführen fragen** entscheidet, wer zusammenführt.
Bei einem neuen Projekt ist es an, damit fertige Arbeit auf dein Wort wartet.
Schalte es aus, und Arbeit, die die Überprüfungen besteht, darf ohne Rückfrage zusammengeführt werden.

**Zusammenführen braucht ein Review** schaltet sich von selbst ein, wenn die Regeln des Projekts oder sein erster Pull Request zeigen, dass ein Zusammenführen auf das Review einer Person wartet, und du kannst es auch selbst ein- oder ausschalten.
Solange es an ist, öffnet sich jeder Pull Request als Entwurf, und **Zum Review senden** auf seiner Karte markiert ihn als bereit zum Review.
Wo der Host des Projekts Entwürfe ablehnt, öffnet sich der Pull Request erst, wenn du dies ausschaltest.

**Entscheidungskarten** legt fest, wer in diesem Repository die Entscheidungskarten eines Crewmitglieds beantwortet.
**Mich fragen**, die Voreinstellung, wartet bei jeder Karte auf dich.
**Standards vorschlagen** wartet weiter auf dich, mit den empfohlenen Antworten jeder Karte schon ausgewählt, sodass ein Klick auf ihre vorgeschlagene Wahl sie übernimmt.
**Automatisch entscheiden** übernimmt sofort die vorgeschlagene Wahl und die empfohlenen Antworten jeder Karte, und ein Hinweis zeigt, was entschieden wurde; antworte darunter, um umzusteuern.
Zusammenführen, Geheimnisse, Ausgaben, Anmeldungen und andere Zustimmungen fragen immer dich.
Um es nur für eine Aufgabe festzulegen, bitte deinen ersten Offizier.

**Sorgfalt** legt fest, wie gründlich Arbeit geprüft wird: **Schnell**, **Standard** oder **Sorgfältig**.
Die Beschreibung eines Pull Requests enthält die Geschichte der Änderung ohne versteckte Zeilen.
Auf GitHub endet sie bei einer **Sorgfältig** geprüften Änderung nur dann mit einem Prüfnachweis, der auf der Seite nicht zu sehen ist, wenn die Überprüfungen des Projekts einen lesen.

**KI-Unterstützung offenlegen** ist bei einem Projekt an, dessen Änderungen über Pull Requests laufen.
Wenn ein Crewmitglied den Pull Request einer anderen Person prüft, beginnt sein Kommentar mit einer Zeile, die sagt, dass ein Infinitary-Crewmitglied ihn geschrieben hat.
Ändere die Zeile und drücke **Speichern**, oder schalte den Schalter aus, um sie wegzulassen.

## Einstellungen aus den Dateien eines Projekts {#settings-from-a-projects-files}

Ein Repository kann seinen eigenen **Umfang**, seine **Sorgfalt**, **Überprüfungen für Pull Requests verlangen** und seinen **Arbeitsbranch** in `.infinitary/settings.json` auf seinem Standard-Branch festlegen.

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

`rigor` ist `quick`, `standard` oder `reviewed`, für **Schnell**, **Standard** oder **Sorgfältig**.
`workingBranch` nennt den Branch, in den neue Arbeit geht, wie **Arbeitsbranch** es tut; die Datei selbst wird weiterhin vom Standard-Branch gelesen.

- Eine Einstellung, die die Datei nennt, steht auf der Seite des Projekts unter **Einstellungen → Projekte** mit der Datei und der Version, aus der sie stammt, und ändert sich nur in der Datei.
- Eine Einstellung, die die Datei weglässt, änderst du weiter in den Einstellungen, und wenn du eine Einstellung aus der Datei entfernst, gilt wieder der Wert, den die Einstellungen behalten haben.
- In einem Projekt mit mehreren Repositorys legt jede Datei nur ihr eigenes Repository fest.
- Eine Änderung, die du selbst zusammengeführt hast, gilt, sobald sie auf dem Standard-Branch ist.
  Kommt sie vom Arbeitsbranch in einem einzigen zusammengefassten Commit dorthin, wartet sie stattdessen auf **Übernehmen**.
  Jede andere Änderung wartet auf der Seite des Repositorys mit **Vorher**, **Nachher** und **Übernehmen**.
- Tags, **Wohin Änderungen gehen**, **Vor dem Zusammenführen fragen**, **Entscheidungskarten** und das Kostenlimit bleiben in den Einstellungen.

## Die Konten eines Projekts {#the-accounts-a-project-uses}

Sobald ein Konto mit **Verwenden für** eingeschränkt ist, zeigt die Seite eines Projekts in **Einstellungen → Projekte** eine Zeile **Konten**: die Konten, auf denen seine Arbeit laufen darf, auf diesem Computer und auf deinen anderen Computern.
Um das zu ändern, öffne das Menü des Kontos in **Einstellungen → Intelligenz** und wähle **Verwenden für**; siehe [Wählen, welches Konto was tut](/de/subscriptions-and-quota/#choose-which-account-does-what).
Darf kein Konto das Projekt ausführen, wartet seine Arbeit, bis eines es darf.

## Ein Projekt entfernen {#remove-a-project}

1. Öffne das Projekt unter **Einstellungen → Projekte**.
2. Drück in seiner letzten Zeile auf **Entfernen**.
3. Drück zur Bestätigung noch einmal auf **Entfernen**.

Beim Entfernen verschwindet das Projekt aus der Liste.
Sein Ordner und seine fertigen Aufgaben bleiben.
Fügst du es wieder hinzu, nutzt Infinitary den Ordner, den es in deinem Projektordner gelassen hat, statt eine zweite Kopie zu klonen, und das Projekt beginnt neu mit den Standardeinstellungen.
Hat das Projekt noch Aufgaben, nennt Infinitary sie, und du schließt sie zuerst ab oder gibst sie auf.

Bei einem Projekt mit mehreren Repositorys nimmt **Entfernen** das Repository weg, dessen Tab gewählt ist, und das Projekt behält die anderen.

## Weiter {#next}

- [Aufgaben und Crewmitglieder](/de/tasks-and-crewmates/)
- [Karten und Entscheidungen](/de/cards-and-decisions/)
