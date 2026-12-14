---
source:
  start:
    "806201a37b5f0720"
  "#where-a-task-stands":
    "efaed21c967abc09"
  "#the-mark-beside-each-task":
    "031faab8fbe2762e"
  "#the-task-board":
    "dcf26d19e2edd05a"
  "#a-tasks-card":
    "997a51cc0eb237c2"
  "#a-task-split-into-parts":
    "426aecd18febc4fa"
  "#tags":
    "98285e6f6a3a52b1"
  "#steering-a-crewmate":
    "1d3f51a22bed8474"
  "#rigor":
    "ef3bd6c097ab587b"
  "#when-a-new-review-runs":
    "ec0584cf67df91ec"
  "#which-model-reviews":
    "aafa49e9940f1417"
  "#asking-before-merging":
    "253f96cb080d6559"
  "#a-step-that-waits-on-work":
    "0b054ac81962355a"
  "#closing-a-task":
    "7c8ffc068dacebfc"
title: Aufgaben und Crewmitglieder
description: Was eine Aufgabe ist, wie sie vom Backlog bis zu „Fertig“ wandert, wo du sie verfolgst und wie du das Crewmitglied lenkst, das sie bearbeitet.
---

Eine Aufgabe ist ein Stück Arbeit, das dein erster Offizier im Blick behält, mit einem Kürzel wie `WEB-12`.
Ein Crewmitglied ist der KI-Helfer, der die Arbeit einer Aufgabe erledigt, in seiner eigenen Arbeitskopie deines Projekts.
Jede Aufgabe führt ein Protokoll darüber, worum du gebeten hast, was sich geändert hat und was du entschieden hast.
Die Belege und anderen Arbeitsdateien eines Crewmitglieds bleiben eine Woche nach dem Abschluss der Aufgabe, oder länger, wenn du es in den [Einstellungen](/de/settings/#general) so wählst.

## Wo eine Aufgabe steht {#where-a-task-stands}

Aufgaben, rechts im Fenster, listet deine Aufgaben danach auf, wo sie stehen:

- **Wartet auf dich**: Eine Karte der Aufgabe braucht deine Entscheidung.
- **Arbeitet**: Ein Crewmitglied arbeitet gerade daran.
  Eine Aufgabe, die nur jemand anderes weiterbringen kann, etwa die Maintainer eines anderen Projekts, steht zuletzt unter **wartet auf andere**, und eine, die du bis zu deinem Wort verschoben hast, unter **von dir verschoben**; keine von beiden zählt bei „Arbeitet“ mit.
  Eine Aufgabe, die du verschoben hast, verlässt **von dir verschoben**, sobald sie von selbst wieder an die Arbeit geht.
- **Eingereiht**: Sie startet von selbst, sobald erledigt ist, worauf sie wartet, zum Beispiel eine andere Aufgabe.
- **Backlog**: Sie wartet darauf, dass du sie startest.
  Drück in ihrer Zeile auf **Starten**, wenn sie beginnen soll.
  Eine Aufgabe, die deinem ersten Offizier zugewiesen ist, etwa ein Schritt, den er nach dem Zusammenführen selbst erledigt, wartet ebenfalls hier: Ihr **Starten** übergibt sie deinem ersten Offizier statt einem Crewmitglied. Sobald er sie hat, wandert sie nach **Arbeitet**, zeigt *Bei deinem ersten Offizier* und hat kein **Starten** mehr, und sie bleibt, bis dein erster Offizier sie schließt.
- **Fertig · 7 T.**: in dieser Woche abgeschlossen.

Eine Zeile kann nach ihrem Titel ein Wort ergänzen, etwa „blockiert“, „zurückgehalten“, „Überprüfungen“ oder „nicht gestartet“.
Bei einer Aufgabe, die nicht starten konnte, steht **Erneut versuchen** zur Wahl.

Klick auf eine Zeile, um die Aufgabe zu öffnen.
Wenn eine Karte der Aufgabe auf dich wartet, kommt diese Karte zuerst nach vorn.

### Das Zeichen neben jeder Aufgabe {#the-mark-beside-each-task}

Jede Zeile in Aufgaben beginnt mit einem kleinen Zeichen.
Seine Form sagt, wo die Aufgabe steht, und seine Farbe unterstreicht es.

- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg> **Backlog**: Sie wartet darauf, dass du **Starten** drückst.
  Eine Aufgabe, die ein Crewmitglied bei der Arbeit an einer anderen Aufgabe angelegt hat, zeigt dir, wenn du auf ihr oder ihrer Kachel im Aufgabenboard verweilst, ob dein erster Offizier sie sich schon angesehen hat, und danach, warum sie auf dich wartet.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg> **Eingereiht**: Sie startet von selbst, sobald es geht.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-track" cx="8" cy="8" r="5" fill="none" stroke-width="1.5"/><path class="task-mark-ring" d="M8 3a5 5 0 1 1-5 5" fill="none" stroke-width="1.5"/></svg> **Startet**: Infinitary macht ihr Crewmitglied bereit.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Arbeitet**: Ein Crewmitglied arbeitet gerade daran.
- <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Arbeitet, mit Hintergrundarbeit**: Etwas, das ihr Crewmitglied gestartet hat, etwa ein langer Build oder Testlauf, läuft noch.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle class="task-mark-ring" cx="8" cy="8" r="6" fill="none" stroke-width="1.2" stroke-dasharray="2.6 2.1"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Arbeitet, wartet auf die Überprüfungen**: Ihr Crewmitglied wartet, bis die Überprüfungen ihrer Änderung durch sind.
  Die Zeile ergänzt „Überprüfungen“.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.441 3.085 A6 6 0 0 1 11.441 12.915 M4.559 12.915 A6 6 0 0 1 4.559 3.085" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Arbeitet, wartet auf das Bündel**: Ihre genehmigte Änderung wartet auf die Überprüfungen des Bündels, dem sie beigetreten ist.
  Die Zeile ergänzt „Sammelprüfung“.
- <svg class="task-mark task-mark-ok" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Frei**: Sie wurde gestartet, aber ihr Crewmitglied arbeitet gerade nicht, und ihre Arbeit bleibt erhalten.
  Wenn sie auf eine andere Aufgabe wartet, ergänzt die Zeile „wartet“.
- <svg class="task-mark task-mark-lava" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="currentColor" stroke="currentColor" stroke-width="1.2"/></svg> **Unterbrochen**: Der Durchgang ihres Crewmitglieds wurde gestoppt, bevor es fertig war.
  Sag ihm, was es als Nächstes tun soll.
- <svg class="task-mark task-mark-calm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="8" r="3" fill="currentColor"/></svg> **Wartet auf dich**: Eine Karte der Aufgabe braucht deine Entscheidung.
- <svg class="task-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8 6 12 14 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg> **Fertig**: Sie ist abgeschlossen.
- <svg class="task-mark task-mark-dim" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 13 13 M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg> **Aufgegeben**: Sie wurde aufgegeben.
  Aufgegebene Arbeit erscheint auf dem Aufgabenboard, nicht in Aufgaben.

Wenn der Computer, auf dem eine Aufgabe läuft, außer Reichweite ist, behält ihr Zeichen seine Form und wird orange, und die Zeile endet mit „außer Reichweite“ ([Deine anderen Computer](/de/your-other-computers/#a-computer-that-runs-work)).
Zum Beispiel zeigt eine Backlog-Aufgabe auf diesem Computer <svg class="task-mark task-mark-hot" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>.

Eine in Teile aufgeteilte Aufgabe listet ihre Teile unter sich auf.
Sobald einer ihrer Teile startet, steht die Aufgabe unter Arbeitet, mit ihren offenen Teilen darunter.
Eine eingereihte Aufgabe behält dort das Zeichen für Eingereiht, eine Backlog-Aufgabe, deren Teile die Arbeit erledigen, zeigt dagegen das Zeichen ihres dringendsten offenen Teils, etwa Wartet auf dich, während die Karte eines Teils wartet.

Um den Status einer Aufgabe und seinen Grund in Worten zu lesen, halte den Zeiger über ihre Zeile oder geh mit der Tastatur zur Zeile.

## Das Aufgabenboard {#the-task-board}

Für eine ausführlichere Ansicht drück in der Kopfzeile von Aufgaben auf **Aufgabenboard öffnen**.
Das Board zeigt oben „Wartet auf dich“, darunter drei Spalten: Backlog, Eingereiht und Arbeitet.

<img class="picture-dark" src="/pictures/task-board-dark.webp" alt="Das Aufgabenboard: eine Reihe mit den Tags des Projekts, oben eine Aufgabe, die auf dich wartet, darunter die Spalten Backlog, Eingereiht und Arbeitet." width="876" height="493" />
<img class="picture-light" src="/pictures/task-board-light.webp" alt="Das Aufgabenboard: eine Reihe mit den Tags des Projekts, oben eine Aufgabe, die auf dich wartet, darunter die Spalten Backlog, Eingereiht und Arbeitet." width="876" height="493" />

Seine Ansichten listen auch das ganze Backlog, Fertig · 7 T. und die in dieser Woche aufgegebene Arbeit auf.
Gib in **Aufgabe suchen** ein Kürzel oder einen Titel ein, um jede Spalte einzugrenzen, auch ältere fertige Arbeit.
Hat dein Projekt Tags, zeigt das Board sie in einer Reihe, und wenn du auf eines drückst, zeigt das Board nur noch dessen Aufgaben; siehe [Tags](#tags).

Um eine Aufgabe zu verschieben, zieh ihre Kachel in eine andere Spalte oder nutz ihr Menü ⋯:

- Nach **Eingereiht**: Sie startet von selbst, sobald es geht.
- Nach **Arbeitet**: Sie startet sofort.
- Zurück nach **Backlog**: Sie wartet wieder auf dein Wort.
  Eine Aufgabe, die schon gestartet wurde, behält ihre Arbeit.
- In die Ablage **Aufgabe aufgeben**: Sie wird aufgegeben.

Bei einem Verschieben, das Arbeit starten oder aufgeben würde, wird vorher einmal nachgefragt.
Das Board führt nie etwas zusammen: Ein Zusammenführen geschieht nur auf der Karte zum Zusammenführen der Aufgabe.

## Die Karte einer Aufgabe {#a-tasks-card}

Öffne eine Aufgabe, um ihre Karte zu sehen.
Unter ihrem Titel steht eine Reihe von Tabs:

- **Info**: worum du gebeten hast, wo sie steht, ihre Tags und wie sie geliefert wird.
- **Karten**: die Karten, die dir die Aufgabe gezeigt hat, mit ihrer Anzahl.
- **Dateien**: jede Datei, jedes Bild, jede Aufnahme und jeder Soundclip auf den Karten der Aufgabe, jedes einmal, mit ihrer Anzahl. Speichere oder öffne die Dateien, speichere alle auf einmal und öffne Bilder und Aufnahmen im Bildbetrachter. Eine Datei, die ein PDF, eine Aufnahme, ein Bild oder ein Ton ist, hat **Ansehen**, das sie im eigenen Betrachter der App öffnet.
- **Aktivität**: jede Zeile, die die Aufgabe geschrieben hat, der Reihe nach.
- **Crewmitglied**: die eigene Unterhaltung des Crewmitglieds, Zeile für Zeile, während es arbeitet.
- **Browser**: eine Seite, die das Crewmitglied in seinem eigenen Browser geöffnet hat, wenn es einen hat.
  Siehe [Der Browser der Crew](/de/the-crews-browser/).

Ein Tab erscheint erst, wenn die Aufgabe dort etwas zu zeigen hat.

## Eine Aufgabe in Teilen {#a-task-split-into-parts}

Auf dem Tab **Info** einer Aufgabe in Teilen zählt die Zeile **Teile** die geschlossenen Teile und listet jeden Teil mit seinem Status auf, in der Reihenfolge, in der sie angelegt wurden.
Drücke auf die Anzahl, um die Liste einzuklappen, und noch einmal, um sie zu öffnen.
Ab neun Teilen klappen die geschlossenen hinter eine Zeile, die du öffnen kannst.
Um die Karte eines Teils zu öffnen, klicke auf den Teil oder gehe mit der Tastatur zu ihm und drücke Enter; dort startest oder beantwortest du ihn.

Eine Aufgabe in deinem Backlog, deren Teile die Arbeit erledigen, wartet nie auf ihr eigenes **Starten**.
Oben auf ihrem Tab **Info** steht stattdessen, worauf ihre Teile warten, etwa „Ihr letzter Teil wartet auf dein Starten“, und die Aufgabe schließt sich von selbst, sobald ihre Teile geschlossen sind.

## Tags {#tags}

Eine Aufgabe kann beliebige Tags ihres Projekts tragen, etwa Fehler oder Funktion.
Die Tags eines Projekts legst du in Einstellungen → Projekte an; siehe [Projekte](/de/projects/#tags).

Um eine Aufgabe zu taggen, öffne ihren Tab **Info** und drück in der Zeile **Tags** auf **Tags bearbeiten**.
Ein Menü listet die Tags des Projekts auf, und jedes Häkchen wird sofort gespeichert.
Die Zeile **Tags** erscheint, sobald das Projekt Tags hat.
Du kannst auch deinen ersten Offizier bitten, eine Aufgabe zu taggen.

An drei Stellen kannst du Aufgaben nach Tag finden:

- **Aufgaben durchsuchen**, in der Kopfzeile von Aufgaben, zeigt eine Reihe mit den Tags des Projekts.
  Drück auf ein Tag, um nur die Aufgaben aufzulisten, die es tragen, auf **Ohne Tag** für die Aufgaben, die keines tragen, oder auf **Alle Tags**, um wieder jede Aufgabe zu sehen.
- **Aufgaben gruppieren**, gleich daneben, listet deine Aufgaben **Nach Tag** statt **Nach Status** auf.
  Jedes Tag ist eine Gruppe, eingeklappt, bis du sie öffnest.
  Eine Aufgabe, die **Wartet auf dich**, steht in der Gruppe jedes ihrer Tags ganz oben und bleibt sichtbar, auch wenn die Gruppe eingeklappt ist.
- Das Aufgabenboard hat eine eigene Reihe von Tags, und seine Ansicht **Nach Tag** zählt die Aufgaben jedes Tags danach, wo sie stehen.

Tags werden immer nur für ein Projekt gezeigt: das Projekt im Fokus oder dein einziges Projekt mit Tags.
Wie du dich auf ein Projekt konzentrierst, steht unter [Projekte](/de/projects/#focus-on-one-project).

## Ein Crewmitglied lenken {#steering-a-crewmate}

Du kannst einem Crewmitglied auf drei Wegen etwas sagen:

1. Schreib unter eine seiner Karten und drück auf **Chat**.
2. Schreib in das Feld am Fuß seines Tabs **Crewmitglied**.
   Du kannst dort auch Bilder und Dateien einfügen, ablegen oder hinzufügen und sie ohne Text senden.
   Ein arbeitendes Crewmitglied nimmt deine Worte während der Arbeit auf; ein freies beginnt von ihnen aus neu.
   Ein Crewmitglied, das ein unabhängiges Review macht, nimmt sie erst auf, wenn sein aktueller Durchgang endet; bis dahin zeigt sein Tab **Aktivität** sie als noch nicht zugestellt.
3. Sag es deinem ersten Offizier, im Nachrichtenfeld.

Um den Durchgang eines Crewmitglieds zu stoppen, drück auf seinem Tab Crewmitglied auf **Stoppen**.
Die Aufgabe bleibt offen, und du kannst ihm sagen, was es als Nächstes tun soll.

## Sorgfalt {#rigor}

Sorgfalt bestimmt, wie gründlich Arbeit überprüft wird, bevor sie dich erreicht.
Es gibt drei Stufen:

- **Schnell**: Die Überprüfungen sind erfolgreich, und wenig mehr.
- **Standard**: Das Crewmitglied zeigt die Änderung in Aktion, mit Bildern, und führt die Tests aus, auf die es ankommt.
- **Sorgfältig**: Standard, dann ein unabhängiges Review und ein Nachweis, dass die Änderung funktioniert, vor der Karte zum Zusammenführen.

Jedes Projekt hat seine eigene Sorgfalt, in Einstellungen → Projekte.
Für eine einzelne Aufgabe sag bei deiner Bitte, wie sorgfältig es sein soll, etwa „sei bei dieser besonders sorgfältig“.
Auf einer Karte zum Zusammenführen hebt **Sorgfältig prüfen** diese Aufgabe auf „Sorgfältig“.

### Wann ein neues Review läuft {#when-a-new-review-runs}

Bei „Sorgfältig“ gelten das unabhängige Review und der Nachweis für die Version, die sie gelesen haben.
Ein späterer Push behält beides, wenn seine Dateien gleich sind, etwa ein Push, der Commits nur umformuliert, umsortiert oder zusammenfasst.
Die Angabe **Review** der Aufgabe lautet dann „gleiche Dateien wie diese Version“.
Ein Push, der die Aufgabe auf den Stand ihres Hauptzweigs bringt, behält das Code-Review, wenn sich die Änderung selbst gleich liest, und der Prüfer beurteilt, ob der Nachweis noch gilt.
Ein Push, der die Änderung auf anderen freigegebenen Änderungen neu aufbaut, die mit ihr zusammengeführt werden, behält das Code-Review genauso: Es zählen nur die eigenen Zeilen der Änderung, und Dateien, die das Projekt als generiert markiert, bleiben außen vor.
Ein Push, der Dateien ändert, bekommt ein Review der Änderung, und das Crewmitglied führt die Prüfungen, die diese Änderung berührt, erneut aus.
Jeder Schritt zwischen dem Review und dem Crewmitglied steht in der **Aktivität** der Aufgabe als eine Zeile, etwa „Review-Runde 2 bei 7551832 fand 8 Punkte zum Beheben; die App hat sie an das Crewmitglied geschickt.“, und die Worte, die das Crewmitglied bekam, bleiben im Tab **Crewmitglied**.

### Welches Modell das Review macht {#which-model-reviews}

Ein unabhängiges Review läuft auf einem Modell eines anderen Anbieters als dem, der die Änderung erstellt hat, auf derselben Stufe, damit eine zweite Modellfamilie sie liest.
Hat kein anderer Anbieter, bei dem du angemeldet bist, ein Modell auf dieser Stufe, läuft das Review beim Anbieter des Erstellers.

Dein Kontingent ist die einzige Ausnahme.
Wenn jedes Modell der anderen Anbieter auf dieser Stufe noch 10 % oder weniger hat oder Guthaben verbraucht, und der Anbieter des Erstellers dort ein Modell mit mehr als 10 % hat, bleibt das Review beim Anbieter des Erstellers.
Ein Modell eines anderen Anbieters, dessen Kontingent noch nicht gelesen wurde, übernimmt das Review weiterhin.

**Why this model** in der Aufgabe sagt, welches Modell das Review macht, und nennt das übergangene.

Um das Modell selbst zu wählen, sag es deinem ersten Offizier:

- „Mach das Review meiner Änderungen mit“ und den Namen des Modells: Dein erster Offizier behält das als dauerhafte Anweisung für spätere Reviews und nutzt sie, solange das Modell das Review übernehmen kann.
- „Verschiebe“ den Schlüssel eines Reviews „auf“ ein Modell: Dein erster Offizier verschiebt dieses eine laufende Review.

## Vor dem Zusammenführen fragen {#asking-before-merging}

Jedes Projekt fragt entweder vor dem Zusammenführen oder führt selbst zusammen.
Der Schalter **Vor dem Zusammenführen fragen** in Einstellungen → Projekte legt das fest.
Wenn er an ist, wartet fertige Arbeit auf deine Karte zum Zusammenführen.
Wenn er aus ist, darf Arbeit, die die Überprüfungen besteht, ohne Rückfrage zusammengeführt werden, und du bekommst danach eine Karte mit ihrer Geschichte.
Um das für eine einzelne Aufgabe zu ändern, sag es deinem ersten Offizier.

## Ein Schritt, der auf Arbeit wartet {#a-step-that-waits-on-work}

Wenn du etwas außerhalb deines Projekts verlangst, sobald Arbeit fertig ist, etwa ein Issue zu schließen oder ein Update zu posten, legt dein erster Offizier diesen Schritt als eigene Aufgabe an.
Sie wartet auf jede Aufgabe, die die Arbeit macht, auch auf Teile, die später dazukommen.

- Sie startet erst, wenn jede dieser Aufgaben ihre Änderung zusammengeführt hat oder ohne etwas zum Zusammenführen fertig ist.
- Wird eine davon aufgegeben, tut der Schritt nichts, und dein erster Offizier sagt es dir.
- Hast du den Schritt erst verlangt, wenn die Arbeit in einem Release ist, wartet er, bis eines der Tags deines Projekts die Arbeit enthält; siehe [Automatisierung](/de/automation/#when-it-runs).
  Infinitary liest die Tags deines Projekts alle 5 Minuten selbst, also startet der Schritt bald, nachdem ein Tag die Arbeit enthält; in einem Projekt, das seine Releases nie mit Tags versieht, gibt es nichts, worauf er warten kann.

Infinitary fügt einer zusammengeführten Änderung keine Worte hinzu, die ein Issue schließen, also schließt sich ein Issue über die eigene Aufgabe dieses Schritts.

## Eine Aufgabe schließen {#closing-a-task}

Die meisten Aufgaben schließen sich von selbst:

- Das Zusammenführen ihrer Änderung schließt die Aufgabe.
- **Verwerfen** auf ihrer Karte zum Zusammenführen gibt die Arbeit auf.
- **Fertig** auf einer Notiz, die deine Frage beantwortet, schließt sie als beantwortet.

Du kannst eine auch von ihrer Karte aus schließen:

- **Aufgabe aufgeben** beendet sie.
  Ein arbeitendes Crewmitglied stoppt, und seine unfertige Arbeit bleibt erhalten.
- **Als fertig schließen** sagt bei einer Aufgabe, die gestartet wurde, dass die Arbeit erledigt ist.

Eine geschlossene Aufgabe behält ihr Protokoll.
Aufgegebene Arbeit bleibt eine Woche lang auf dem Board, nur lesbar.
