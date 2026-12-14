---
source:
  start:
    "d12644a3b9a4eb38"
  "#add-a-subscription":
    "94df10e72b4de4bf"
  "#name-your-accounts":
    "3efac4dd913976b8"
  "#more-than-one-claude-subscription":
    "4d8701f23ec98b6f"
  "#your-google-ai-plan-through-antigravity":
    "477c93a7179ac950"
  "#read-your-plans-allowance":
    "1ec09ec4907e7315"
  "#claude-code-access-through-a-hub":
    "d07234a332419e52"
  "#amazon-bedrock-through-your-organization":
    "7018e53e6dc805ec"
  "#choose-which-account-does-what":
    "6a1e6a723f6a7bfc"
  "#new-models":
    "b1f2cf4c64080fe7"
  "#when-an-allowance-runs-out":
    "16dffff33b0481de"
  "#saved-codex-resets":
    "3df18a1eafaf612a"
  "#sign-in-again":
    "8db1c0aa66b73938"
  "#custom-api":
    "2e1518e1d11daa32"
  "#your-organizations-certificates":
    "59b035e615342af2"
  "#reasoning-on-your-own-server":
    "84555c2cd7666ab4"
  "#a-custom-apis-allowance":
    "cb66cde74bd78cbc"
  "#a-spending-budget":
    "36b179f2be217c30"
  "#connections-from-a-file":
    "db93c0184ee2b71b"
  "#on-your-other-computers":
    "4687a2d45ad0cb59"
  "#usage":
    "b5ee4ecde9b11381"
  "#web-search":
    "10c7499e6c2c21a0"
  "#image-generation":
    "c71828a1d99f3fb1"
  "#long-conversations":
    "f756a03c1df3f4c5"
title: Abos und Kontingent
description: Wie du deine KI-Abos hinzufügst, das Kontingent deines Tarifs ablesen kannst und was deine Crew tut, wenn es aufgebraucht ist.
---

Dein erster Offizier und deine Crew arbeiten über die KI-Abos, die du schon hast.
Du verwaltest sie in den Einstellungen unter **Intelligenz** in der Liste **KI-Abos**.

## Ein Abo hinzufügen {#add-a-subscription}

1. Öffne die Einstellungen und wähl **Intelligenz**.
2. Wähl am Ende von **KI-Abos** unter **Konto hinzufügen** deinen Anbieter: Codex, Grok, Claude, Kimi Code, Copilot, OpenCode Go, OpenRouter oder Amazon Bedrock.
3. Melde dich so an, wie der Anbieter es verlangt.
   Manche öffnen deinen Browser, manche zeigen einen Code, den du auf ihrer Seite eingibst, und manche nehmen einen Schlüssel, den du einfügst.
4. Wenn die Anmeldung abgeschlossen ist, erscheint das neue Konto in der Liste.

Du kannst mehr als ein Konto desselben Anbieters hinzufügen.
Die Schaltfläche heißt dann zum Beispiel **Weiteres Codex-Konto hinzufügen**.

Wenn du hier ein weiteres Konto anmeldest, fragt dessen neue Zeile einmal, wofür es verwendet werden soll. Lass **Alle Projekte** ausgewählt oder wähle **Ausgewählte Projekte** und markiere die gewünschten Projekte.

## Deinen Konten Namen geben {#name-your-accounts}

Jedes Konto hat eine Bezeichnung, damit du ein privates von einem Arbeitskonto unterscheiden kannst.
Nennt die Anmeldung das Konto nicht, öffnet sich ein Namensfeld, in das du einen Namen tippen kannst.
Um ihn später zu ändern, öffne das Menü des Kontos und wähl **Umbenennen**.

Ein Claude-Konto ist anders.
Jedes meldet sich über die eigene Anmeldung von Claude Code in deinem Browser an, in einem eigenen Claude-Code-Ordner in deinem Benutzerordner neben dem von Claude Code, daher kannst du mehrere hinzufügen.
Seine Zeile zeigt, wer angemeldet ist und mit welchem Tarif, und es hat kein **Umbenennen**.
Seine Zeile sagt auch, welche Anmeldung es nutzt: eine nur für Infinitary oder die Claude-Anmeldung deines Terminals.
Die Limits eines Abonnements gehen von normaler Nutzung durch eine Person aus.
Jedes muss dein eigenes Claude-Abo sein, und dasselbe Claude-Konto lässt sich nicht zweimal hinzufügen.
Ein Claude-Konto, das du vorher hinzugefügt hast, nutzt weiter die Claude-Anmeldung deines Terminals, bis es sich noch einmal anmeldet; eine Karte bittet darum, und die Anmeldung deines Terminals bleibt, wie sie ist.
Deine eigene Claude-Code-Einrichtung, etwa deine Anweisungen, Skills und Plugins, kommt weiter aus deinem Claude-Code-Ordner.

Ist das Kontingent eines Claude-Kontos aufgebraucht, wechseln die Aufgaben darauf von selbst zwischen zwei Runden zu dem Claude-Konto mit dem meisten Kontingent, das ihr Projekt nutzen darf, und jede Unterhaltung geht dort weiter.
Dein erster Offizier wechselt genauso, nur zu einem Konto mit **Alle Projekte**, und Aktivität sagt es jedes Mal; nichts wechselt zurück, wenn das erste Konto zurückgesetzt wird.
Wenn du deinen ersten Offizier über eine Pause-Karte zu einem anderen Anbieter verschiebst, bietet eine Karte die Rückkehr an, sobald das ursprüngliche Konto wieder dient; wähle **Bleiben**, um beim aktuellen Anbieter zu bleiben, damit spätere Erholungen nicht erneut fragen.
Hat kein Konto, das das Projekt nutzen darf, noch Kontingent, wartet die Arbeit auf das Zurücksetzen.
Bietet dein erster Offizier auf einer Karte an, wartende Claude-Arbeit auf ein anderes Konto zu verschieben, zählt die Karte die bis zum Zurücksetzen angehaltenen Aufgaben getrennt von ruhenden Aufgaben, die mit demselben Klick umziehen.

## Mehr als ein Claude-Abo {#more-than-one-claude-subscription}

Auf diesem Computer fügst du für jedes Claude-Abo, das du hast, ein Claude-Konto hinzu: Jedes meldet sich wie oben in einem eigenen Ordner an, sodass deine Crew sie nebeneinander nutzen kann.

Ein Computer, der Arbeit für dich ausführt, hält seine Claude-Konten auf dieselbe Weise.
Drück unter diesem Computer in **Einstellungen → Intelligenz** unter **Konto hinzufügen** auf **Claude**, öffne den Link, melde dich in deinem Browser bei Claude an und füge den Code, den Claude zeigt, in das Feld ein: Er geht einmal an diesen Computer.
Jedes Konto bewahrt seine Anmeldung dort in einem eigenen Ordner auf, sodass die Claude-Anmeldung, die ein Terminal dort nutzt, bleibt, wie sie ist.
Um dort ein weiteres Claude-Abo hinzuzufügen, drück **Weiteres Claude-Konto hinzufügen** und melde dich auf dieselbe Weise an.
Arbeit, die auf diesem Computer läuft, nutzt dessen eigene Claude-Konten, zuerst das Konto, das auf **Für Crew-Arbeit bevorzugen** gesetzt ist, dann das mit dem meisten verbleibenden Kontingent.
Die Arbeit dort nutzt nur die Konten dort, deren **Verwenden für** ihr Projekt enthält.
Wenn ein Konto dort mitten in einer Aufgabe sein Kontingent aufbraucht, wechseln die Aufgaben darauf von selbst zwischen zwei Zügen zu einem anderen Claude-Konto dort, das noch Kontingent hat und das ihr Projekt nutzen darf, und die Arbeit bleibt auf diesem Computer.
**Trennen** meldet den Ordner dieses Kontos dort ab.

Ein Claude-Konto, das dort schon vorher verbunden war, behält die Anmeldung des Terminals, mit **Claude-Anmeldung auf** und dem Namen dieses Computers unter seinem Namen.
Dein erster Offizier fragt einmal auf einer Karte, es noch einmal anzumelden: Drück **Anmelden**, öffne den Link und füge den Code ein, und das Konto zieht dort in einen eigenen Ordner um.
Die Karte nennt die Organisation, unter der sich das Konto zuletzt angemeldet hat, und fragt erneut, wenn eine Anmeldung das Konto bei der Anmeldung des Terminals lässt.
Legst du die Karte vorher weg, behält das Konto dort in seiner Zeile sein eigenes **Anmelden**.
Siehe [Ein Computer, der Arbeit ausführt](/de/your-other-computers/#a-computer-that-runs-work).

Jedes Claude-Konto muss dein eigenes Abo sein.
Die Bedingungen von Anthropic erlauben nicht, eine Anmeldung zu teilen, und seine Tariflimits setzen eine gewöhnliche, persönliche Nutzung voraus.

## Dein Google-AI-Tarif über Antigravity {#your-google-ai-plan-through-antigravity}

Antigravity führt nur deine Crewmitglieder aus, nie deinen ersten Offizier.
Infinitary führt Antigravity CLI so aus, wie Google es ausliefert, und gibt jedem Crewmitglied eine ganze Aufgabe – die Nutzung, die Googles Bedingungen und [Googles Antwort im Issue-Tracker von Antigravity CLI](https://github.com/google-antigravity/antigravity-cli/issues/2065) erlauben.
Sein Chip steht bei den Abos mit **nur für die Crew**, und dein erster Offizier läuft auf einem anderen Abo.
Lief dein erster Offizier auf einem Antigravity-Modell, verlegt Infinitary ihn beim nächsten Start auf die automatische Wahl unter deinen anderen Abos, und eine Karte nennt das neue Modell; ist kein anderes Abo verbunden, bittet dich der erste Bildschirm, eines zu verbinden.

Wenn Googles Antigravity CLI (`agy`) auf deinem Computer installiert ist, bietet **Konto hinzufügen** auch **Antigravity** an, damit deine Crewmitglieder mit den Gemini-Modellen deines Google-AI-Tarifs arbeiten können.
Infinitary führt Antigravity CLI aus, das Google getrennt von seiner Antigravity-App und -IDE installiert.
Ohne es ist der Chip **Antigravity** ausgegraut mit **zuerst Antigravity CLI installieren**, und der Link **Antigravity CLI installieren** daneben öffnet [Googles Installationsseite](https://antigravity.google/docs/getting-started/?tab=cli).
Auf einem Mac mit der Antigravity-App oder -IDE, aber ohne Antigravity CLI, sagt der Chip das, wenn du darauf verweilst.

Ein gekoppelter Arbeitscomputer kann auch seine eigene Antigravity-Installation und Google-Anmeldung verwenden.
Aktualisiere beide Computer und wähle dann **Antigravity** unter den Optionen zum Hinzufügen eines Kontos für diesen Computer.
Bevor du dich anmeldest, zeigt Infinitary, was Googles Bedingungen sagen: Sie erlauben einer anderen App, Antigravity unverändert auszuführen, nur deine Crewmitglieder laufen darauf, und wenn Google entscheidet, dass eine Nutzung gegen die Bedingungen verstößt, kann es deinen Zugang zu Antigravity sperren, wogegen du Einspruch einlegen kannst.
Wenn die Arbeit eines Crewmitglieds mit der Ablehnung eines Anbieters zurückkommt, etwa dieser Sperre, verschiebt dein erster Offizier die Aufgabe zu einem anderen Anbieter und hält dieses Konto zurück, sodass dort keine neue Crew-Arbeit startet und Crew-Arbeit, die schon darauf läuft, wartet; eine Karte zitiert die Worte des Anbieters, und **Crew-Arbeit dort fortsetzen** darauf beendet das Zurückhalten. Das Konto, auf dem dein erster Offizier selbst läuft, wird so nie zurückgehalten.
Infinitary nutzt auf jedem Computer das Google-Konto, mit dem Antigravity CLI angemeldet ist, und speichert keine eigene Anmeldung, sodass es dein Passwort oder deine Tokens nie sieht.
Ist Antigravity CLI noch nicht angemeldet, startet **Mit Google anmelden** dessen eigene Anmeldung: Öffne den Google-Link und füge den Code in den Einstellungen ein, für einen Arbeitscomputer auf dem Hauptcomputer.
Jeder Computer verbindet ein Antigravity-Konto, das dein eigener Google-AI-Tarif sein muss, und seine Zeile zeigt die Tarifstufe und den von dir gewählten Namen, niemals deine Google-Adresse.
Um ein anderes Google-Konto zu nutzen, melde Antigravity CLI auf dem Computer mit diesem Konto an; Infinitary folgt ihm.
Beende vorher alle Antigravity-Arbeit auf diesem Computer, denn ein laufendes Antigravity CLI kann das vorherige Konto zurückschreiben.
Hattest du auf einem Computer mehr als ein Antigravity-Konto verbunden, behält Infinitary das aktive, entfernt die anderen, löscht die Antigravity-Anmeldungen, die es gespeichert hatte, und eine Karte sagt das.
Infinitary fragt Antigravity direkt nach deiner Anmeldung, beim Start, alle paar Stunden und wenn du in den Einstellungen **Intelligenz** öffnest, welche Gemini-Modelle dein Tarif anbietet, ohne eine Nachricht zu senden, sodass ein Modell, das Google deinem Tarif hinzufügt, von selbst erscheint.
Die Orchestrator-Modelle von Antigravity werden ausgelassen, weil sie nur in Antigravity funktionieren.
Sein Kontingent wird alle fünf Minuten gelesen, solange deine Crew damit arbeitet, und wenn du **Intelligenz** öffnest oder auf **Aktualisieren** drückst.

## Das Kontingent deines Tarifs ablesen {#read-your-plans-allowance}

<img class="picture-dark" src="/pictures/subscriptions-dark.webp" alt="Einstellungen, Bereich Intelligenz: zwei Konten in KI-Abos, Codex und Claude, jedes mit einer Sitzungsanzeige und einer Wochenanzeige, und ein gespeicherter Reset beim Codex-Konto, darunter die Schaltflächen „Konto hinzufügen“, die Zeile Verbindungsdatei und Modell des ersten Offiziers." width="1048" height="524" />
<img class="picture-light" src="/pictures/subscriptions-light.webp" alt="Einstellungen, Bereich Intelligenz: zwei Konten in KI-Abos, Codex und Claude, jedes mit einer Sitzungsanzeige und einer Wochenanzeige, und ein gespeicherter Reset beim Codex-Konto, darunter die Schaltflächen „Konto hinzufügen“, die Zeile Verbindungsdatei und Modell des ersten Offiziers." width="1048" height="524" />

Jedes Konto zeigt für jedes Kontingent, das sein Anbieter hat, eine kleine Anzeige, etwa für eine Sitzung und eine Woche.
Die Zahl sagt, wie viel übrig ist.
Halt den Zeiger auf eine Anzeige, um zu sehen, wann sie zurückgesetzt wird.

- Der Balken wird gelb, wenn du der Uhr voraus bist: Du verbrauchst schneller, als es bei gleichmäßigem Tempo bis zum Zurücksetzen reichen würde.
- Die Zahl wird unter der Hälfte gelb und unter einem Fünftel rot.
- Neben den Anzeigen fasst ein Wort das Konto zusammen: **im Plan**, **leer in** einer Zeitangabe oder **jetzt leer**.
- **Stand: vor 3 Std.** heißt, dass die letzte Ablesung alt ist, deshalb sind ihre Zahlen abgedunkelt.
  Eine Ablesung von Claude bleibt alt, solange Claude die gespeicherte Anmeldung ablehnt oder Infinitary bittet zu warten, denn Infinitary liest sie dann nicht mehr ab.
  Sie wird wieder abgelesen, sobald sich die Anmeldung ändert oder Arbeit auf diesem Konto läuft, nach Claudes Wartezeit oder wenn du **Aktualisieren** drückst.
  Solange Claude die Anmeldung ablehnt, bittet Infinitary außerdem alle 30 Minuten Claude Code, sie zu erneuern, und liest wieder ab, sobald das gelingt.
- Ein Strich bedeutet, dass dieses Kontingent nicht gelesen wurde.
- Ein Codex-Konto mit [gespeicherten Resets](#saved-codex-resets) sagt unter seinen Anzeigen, wie viele es hat.

**Aktualisieren** oben in der Liste liest jedes Kontingent erneut.
Infinitary liest kein Kontingent für OpenRouter oder eine eigene API ohne Kontingent-Leser, und die Zeile sagt das.
Amazon Bedrock wird nach Nutzung über dein AWS-Konto abgerechnet.
OpenRouter, Amazon Bedrock und jede eigene API ohne Kontingent-Leser zeigen, was sie in diesem Kalendermonat ausgegeben haben, so wie Infinitary es aus der auf deinen Computern erfassten Arbeit schätzt.
Die Zeile zählt Antworten ohne Preis oder ohne gemeldete Tokens und wertet sie nie als kostenlos.
Hat ein Modell einer eigenen API keinen Preis, nennt die Zeile es, und **Preise eintragen** öffnet **Name und Preis** dieses Modells unter **Bearbeiten**.
Die Schätzung ist ein Richtwert, keine Rechnung: Maßgeblich ist die Rechnung deines Anbieters.

### Claude-Code-Zugang über einen Hub {#claude-code-access-through-a-hub}

Wenn die Claude-Code-Einstellungen deiner Firma dir Zugang über deren eigenen Hub geben, kann die Zeile **Claude Code access** dieses Kontingent nicht selbst ablesen.
Wähle **Kontingent-Leser** im Menü der Zeile oder suche nach **Kontingent-Leser festlegen**, und gib einen Befehl ein, der deinen Hub fragt, wie viel noch übrig ist.
**Jetzt prüfen** führt ihn einmal aus und zeigt, was er gelesen hat.
**Sichern** zeigt zuerst den ganzen Befehl, und erst **Ausführen und sichern** legt ihn fest.
Infinitary führt ihn dann alle fünf Minuten und beim Drücken von **Aktualisieren** aus, aus deinem Benutzerordner auf dem Computer, der das Konto hält, und stoppt ihn nach einer Minute.
Die Zeile zeigt, was er gelesen hat, wie alt dieser Stand ist, und eine Marke **Leser**.
Wenn der Hub Arbeit ablehnt, führt Infinitary den Leser sofort aus, und ein Kontingent, das er mit 0 % abliest, pausiert das Konto, bis dieses Kontingent zurückgesetzt wird.

Der Befehl gibt einen Stand als JSON aus:

```json
{"windows":[{"id":"seven_day","left_percent":62,"resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],"plan":"optional"}
```

Jedes Fenster braucht eine `id` und einen `left_percent` von 0 bis 100; `resets_at`, `window_seconds` und `label` sind optional.
Die IDs `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` und `monthly` behalten ihre übliche Bedeutung, und jede andere ID gilt für das ganze Konto.
Wenn der Befehl fehlschlägt oder etwas anderes ausgibt, behält die Zeile ihren letzten Stand mit dessen Alter, nie eine Null.

## Amazon Bedrock über deine Organisation {#amazon-bedrock-through-your-organization}

Wenn du Amazon Bedrock hinzufügst, fragt Infinitary, wohin seine Anfragen gehen sollen: **Direkt an AWS** oder **Die Adresse meiner Organisation**.
Gib die Adresse deiner Organisation ein, und Infinitary zeigt ihren Host und das Netzwerk, in dem sie liegt: dieser Computer, das Netzwerk deiner Organisation oder das öffentliche Internet.
Drück **Anfragen dorthin senden**, um sie freizugeben.
Anfragen gehen dann nur an diese Adresse, nur solange ihr Name noch auf dieses Netzwerk zeigt, und nur, wenn dein Computer ihrem Zertifikat vertraut.
Amazon-Bedrock-Anfragen, auch die direkt an AWS, laufen nicht mehr über einen Proxy, der in der Umgebung deines Computers eingestellt ist.
Wenn die Adresse deiner Organisation Anfragen selbst signiert, wähl **Ohne Schlüssel: Die Adresse meiner Organisation signiert Anfragen** statt eines Profils oder Schlüssels.
Wenn Claude Code auf deinem Computer schon Amazon Bedrock nutzt, beginnt die Anmeldung mit dessen Adresse, Region und Profil und sagt, woher sie stammen.
Die Zeile des Kontos sagt dann, über welche Adresse seine Anfragen **gesendet** werden.

## Wählen, welches Konto was tut {#choose-which-account-does-what}

Öffne das Menü eines Kontos, die drei Punkte in seiner Zeile, für diese Auswahl.
Seine Einstellungen stehen oben, jede mit einem Schalter, der zeigt, ob sie an ist; ein Klick schaltet sie um, und das Menü bleibt offen.

- **Für Crew-Arbeit bevorzugen** lässt deine Crew zuerst dieses Konto nutzen.
  Ein ✱ markiert es.
- **Pausiert** hält alle Arbeit auf diesem Konto an, solange sein Schalter an ist.
- **Verwenden für** legt fest, welche Projekte dieses Konto nutzen dürfen: **Alle Projekte**, die Voreinstellung, oder **Ausgewählte Projekte**, die du in einer Liste unter der Zeile ankreuzt.
  Ein eingeschränktes Konto zeigt, wie viele es sind, etwa **2 Projekte**.
  Suche nach dem Namen oder Schlüssel eines Projekts, oder nimm **Alle angezeigten auswählen**.
- **Trennen** entfernt das Konto aus Infinitary.

Die Arbeit eines Projekts nutzt nur Konten mit **Alle Projekte** oder solche, die das Projekt nennen, auf diesem Computer und auf deinen anderen Computern.
Arbeit, die zu keinem Projekt gehört, etwa die Unterhaltung deines ersten Offiziers, nutzt nur Konten mit **Alle Projekte**, und dein erster Offizier bleibt auf dem Konto, das du für ihn wählst.
Darf kein Konto ein Projekt ausführen, wartet seine Arbeit, und eine Zeile in deinem Feed nennt das Projekt und wo du ein Konto freigibst.

Wenn du zwei oder mehr Konten des Anbieters hast, den dein erster Offizier nutzt, lässt dich Einstellungen wählen, auf welchem dein erster Offizier antwortet.
Ein Etikett **Offizier** markiert dieses Konto.

## Neue Modelle {#new-models}

Wenn ein Anbieter einem deiner Konten ein neues Modell anbietet, erscheint es unter **Nicht in Gebrauch** in **Modelle**, und eine Zeile in deinem Feed sagt es dir.
Infinitary prüft die Modelle jedes Kontos beim Start, etwa alle vier Stunden, kurz nachdem sich dein Tarif ändert, und wenn du **Intelligenz** öffnest.
Eine Prüfung sendet keinen Prompt und verbraucht daher nichts von deinem Kontingent.
Amazon Bedrock und Verbindungen über eine eigene API werden so nicht geprüft.
Um ein Konto sofort zu prüfen, öffne sein Menü **⋯** und wähle **Nach neuen Modellen suchen**.
Das verbraucht kein Kontingent, und die Zeile sagt danach **Gerade geprüft** oder warum die Prüfung nicht laufen konnte.

## Wenn ein Kontingent aufgebraucht ist {#when-an-allowance-runs-out}

Deine Crew weicht von selbst aus.
Neue Arbeit geht an ein Modell mit übrigem Kontingent.
Ist auf dieser Stufe keins mehr übrig, fällt die Crew-Arbeit auf ein schwächeres Modell zurück oder wartet, bis das Kontingent zurückgesetzt wird.

Wenn das eigene Konto deines ersten Offiziers aufgebraucht ist, wechselt er zuerst zu einem anderen Konto desselben Anbieters, das noch etwas hat.
Gibt es keins, sagt eine Karte **Dein erster Offizier hat sein Kontingent aufgebraucht**.
Deine Worte warten, und nichts geht verloren.
Auf der Karte kannst du **Kontingent erneut prüfen** wählen, deinen ersten Offizier zu einem anderen Anbieter wechseln lassen oder **Einstellungen öffnen**.
Findet die erneute Prüfung keine Änderung, bietet die Karte auch an, es bei deinem Anbieter noch einmal zu versuchen, etwa mit **Try Claude again**, für den Fall, dass dein erster Offizier ihn über eine andere Anmeldung erreicht; ist das Kontingent noch aufgebraucht, pausiert er wieder.

Manche Anbieter können weiter antworten, und zwar mit Guthaben, das du bei ihnen eingerichtet hast.
Bei einem Claude- oder Codex-Konto enthält das Menü **Mit Guthaben weitermachen**.
Deine Crew gibt Guthaben dann erst nach jedem enthaltenen Kontingent aus.
Infinitary kauft nie Guthaben und legt auch nie dessen Limit fest; das erledigt die Website des Anbieters.

### Gespeicherte Codex-Resets {#saved-codex-resets}

ChatGPT kann einem Codex-Konto gespeicherte Resets geben.
Jeder füllt ein Kontingent auf, bevor es von selbst zurückgesetzt wird.
Die Zeile des Kontos sagt, wie viele es hat und wo du einen einlösen kannst, zum Beispiel „1 gespeicherter Reset · einlösbar auf chatgpt.com“.

Solange einer jetzt eingelöst werden kann, enthält das Menü des Kontos **Gespeicherten Reset einlösen**.
Auch die Karte, die sagt, dass ein Kontingent aufgebraucht ist, sagt das, mit derselben Schaltfläche und einem Link zur Nutzungsseite auf chatgpt.com.
Infinitary lässt dann Codex auf deinem Computer den Reset einlösen, der zuerst abläuft.
Dafür ist Codex 0.143 oder neuer nötig, und beim ersten Mal bittet dich Codex, dich bei diesem ChatGPT-Konto anzumelden.
Einen eingelösten Reset bekommst du nicht zurück.
Die Aktivität sagt, was passiert ist und wie viele übrig sind.

Infinitary kann sie auch ohne Klick einlösen.
Schalte **Gespeicherte Resets selbst einlösen** im Menü des Kontos oder auf dieser Karte ein; es ist aus, bis du es einschaltest.
Infinitary löst einen dann nur ein, wenn Arbeit wartet und kein Konto Kontingent hat, und nur, wenn das Warten auf das Auffüllen des Kontingents lange dauern würde.
Konten mit übrigem Kontingent kommen immer zuerst.
Die Aktivität sagt es jedes Mal, wenn Infinitary einen einlöst.

## Erneut anmelden {#sign-in-again}

Eine Anmeldung kann ablaufen.
Dann sagt die Zeile des Kontos **erneut anmelden** und zeigt eine Schaltfläche **Anmelden**.
Wähl sie und melde dich so an wie beim ersten Mal.
Das erneuert dasselbe Konto, mit seiner Bezeichnung und seinen Einstellungen.
Dein erster Offizier fragt auch auf einer Karte, die den Computer nennt, wenn das Konto auf einem anderen Computer ist, der Arbeit ausführt.

## Eigene API {#custom-api}

Betreibt deine Organisation einen eigenen KI-Server, wähl unter **Konto hinzufügen** die **Eigene API**.
Gib ihr einen Namen, die Adresse des Servers, einen Schlüssel, falls er einen braucht, und die Modelle, die genutzt werden sollen.
**Vom Server abrufen** listet die Modelle des Servers auf: Tipp in **Modelle filtern**, um die Liste einzugrenzen, drück ein Modell, um es hinzuzufügen, oder drück es noch einmal, um es wieder zu entfernen, oder drück **N angezeigte hinzufügen**, um jedes Chatmodell der Liste hinzuzufügen.
Jedes Modell, das du aus der Liste hinzufügst, übernimmt die Kontext- und Ausgabegrößen, die der Server angibt. Nennt seine Modellliste keine, wie bei einem LiteLLM-Server, liest Infinitary für die Größen zusätzlich einmal die Modellinformationen von LiteLLM; eine Größe, die du eintippst, gilt immer.
Nennt der Server gar keine Größen, bietet ein Modell, dessen Denkaufwand-Profil im Katalog Größen nennt, **Diese Größen verwenden** an: Das füllt beide Felder aus, und du kannst sie ändern; die eigenen Grenzen deines Servers können niedriger sein als die des Katalogs.
**Speichern** prüft jedes Modell, bevor deine Crew es nutzen kann.
Danach wählst du auf der **Modelltafel**, ob deine Crew diese Modelle nutzt.

### Die Zertifikate deiner Organisation {#your-organizations-certificates}

Nutzt der Server deiner Organisation ein Zertifikat ihrer eigenen Zertifizierungsstelle, meldet **Speichern**, dass das Zertifikat des Servers nicht überprüft werden konnte, und zeigt **Zertifikate der Organisation**.
Wähl dort die CA-Zertifikatsdatei deiner Organisation: eine `.pem`-, `.crt`- oder `.cer`-Datei, auch in der binären Form, die Windows exportiert.
Infinitary listet jedes CA-Zertifikat der Datei auf und nennt jedes Zertifikat, das es auslässt: das eigene Zertifikat eines Servers, ein abgelaufenes oder eine zweite Kopie.
Setz das Häkchen bei **Ich gebe diese Zertifikate nur für diese private Verbindung frei** und drück **Speichern**: Nur die aufgelisteten CA-Zertifikate werden gespeichert, und nur diese Verbindung vertraut ihnen.
Wird die Datei abgelehnt, sagt die Zeile unter dem Feld, warum, etwa weil die Datei einen privaten Schlüssel enthält oder ein PKCS-#7-Paket ist.

### Denkaufwand auf deinem eigenen Server {#reasoning-on-your-own-server}

Passt kein **Denkaufwand-Profil**, lass **Beim Prüfen ermitteln** ausgewählt, damit Speichern eine vom Server beachtete Einstellung sucht.
Speichern übernimmt eine Einstellung, wenn es eine Änderung im Denken beobachtet und die angebotenen Stufen geprüft hat, oder bei Stufen, die dein Server nennt, sobald der Server sie annimmt, wie unten beschrieben. Dabei kann es je Modell bis zu vier kurze Suchanfragen senden, die ein kostenpflichtiger Server berechnen kann.
Bei einem Treffer steht in der Modellzeile **Folgt deiner Denkaufwand-Stufe** oder **Denkt auf jeder Stufe**, wenn der Server nur einen Schalter anbietet.
Nennt die Modellliste deines Servers die Denkaufwand-Stufen eines Modells, zeigt seine Zeile **Server nennt** und diese Stufen, und Speichern probiert genau diese, **Sehr hoch** und **Max.** eingeschlossen, mit je zwei kurzen Anfragen. Das Modell bietet dann nur die genannten Stufen an, die der Server angenommen hat; eine abgelehnte Stufe nennt die Zeile nach **Nicht angeboten: Der Server hat … abgelehnt**.
Zeigt keine Antwort, dass die Einstellung das Denken des Modells ändert, etwa weil der Server es verbirgt, bietet das Modell trotzdem die genannten Stufen an, die der Server angenommen hat, und seine Zeile zeigt **Stufe gesendet · Denken nicht sichtbar**.
Mit **Modellstandard · nichts gesendet** überspringst du die Suche. Bei dieser Wahl oder ohne Treffer sendet Infinitary keine Einstellung.
Die **Modelltafel** zeigt seinen Denkaufwand dann als **Modellstandard**: Ob und wie viel das Modell denkt, entscheidet sein Server.
Sieht **Speichern** das Modell trotzdem denken, zeigt seine Zeile **Denkt von sich aus**.
Lehnt dein Server die Einstellungen ab, die das **Denkaufwand-Profil** eines Modells sendet, antwortet aber ohne sie, sagt **Speichern** das beim Denkaufwand dieses Modells und behält das gewählte Profil.
Drück dort **Beim Prüfen ermitteln**, damit Speichern stattdessen eine vom Server beachtete Einstellung sucht; die **Cache-Aufbewahrung** steht dann auf **Keine**, weil die beantwortete Anfrage keine Cache-Einstellung gesendet hat.

**Cache-Aufbewahrung** bietet nur die Optionen an, die das Protokoll des Modells und sein **Denkaufwand-Profil** erlauben, und eine Zeile darunter sagt, warum die übrigen aus sind.
Auf Chat Completions oder Responses brauchen **Kurz** und **Lang** ein Profil, das dort zwischenspeichert, wobei der Server trotzdem von sich aus zwischenspeichern kann; auf Anthropic Messages braucht **Lang** ein Profil mit einem Cache von einer Stunde; ein gewähltes Profil, dem eine Option fehlt, sagt das.

### Das Kontingent einer eigenen API {#a-custom-apis-allowance}

Wenn sich eine eigene API über **Verbinden mit → Token-Befehl** verbindet, kann sie auch einen **Kontingent-Leser** haben: einen Befehl, der den Server fragt, wie viel Kontingent übrig ist, und es im selben JSON ausgibt wie [ein Leser für den Claude-Code-Zugang](#claude-code-access-through-a-hub).
Das Feld steht unter dem Token-Befehl, und **JSON-Format ansehen** öffnet dieses JSON.
**Speichern** zeigt den ganzen Leser neben dem Token-Befehl und genehmigt beide; wenn du nur den Leser änderst, wird kein Modell erneut geprüft.
Infinitary führt ihn dann alle fünf Minuten aus, und die Verbindung zeigt, was er gelesen hat, wie alt dieser Stand ist, und eine Marke **Leser**.
Deine Crew gewichtet die Modelle dieser Verbindung dann nach dem übrigen Kontingent, wie bei einem Abo.
Wenn der Server Arbeit wegen zu vieler Anfragen ablehnt, führt Infinitary den Leser sofort aus, und ein Kontingent, das er mit 0 % abliest, pausiert die Verbindung, bis dieses Kontingent zurückgesetzt wird.
Ohne Leser bleibt das Kontingent der Verbindung unbekannt.

### Ein Ausgabenbudget {#a-spending-budget}

OpenRouter, Amazon Bedrock und eine eigene API ohne Kontingent-Leser können stattdessen ein Ausgabenbudget haben: einen Betrag in US-Dollar pro Tag, Woche oder Monat.
Leg es im Menü des Kontos mit **Ausgabenbudget** fest, über die Schaltfläche **Budget** oder **Bearbeiten** einer eigenen API, oder mit **Ausgabenbudget festlegen** in der Befehlssuche.
Ein Tag beginnt um Mitternacht, eine Woche am Montag und ein Monat am 1., in der Zeit dieses Computers.
Infinitary zählt anhand des Preises jedes Modells, was das Konto in diesem Zeitraum ausgegeben hat, auf jedem deiner Computer, und deine Crew gewichtet das Konto so, wie sie das Kontingent eines Abos gewichtet.
Solange die Ausgaben hinter einem gleichmäßigen Tempo bis zum Ende des Zeitraums liegen, nutzt die Crew das Konto mehr; sobald sie voraus sind, nutzt die Crew zuerst andere Konten.
Ist das Budget aufgebraucht, pausiert das Konto, bis der nächste Tag, die nächste Woche oder der nächste Monat beginnt.
Bei zwei oder mehr Konten von OpenRouter oder Amazon Bedrock gib jedem ein Budget: Bis jedes eines hat, werden alle gewichtet wie ohne Budget.
Eine eigene API braucht zuerst bei jedem Modell einen Preis oder **Kostenlos**, und bei einer eigenen API, deren Modelle alle **Kostenlos** sind, gibt es nichts zu zählen.
Hatten Antworten keinen Preis oder keine Token-Zahlen, sagt die Zeile, dass ihr Betrag mindestens das Gezeigte ist; gibt es noch keine Antwort mit Preis, wird das Konto gewichtet wie ohne Budget.
Ein Kontingent-Leser, falls festgelegt, hat Vorrang vor einem Budget.
**Why this model** und die Karte für ein aufgebrauchtes Kontingent nennen das Budget.

### Verbindungen aus einer Datei {#connections-from-a-file}

Wenn du deine Verbindungen schon in einer Datei im `models.json`-Format von Pi hast, kann Infinitary sie daraus lesen.
Drück in der Zeile **Verbindungsdatei** unter **KI-Abos** auf **Datei auswählen** und wähl die Datei aus.
Infinitary liest die Datei nur: Es ändert sie nie und verwendet nie einen Schlüssel, der darin steht.

Jede Verbindung, die die Datei festlegt, erscheint mit den Markierungen **Aus deiner Datei** und **Noch nicht freigegeben**.
Drück **Freigeben**, gib den eigenen Schlüssel dieses Computers und jede Modellgröße ein, die die Datei offenlässt, und drück dann **Speichern**, das jedes Modell prüft.

Danach folgt Infinitary der Datei.
Ein neuer Name oder Preis gilt sofort, und nach einem geänderten Limit wird das betroffene Modell erneut geprüft.
Eine geänderte Adresse, ein geändertes Protokoll oder ein geänderter Header pausiert die Verbindung, bis du **Erneut freigeben** drückst.
Eine Verbindung, die nicht mehr in der Datei steht, wird pausiert, nie gelöscht.
Mit **Nicht mehr lesen** folgt Infinitary der Datei nicht mehr, und die Verbindungen, die du freigegeben hast, bleiben.

### Auf deinen anderen Computern {#on-your-other-computers}

Wenn ein anderer Computer Arbeit für dich ausführt, bietet die Zeile einer eigenen Verbindung **Verwenden** an und nennt dabei den anderen Computer.
Du gibst den eigenen Schlüssel des anderen Computers ein, und er bewahrt den Schlüssel selbst auf; dieser Computer behält keine Kopie.
Mit diesem Schlüssel prüft er das erste Modell, das dieser Computer schon geprüft hat, und übernimmt dann die Prüfungen dieses Computers für die anderen Modelle, die seine eigene Modellliste nennt; jedes andere Modell prüft er selbst.
Spätere Änderungen an der Verbindung folgen ihr dorthin.
Siehe [Deine anderen Computer](/de/your-other-computers/).

## Nutzung {#usage}

Einstellungen → **Nutzung** zeigt, wie viel dein erster Offizier und deine Crew über alle Projekte hinweg genutzt haben.
Die Nutzung öffnet sich in **Geschätzt $**; unter **Nutzung anzeigen als** kannst du zu **Tokens** wechseln.
Wähl einen **Zeitraum** und die Art der **Arbeit**, die gezählt werden soll.
Geschätzte Dollar sind ein Richtwert für den Wert, keine Rechnung.

**Kosten pro Aufgabe** zeigt als Diagramm, was eine abgeschlossene Aufgabe kostet, ihre Reviews eingeschlossen.
Jeder Punkt ist der Median der Aufgaben, die in den sieben Tagen davor abgeschlossen wurden, und das Band zeigt die mittlere Hälfte davon.
Eine steigende Linie heißt, dass Aufgaben mehr Arbeit brauchen als zuvor.
**Projekte** und **Arten** grenzen das Diagramm auf die Arbeit ein, die du vergleichen willst.

**Letzte Aufgaben** listet auf, was jede Aufgabe genutzt hat.
Mit **Sortieren** stehen die neuesten Aufgaben oder die höchsten geschätzten Kosten zuerst; **Mehr anzeigen** ergänzt jeweils zehn Aufgaben.

**Wrapped** oben rechts unter Nutzung zeichnet ein Bild davon, was deine Crew geschafft hat, zum Posten.
Im Dezember öffnet es auch eine **Wrapped**-Schaltfläche in der oberen Leiste, und dein Erster Offizier kann es dir anbieten, wenn du danach fragst.
Wähl einen **Stil**, **Farben** und einen **Zeitraum**, und füg auf Wunsch deinen Namen hinzu.
Drück eine Zahl auf dem Bild, um eine andere an ihre Stelle zu setzen; **Zahlen zurücksetzen** stellt sie wieder her.
**Bild speichern…** fragt, wo es hin soll, und beginnt in Downloads, und **Bild kopieren** legt es in die Zwischenablage.
Wrapped merkt sich deine Auswahl fürs nächste Mal.
Es wird auf deinem Computer gezeichnet, und nichts wird hochgeladen.

Unter **Intelligenz** legt **Fragen, bevor eine Aufgabe mehr ausgibt als** einen Betrag fest.
Eine Aufgabe, die ihn überschreitet, hält an einem sicheren Punkt an und fragt dich auf einer Karte, bevor sie mehr ausgibt.

## Websuche {#web-search}

Unter **Intelligenz** listet **Websuche** nach **Modelle** auf, womit deine Crew im Web suchen darf, jeweils mit einem Schalter.

- **Codex** sucht mit deinem Codex-Tarif und zählt auf dessen Kontingent; die Suchanfragen deiner Crew gehen an OpenAI. Es erscheint, solange ein Codex-Abo verbunden ist.
- **Claude** sucht mit deinem Claude-Tarif und zählt auf dessen Kontingent; Suchanfragen gehen an Anthropic. Es erscheint, solange ein Claude-Abo verbunden ist.
- **Brave Search** und **Exa** erscheinen, sobald du sie mit deinem eigenen API-Schlüssel hinzufügst, nach deinen Abos; ihre Suchanfragen gehen an diesen Dienst und werden über deinen Schlüssel abgerechnet.
- **Exa Free** ist die kostenlose öffentliche Suche von Exa, ohne Konto; Exa kann die Suchanfragen speichern, die es erhält. Es ist immer da, als Letztes.

Jede Quelle ist zu Beginn erlaubt.
Ein Crewmitglied sucht mit der Suche seines eigenen Tarifs, wenn diese Quelle erlaubt ist, und sonst mit der ersten erlaubten Quelle der Liste.
Ein Crewmitglied, das auf einem anderen deiner Computer arbeitet, sucht von diesem Computer aus, mit den dort verbundenen Abos, und überspringt einen Tarif, für den dieser Computer keines hat.
Gesendet werden nur die Wörter, nach denen es sucht, nie dein Projekt.
Ist Exa Free ausgelastet, erfährt das Crewmitglied, dass es vorerst begrenzt ist, und versucht es später noch einmal oder nutzt Adressen, die es kennt.
Schalte jede Quelle aus, und deine Crew hat kein Suchwerkzeug.
Mit Tab erreichst du jeden Schalter, und die Leertaste schaltet ihn ein oder aus.

Unter der Liste bietet **Suchdienst hinzufügen** **Brave Search** und **Exa mit deinem Schlüssel** an, für einen Suchdienst, den du mit deinem eigenen API-Schlüssel bezahlst.
Wähle einen, füge seinen API-Schlüssel ein und wähle **Hinzufügen**; das Feld zeigt den Schlüssel nie, und Escape bricht ab.
Infinitary bewahrt den Schlüssel in [Geheimnisse](/de/secrets/) auf und sendet ihn nur an diesen Dienst, mit jeder Suche.
Der Dienst erscheint dann in der Liste nach deinen Abos und vor Exa Free, mit einem eigenen Schalter.
Lehnt der Dienst deinen Schlüssel ab, sagt seine Zeile das: Entferne den Dienst und füge ihn dann mit einem funktionierenden Schlüssel erneut hinzu.
Um einen Dienst zu entfernen, wähle **Entfernen** in seiner Zeile und dann **Dienst entfernen**; Infinitary vergisst seinen Schlüssel.

## Bilderzeugung {#image-generation}

Unter **Intelligenz** listet **Bilderzeugung** nach **Websuche** auf, womit deine Crew Bilder erstellen darf, jeweils mit einem Schalter.

- **Codex** erstellt Bilder mit dem Bildmodell von OpenAI über deinen Codex-Tarif und zählt auf dessen Kontingent; der Prompt des Crewmitglieds und die Bilder, die es nennt, gehen an OpenAI. Es erscheint, solange ein Codex-Abo mit bezahltem Tarif verbunden ist, auf diesem Computer oder auf einem, der deine Arbeit ausführt.
- **Grok** erstellt Bilder mit Grok Imagine von xAI über dein Grok-Abo und zählt auf dessen Kontingent; der Prompt des Crewmitglieds und die Bilder, die es nennt, gehen an xAI. Es erscheint, solange ein Grok-Abo verbunden ist, auf diesem Computer oder auf einem, der deine Arbeit ausführt; ein Grok-API-Schlüssel erstellt nie Bilder.

Jeder Eintrag ist anfangs an.
Ein Crewmitglied erstellt ein Bild, wenn seine Arbeit eines braucht, etwa ein Symbol, ein Sprite oder eine Illustration, und speichert es als neue PNG- oder JPEG-Datei in seiner Arbeitskopie oder seinem Aufgabenordner, nie über eine vorhandene Datei.
Es sieht sich jedes Bild an, bevor es dieses verwendet.
Deine Crew versucht es zuerst mit Codex, dann mit Grok. Grok erstellt nur JPEG-Bilder ohne transparenten Hintergrund, daher kommt ein PNG oder ein transparentes Bild nur von Codex.
Ein Crewmitglied auf einem deiner anderen Computer erstellt seine Bilder dort, mit den Abos, die auf diesem Computer verbunden sind.
Codex-Free-Tarife erstellen keine Bilder, und ist das Kontingent eines Tarifs aufgebraucht, erstellt deine Crew darauf keine mehr, außer **Mit Guthaben weitermachen** ist für dieses Konto an.
Deine Crew erstellt Grok-Bilder nur, solange die Grok-Anzeige noch geteiltes Guthaben zeigt.
Schalte einen Schalter aus, und deine Crew erstellt damit keine Bilder.
Tab erreicht jeden Schalter, und die Leertaste schaltet ihn ein oder aus.

## Lange Unterhaltungen {#long-conversations}

Wenn eine Unterhaltung lang wird, fassen dein erster Offizier und deine Crew sie zusammen und machen mit der Zusammenfassung weiter, damit jede Nachricht weniger kostet und weiter in das Modell passt.
Unter **Intelligenz** legt **Lange Unterhaltungen zusammenfassen bei** fest, wann das passiert.

- **Automatisch** fasst bei 300.000 Tokens zusammen, oder früher, wo ein Modell schon ab einem niedrigeren Punkt mehr berechnet.
- **150.000 Tokens**, **200.000 Tokens**, **300.000 Tokens** oder **500.000 Tokens** fasst bei dieser Zahl zusammen, oder an der eigenen Grenze des Modells, wenn sie kleiner ist.
- **Grenze des jeweiligen Modells** fasst erst nahe der eigenen Grenze jedes Modells zusammen, die bei einer Million Tokens liegen kann.

Nahe der eigenen Grenze eines Modells fasst eine Unterhaltung etwas vor ihrem Punkt zusammen, solange die Zusammenfassung noch Platz hat, geschrieben zu werden.
Eine niedrigere Zahl kostet weniger; eine höhere behält mehr von der Unterhaltung vollständig.
Wenn die gewählte Zahl ein Modell über einen Punkt hinauslaufen lässt, ab dem seine Anfragen mehr kosten, nennt die Zeile dieses Modell und den Punkt.
Eine schon offene Unterhaltung folgt einer Änderung bei ihrer nächsten Nachricht, auch auf deinen anderen Computern; eine Unterhaltung mit Claude folgt ihr, wenn sie das nächste Mal startet.
