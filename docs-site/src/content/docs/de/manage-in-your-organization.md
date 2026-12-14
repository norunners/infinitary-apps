---
source:
  start:
    "4fedbfcecd3cbbc3"
  "#what-you-can-turn-off":
    "76b616b8e61f2914"
  "#allow-only-some-kinds-of-remote-connection":
    "7fd06f337df30086"
  "#ask-the-person-before-another-device-drives-a-computer":
    "afd182ab4ca0e4e3"
  "#approval-modes-and-automatic-review":
    "66c1a478bc69b9e8"
  "#the-reviewers-rules":
    "e5a1fb566fedc593"
  "#run-your-organizations-hooks":
    "b8d462f8e5666041"
  "#allow-only-some-mcp-servers":
    "1559cf764ae221be"
  "#limit-what-the-crews-browser-opens":
    "4f28b2714f8f4613"
  "#keep-sign-ins-to-your-organizations-accounts":
    "e0c30b9396bd948f"
  "#download-the-samples":
    "056a924464d3f6ae"
  "#where-the-policy-lives":
    "02e77818291fbab3"
  "#on-a-mac":
    "645ff194b2de3ae1"
  "#on-windows":
    "c23dbab501f94316"
  "#on-linux-or-as-a-file-on-any-computer":
    "eaa7155044bb5e4b"
  "#the-strictest-value-wins":
    "1318ffac50392861"
  "#serve-the-policy-from-your-own-address":
    "ee0604c45b0b09a0"
  "#what-the-address-answers":
    "4d92d93e26ab946a"
  "#how-each-computer-reads-it":
    "191d5d4a4676b70b"
  "#what-people-see-on-a-managed-computer":
    "98a4862b3e42bdd3"
  "#what-the-switches-leave-out":
    "526cad75fc76f61d"
  "#send-usage-errors-and-an-audit-log-to-your-collector":
    "f8a79c67f5187092"
  "#the-managed-settings-file":
    "79c91f2078ffd095"
  "#keep-the-collectors-token-out-of-the-file":
    "3e2e6bce455f7caa"
  "#what-arrives":
    "89c997088b75a360"
  "#the-audit-events":
    "4fdab5b94a3bacad"
  "#forward-audit-events-to-your-siem":
    "abc321695ed3b305"
  "#notice-a-computer-that-stops-reporting":
    "bab1f76afa9a90de"
  "#what-the-audit-log-leaves-out":
    "b8c39dcd133b423f"
  "#infinitary-is-its-own-harness":
    "d9d106eb6360d399"
  "#carry-over-a-claude-code-or-codex-policy":
    "574e2da20251fd52"
  "#what-claude-code-and-antigravity-still-enforce":
    "906c4068edf75cdb"
title: Infinitary in deiner Organisation verwalten
description: Für Administratoren. Schalte den Browser der Crew, den Fernzugriff, die Diagnose und die eigenen Nutzungsberichte einer Person aus, beschränke die Websites, die der Browser der Crew öffnet, und die Konten, bei denen er sich anmeldet, verlange eine Zustimmung, bevor ein anderes Gerät einen Computer steuert, begrenze, wie viel die Crew selbstständig tut, und führe vor jeder Aktion der Crew deine eigenen Hooks aus, auf den Computern, die du verwaltest, mit einem Mac-Profil, einer Windows-Gruppenrichtlinie oder einer Richtliniendatei, und sende Nutzung, Fehler und ein Audit-Protokoll an deinen eigenen Collector.
---

Diese Seite ist für den Administrator von Computern, auf denen Infinitary läuft.
Eine Richtlinie, die du festlegst, schaltet Teile von Infinitary auf einem Computer aus, den du verwaltest, und weder die Person, die ihn nutzt, noch die Projekte, in denen es arbeitet, können sie wieder einschalten.
Infinitary braucht dafür kein Konto und keinen Server von uns: Jeder Computer liest die Richtlinie von Orten, an die nur ein Administrator schreiben kann.

## Was du ausschalten kannst {#what-you-can-turn-off}

Jede Einstellung ist ein Schalter: `true` schaltet ihren Teil aus, und `false` oder das Weglassen schaltet nichts aus.

| Schlüssel | Was `true` ausschaltet |
| --- | --- |
| `disableBrowser` | Den Browser der Crew. Keine Aufgabe öffnet eine Webseite in einem eigenen Browser, und eine Aufgabe hat keinen Tab **Browser**. Ein bereits offener Browser schließt sich. |
| `disableRemoteAccess` | Jede Verbindung von oder zu einem anderen Gerät. Telefone, Tablets und andere Computer können sich weder koppeln noch verbinden, und das eingebaute Tailscale, Verbindungen über SSH, Kopien des ersten Offiziers, die auf einem anderen Computer liegen, und Benachrichtigungen aufs Telefon enden. Nur das eigene Fenster und die Befehlszeile dieses Computers erreichen seinen ersten Offizier. |
| `disableDiagnostics` | Die Diagnose. Infinitary behält und sendet keine Diagnose von diesem Computer oder den damit gekoppelten Telefonen und vergisst seine Installations-ID und die Ereignisse, die auf das Senden warten. |
| `disableUsageConnection` | Die eigenen Nutzungsberichte der Person. In den Einstellungen lässt sich keine Berichtsverbindung hinzufügen oder bearbeiten, und eine bereits gespeicherte sendet nichts, während **Entfernen** weiter angeboten wird. Eine Berichtseinrichtung der Firma in den verwalteten Einstellungen von Claude Code ist nicht diese Verbindung und berichtet weiter. |

Jeder Computer liest seine eigene Richtlinie.
Läuft eine Aufgabe auf einem anderen Computer der Person, folgt sie der strengeren der Richtlinien beider Computer, sodass eine Richtlinie auf dem Computer, auf dem der erste Offizier lebt, auch für Arbeit gilt, die er anderswohin schickt.
Diagnose und die Verbindung für Nutzungsberichte senden nur von dem Computer, auf dem der erste Offizier lebt, daher wirken `disableDiagnostics` und `disableUsageConnection` dort.

Eine Version von Infinitary, die einen Schlüssel nicht kennt, listet ihn in den Einstellungen auf und schaltet dafür nichts aus.

## Nur einige Arten von Fernverbindungen erlauben {#allow-only-some-kinds-of-remote-connection}

Statt jede Fernverbindung auszuschalten, listet `allowRemoteAccess` die Arten auf, die erlaubt bleiben, und jede Art, die es auslässt, ist in beide Richtungen geschlossen.

| Art | Was sie erlaubt |
| --- | --- |
| `phones` | Telefone und Tablets: ihr Koppeln, ihre Verbindung, das eingebaute Tailscale für ein Telefon, das nicht beim Computer ist, und Benachrichtigungen aufs Telefon. |
| `computer-windows` | Das Fenster eines anderen Computers, das diesen ersten Offizier steuert, und das Fenster dieses Computers, das den ersten Offizier eines anderen steuert. |
| `work-computers` | Andere Computer, auf denen Arbeit läuft: ihr Koppeln über einen Link, einen Befehl oder ihre Adresse, das Finden von Computern in der Nähe, das eingebaute Tailscale, Kopien des ersten Offiziers, die dort liegen, sowie das Übernehmen und Umziehen des ersten Offiziers. |
| `this-computer-users` | Ein anderes Konto auf diesem Computer, in dem Arbeit läuft. Es verbindet sich über das eigene Loopback des Computers, daher öffnet diese Art allein nichts zum Netzwerk hin. |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

Eine leere Liste erlaubt keine Art, genau wie `disableRemoteAccess`.
Setzen mehrere Orte die Liste, bleiben nur die Arten erlaubt, die jeder von ihnen aufführt, und `disableRemoteAccess` hat Vorrang vor jeder Liste.
Ein Ort, der nicht gelesen werden kann, erlaubt keine Art.
Eine Verbindung einer Art, die aus der Liste fällt, schließt sich sofort.

Jedes Beispiel enthält die Liste: Lösche im Mac-Profil `disableRemoteAccess` und die beiden Zeilen des Kommentars um die Liste herum; aktiviere unter Windows **Allow only some kinds of remote access** und schreib eine Art in jede Zeile; lösche bei Dateien `disableRemoteAccess` aus `managed-policy.json` und füge `remote-access.json` zu `managed-policy.d` hinzu.
Unter Windows schränkt **Deaktiviert** für diese Richtlinie nichts ein, ebenso wenig wie **Aktiviert** ohne eine Zeile, genau wie **Nicht konfiguriert**; um dort keine Art zu erlauben, aktiviere **Turn off remote access** (`disableRemoteAccess`).

## Die Person fragen, bevor ein anderes Gerät einen Computer steuert {#ask-the-person-before-another-device-drives-a-computer}

Ein weiterer Schalter, `requireLocalApproval`, lässt den Fernzugriff an, fragt aber vorher.
Auf einem Computer, dessen eigene Richtlinie ihn auf `true` setzt, steuert kein anderes Gerät Infinitary dort, bis die Person an diesem Computer zustimmt:

- der erste Offizier auf einem anderen Computer, der dort eine Unterhaltung der Crew öffnet, ihr Nachrichten schickt, eine Datei von dort kopiert oder Infinitary dort aktualisiert;
- ein Fenster auf einem anderen Computer oder ein Telefon oder Tablet, das den ersten Offizier steuert, der dort lebt.

Die Person antwortet im Fenster von Infinitary auf diesem Computer, in einer Mitteilung des Systems mit **Erlauben** und **Nicht jetzt** oder, auf einem Computer ohne Bildschirm, mit `work allow` und `work end` in einem Terminal.
Ein Programm, das die Crew gestartet hat, kann nicht antworten.
Eine Zustimmung nennt das Gerät, das gefragt hat, und gilt 8 Stunden, außer die Person beendet sie früher in den Einstellungen oder mit `work end`.
Ein Update fragt jedes Mal und nennt die Version dort und die Version, die daraus würde.
Im Terminal lässt `work allow --update` genau dieses eine Update zu.
Während ein Computer wartet, zeigt die Aufgabe des anderen Geräts **Wartet auf Zustimmung an** diesem Computer.
Nach **Nicht jetzt** geht eine Aufgabe, die Infinitary selbst platziert hat, an einen anderen Computer, und eine Aufgabe, die du auf diesen Computer gelegt hast, wartet in deinem Backlog, bis du sie startest.

## Genehmigungsmodi und automatisches Review {#approval-modes-and-automatic-review}

Jede Person wählt **Crew-Aktionen** in Einstellungen → **Allgemein**: wie viel ihre Crew ohne ihr Ja tut.
`allowedApprovalModes` begrenzt die Modi, die sie wählen darf, und `autoReview` gibt dem automatischen Reviewer die Regeln deiner Organisation.

| Modus | In den Einstellungen | Ein Befehl, eine Webanfrage oder eine Bearbeitung außerhalb der eigenen Projektkopie des Crewmitglieds |
| --- | --- | --- |
| `full` | **Voller Zugriff** | Wird ausgeführt. |
| `auto` | **Automatisches Review** | Wird ausgeführt, wenn der Reviewer es erlaubt. |
| `ask` | **Vorher fragen** | Wird erst nach dem Ja der Person auf einer Karte ausgeführt, die genau diese Aktion nennt, und nur einmal. |

Dateien lesen und innerhalb der eigenen Projektkopie des Crewmitglieds bearbeiten läuft in jedem Modus.
Der Modus gilt für jedes Modell, das die Crew nutzt, egal welcher Anbieter es ausführt.

Solange kein Ort `allowedApprovalModes` setzt, ist jeder Modus erlaubt, und **Voller Zugriff** ist die Voreinstellung.
Sobald ein Ort den Schlüssel setzt, bleibt ein Modus nur erlaubt, wenn jeder Ort, der ihn setzt, diesen Modus aufführt.
Bleibt keiner übrig oder kann ein Ort nicht gelesen werden, ist nur `ask` erlaubt.
Ein Modus, den die Richtlinie nicht erlaubt, wird in den Einstellungen angezeigt, lässt sich aber nicht wählen, und eine Crew, deren Wahl nicht erlaubt ist, arbeitet unter dem nächstgelegenen erlaubten Modus, der strenger ist.

### Die Regeln des Reviewers {#the-reviewers-rules}

Unter **Automatisches Review** prüft ein Reviewer jede solche Aktion, bevor sie ausgeführt wird.
Er liest die Aktion, das Ziel der Aufgabe, die eigenen Worte der Person, die jüngste Arbeit des Crewmitglieds und die Regeln, und er vertraut den eigenen Remotes des Projekts und dem Host, auf dem das Projekt liegt.
Von sich aus stoppt er Kundendaten oder personenbezogene Daten, Geheimnisse oder Zugangsdaten, die irgendwohin gehen, dem er nicht vertraut, und eine Anmeldung, ein Passwort, einen Code oder einen Schritt der Mehr-Faktor-Authentifizierung, um den die Person nicht gebeten hat.
Eine gestoppte Aktion wird erst nach dem Ja der Person auf einer Karte ausgeführt.
Ein Review, das fehlschlägt oder länger als 20 Sekunden dauert, stoppt die Aktion ebenfalls.
Der Reviewer ist das Entscheidungsmodell, das die Person in den Einstellungen gewählt hat; antwortet keines, wartet jede geprüfte Aktion auf das Ja der Person.

`autoReview` fügt deine Regeln hinzu, in einfachen Worten geschrieben, in den vier Listen, die die Einstellung `autoMode` von Claude Code nutzt:

| Liste | Ihre Regeln |
| --- | --- |
| `environment` | Erzählen dem Reviewer von deiner Organisation, etwa von den Repositorys, Domains und Diensten, denen er vertraut. |
| `allow` | Nennen Aktionen, die der Reviewer ausführen lässt. |
| `soft_deny` | Nennen Aktionen, die er stoppt, außer eine `allow`-Regel oder die eigenen Worte der Person decken sie ab; das Ja der Person kann eine trotzdem ausführen lassen. |
| `hard_deny` | Nennen Aktionen, die er immer stoppt; kein Ja lässt eine ausführen. |

Die Regeln aller Orte werden vereint.
Jede Liste enthält höchstens 64 Regeln und alle Listen zusammen höchstens 16.000 Zeichen; darüber hinaus ist **Automatisches Review** nicht erlaubt, weil eine Regel nie gekürzt wird.

## Die Hooks deiner Organisation ausführen {#run-your-organizations-hooks}

Ein Hook ist ein Befehl, der jede Aktion eines Crewmitglieds prüft, bevor oder nachdem sie ausgeführt wird, und sie stoppen kann.
`hooks` legt die Hooks deiner Organisation fest, in derselben Form wie die Einstellung `hooks` von Claude Code, sodass du die Hooks übernehmen kannst, die deine Organisation Claude Code schon gibt.
Sie laufen vor den eigenen Hooks jeder Person, bei jeder Aktion, die sie abdecken, auf jedem Modell, das die Crew nutzt, ob die Person **Hooks** eingeschaltet hat oder nicht.
`allowManagedHooksOnly` auf `true` behält nur die Hooks deiner Organisation: Die eigenen Hooks jeder Person und die Hooks ihrer Projekte laufen nicht mehr, und **Hooks** in den Einstellungen zeigt **Aus** und lässt sich nicht ändern, bis der Schlüssel wegfällt.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "/opt/example-org/bin/command-guard",
            "timeout": 30
          }
        ]
      }
    ]
  },
  "allowManagedHooksOnly": true
}
```

Jedes Ereignis enthält Gruppen von Hooks, und der `matcher` jeder Gruppe nennt die Aktionen, die sie auf jedem Modell abdeckt, etwa `Bash` für Shell-Befehle oder `Edit|Write` für Bearbeitungen und neue Dateien.
Infinitary führt `command`-Hooks bei `PreToolUse` aus, vor einer Aktion, und bei `PostToolUse`, danach; einen Hook eines anderen Ereignisses oder Typs listen die Einstellungen als nicht ausgeführt.
Ein Hook antwortet wie in Claude Code: Vor einer Aktion stoppt sie der Exit-Code 2 oder `deny`, und `ask` hält sie für das Ja der Person an; nach einer Aktion lässt der Exit-Code 2 oder `block` ihr Ergebnis fehlschlagen.
Ein Hook, der nicht starten kann oder länger als sein `timeout` in Sekunden läuft (60, wenn er fehlt), stoppt die Aktion oder lässt ihr Ergebnis danach fehlschlagen.

Installiere jedes Programm, das ein Hook ausführt, unter einem absoluten Pfad in einem Ordner, den nur Administratoren beschreiben können, denn wer das Programm ändern kann, bestimmt, was der Hook tut.
Ein Hook, den Infinitary nicht so ausführen kann, wie er geschrieben ist, stoppt jede Aktion, die er abdeckt, sodass ein Fehler nie eine Aktion durchlässt: ein Programm oder Skript ohne seinen absoluten Pfad, eine Datei aus dem Ordner des Projekts, ein `matcher`, der kein regulärer Ausdruck ist, oder ein `timeout`, der nicht zwischen 1 und 600 Sekunden liegt.
Infinitary liest den `if`-Filter von Claude Code nicht, also läuft ein Hook mit einem solchen Filter bei jeder Aktion, die sein `matcher` abdeckt.

Die Hooks aller Orte werden vereint, und jeder Hook läuft einmal, egal wie viele Orte ihn nennen.
Ein Ort, der nicht gelesen werden kann, fügt keinen Hook hinzu und schaltet `allowManagedHooksOnly` ein.
Läuft eine Aufgabe auf einem anderen Computer der Person, laufen dort auch die Hooks aus der eigenen Richtlinie dieses Computers.
Unter Claude wird ein Hook, den auch die eigenen verwalteten Einstellungen von Claude Code enthalten, Claude Code überlassen, das ihn einmal nach seinen eigenen Regeln ausführt, neben den Hooks der Person statt vor ihnen.

Jedes Beispiel enthält beide Schlüssel: Lösche im Mac-Profil die beiden Zeilen des Kommentars um sie herum; aktiviere unter Windows **Run your organization's hooks**, mit den Hooks als JSON-Text in einer Zeile, und **Run only your organization's hooks**; lege bei Dateien `hooks.json` in `managed-policy.d`.
Ersetze den Befehl des Beispiels durch den Pfad des Programms, das du installiert hast, denn solange dort kein Programm liegt, stoppt der Beispiel-Hook jeden Shell-Befehl.

## Nur bestimmte MCP-Server erlauben {#allow-only-some-mcp-servers}

`allowedMcpServers` listet die MCP-Server, die laufen dürfen, und `deniedMcpTools` listet Werkzeuge, die die Crew auf ihnen nicht aufrufen darf, in den Eintragsformen der verwalteten Einstellungen von Claude Code.
Ein Eintrag nennt einen Server über `serverUrl`, eine Adresse, in der `*` für eine beliebige Zeichenfolge steht, oder über `serverCommand`, das Programm und seine Argumente genau so, wie sie laufen.
Ein `serverUrl` wird nach Schema, Host, Port und Pfad getrennt abgeglichen, sodass ein `*` im Host nie in den Pfad reicht und weder die Groß- und Kleinschreibung des Hosts noch ein ausgeschriebener Standardport wie `:443` etwas ändert.
Ein Muster ohne Pfad deckt jeden Pfad auf seinem Server ab, und eines ohne Port nur den Standardport des Schemas, also schreibe `:*` für jeden Port; ein Muster ohne `://`, etwa `*`, wird mit der ganzen Adresse abgeglichen, sodass sein `*` bis in den Pfad reicht.

```json
{
  "allowedMcpServers": [
    { "serverUrl": "https://mcp.notion.com/*" },
    { "serverUrl": "https://*.googleapis.com/*" },
    { "serverCommand": ["npx", "-y", "@modelcontextprotocol/server-memory"] }
  ],
  "deniedMcpTools": [
    { "serverUrl": "https://mcp.example.com/*", "tools": ["delete_page"] }
  ]
}
```

Setzen mehrere Orte `allowedMcpServers`, läuft ein Server nur, wenn jede Liste ihn nennt; eine leere Liste erlaubt keinen, ebenso ein Ort, der sich nicht lesen lässt.
Ein Werkzeug, das irgendein Ort verweigert, ist verweigert.
Ein Werkzeugname darf ebenfalls `*` enthalten, sodass `delete_*` jedes Werkzeug verweigert, dessen Name mit `delete_` beginnt.
Notion, Linear, Atlassian, Slack und die Dienste von Google verbinden sich ebenfalls über MCP-Server und werden über Adressen wie `https://mcp.slack.com/mcp` und `https://gmailmcp.googleapis.com/mcp/v1` erkannt.
Solange `allowedMcpServers` gesetzt ist, wird ein Befehl abgelehnt, der `PATH` oder eine Variable setzt, die anderen Code lädt, etwa `NODE_OPTIONS`, `LD_PRELOAD` oder `DYLD_INSERT_LIBRARIES`, damit ein aufgeführter Befehl nur sein eigenes Programm ausführt.
Ein Server, den die Liste auslässt, kann nicht hinzugefügt werden, und einer, der früher hinzugefügt wurde, stoppt und zeigt **Von deiner Organisation blockiert**; seine Schlüssel und seine Anmeldung bleiben erhalten, bis die Person ihn entfernt oder du ihn erlaubst.
Die Zeile von Google zeigt **Von deiner Organisation blockiert**, wenn die Liste keinen der Dienste von Google erlaubt, und die Anmeldung bleibt erhalten; solange die Liste einige davon erlaubt, werden die Aktionen der Crew bei den übrigen abgelehnt.
Unter Windows schreibst du jeden Eintrag als seinen JSON-Text in eine eigene Zeile, etwa `{"serverUrl":"https://mcp.notion.com/*"}`.
Infinitary liest nur diese Schlüssel: `allowedMcpServers` und `deniedMcpServers` in den verwalteten Einstellungen von Claude Code beschränken Claude Code, nicht Infinitary.

## Einschränken, was der Browser der Crew öffnet {#limit-what-the-crews-browser-opens}

Fünf weitere Schlüssel schränken den Browser der Crew auf dem Computer ein, auf dem er läuft, ohne ihn auszuschalten.
Eine Aufgabe auf einem anderen Computer der Person folgt auch bei diesen Schlüsseln der strengeren aus der Richtlinie dieses Computers und der Richtlinie dort, wo der erste Offizier lebt, wie bei jedem anderen Schlüssel.

| Schlüssel | Was er bewirkt |
| --- | --- |
| `browserBlockedUrls` | Eine Liste von Adressen, die keine Seite und kein Frame des Browsers der Crew öffnet. |
| `browserAllowedUrls` | Eine Liste der einzigen Adressen, die eine Seite oder ein Frame öffnet. Eine Adresse, die beide Listen nennen, bleibt gesperrt. |
| `browserRequestHeaders` | Header, die der Browser jeder Anfrage an die Adressen hinzufügt, die jede Regel nennt. |
| `disableBrowserDownloads` | `true` hindert den Browser daran, eine Datei zu speichern, die eine Website anbietet. |
| `disableBrowserHttpOverride` | `true` entfernt **Über http öffnen**, sodass der Browser eine öffentliche Website nie über einfaches http öffnet. |

Schreib jede Adresse so, wie es Chromes Richtlinie `URLBlocklist` tut, sodass sich eine Liste, die du für Chrome pflegst, unverändert einfügen lässt:

- `example.com` umfasst diese Website und jeden Namen darunter, mit jedem Schema und Pfad;
- `.example.com`, mit einem Punkt am Anfang, umfasst nur `example.com` selbst;
- `https://*` umfasst jede https-Adresse und `*` jede Adresse;
- `example.com:8443` umfasst nur diesen Port und `example.com/admin` diesen Pfad und jeden Pfad darunter.

`*.example.com` passt auf nichts, wie in Chrome; schreib stattdessen `example.com`.
Eine Adresse mit einer Abfrage oder eine `file:`-Adresse wird in den Einstellungen als eine aufgeführt, die diese Version nicht liest, und passt auf nichts.

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

Die Listen beurteilen die Seiten und Frames, die der Browser öffnet, wie Chromes Liste: Ein Bild oder Skript, das eine Seite von einer gesperrten Adresse lädt, wird trotzdem geladen.
Setzen mehrere Orte eine Sperrliste, ist jede Adresse gesperrt, die einer von ihnen aufführt.
Setzen mehrere Orte eine Liste erlaubter Adressen, bleiben nur die Adressen erlaubt, die jeder von ihnen aufführt, also schreib in jede dieselben Einträge.
Eine Liste erlaubter Adressen hält den Browser auch von den eigenen Seiten dieses Computers fern, etwa einem Entwicklungsserver oder einer Vorschau, die eine Aufgabe bereitstellt; führ `localhost` und `127.0.0.1` auf, um sie zu behalten.
Chrome wird oft mit einer `URLBlocklist` aus `*` und Ausnahmen in `URLAllowlist` eingerichtet; hier bleibt eine Adresse gesperrt, die eine Sperrliste nennt, also schreib diese Ausnahmen nur in `browserAllowedUrls` und lass `*` aus `browserBlockedUrls` weg.
Ein Ort, der nicht gelesen werden kann, schaltet den Browser der Crew aus.

### Anmeldungen auf die Konten deiner Organisation beschränken {#keep-sign-ins-to-your-organizations-accounts}

Mehrere Anmeldedienste beschränken einen Browser auf die eigenen Konten deiner Organisation, wenn jede Anfrage an sie einen Header trägt, der diese Konten nennt.
Jede Regel in `browserRequestHeaders` ist ein Objekt mit den Adressen, an die sie geht (`urls`, geschrieben wie oben), dem `name` des Headers und seinem `value`:

```json
{
  "browserRequestHeaders": [
    {
      "urls": ["google.com"],
      "name": "X-GoogApps-Allowed-Domains",
      "value": "example.com,example.org"
    }
  ]
}
```

| Dienst | Header und Wert | Adressen | Seite des Anbieters |
| --- | --- | --- | --- |
| Microsoft Entra Mandanteneinschränkungen v2 | `sec-Restrict-Tenant-Access-Policy`: `<tenant ID>:<policy ID>` | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net`, `.login.live.com` und die anderen Anmeldehosts, die Microsoft aufführt | [Mandanteneinschränkungen v2 einrichten](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Microsoft Entra Mandanteneinschränkungen v1 | `Restrict-Access-To-Tenants`: deine Mandantendomänen oder -IDs, durch Kommas getrennt; und `Restrict-Access-Context`: deine Verzeichnis-ID | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net` | [Zugriff auf einen Mandanten einschränken](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`: deine Domains, durch Kommas getrennt | `google.com` | [Zugriff auf private Konten blockieren](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`: die ID deines Workspace oder deiner Organisation; und `X-Slack-Allowed-Workspaces`: die erlaubten Workspace- oder Organisations-IDs, durch Kommas getrennt | `slack.com` | [Slack-Workspaces für dein Netzwerk genehmigen](https://slack.com/help/articles/360024821873) |
| Dropbox | Der Header und Wert, den Dropbox deinem Team für die Netzwerkkontrolle gibt | Die Adressen, die Dropbox nennt | [Netzwerkkontrolle](https://help.dropbox.com/security/network-control) |

Die Netzwerkkontrolle von Dropbox gehört zu den Business-Tarifen, und Dropbox gibt den Header jedem Team einzeln, statt ihn auf seiner Seite zu nennen, also frag Dropbox nach beidem, bevor du die Regel schreibst.
Ein Dienst, der zwei Header braucht, bekommt zwei Regeln mit denselben Adressen.

Regeln von allen Orten addieren sich.
Geben zwei Regeln einem Header für dieselbe Adresse verschiedene Werte, öffnet der Browser an dieser Adresse nichts, da das Senden eines der beiden Werte den anderen lockern würde, und die Einstellungen nennen den Header und seine Adressen.
Einige Header setzt der Browser selbst, etwa `Host` und `Cookie`, und eine Regel, die einen davon nennt, macht ihren Ort unlesbar.

Auf einem Mac schreibst du jede Regel als `<dict>` in einem `<array>`; in einer Datei als die Objekte oben; unter Windows als den JSON-Text einer Regel in jedem nummerierten Wert eines Unterschlüssels `browserRequestHeaders`, so wie Chromes Listenrichtlinien geschrieben werden, oder als ein `REG_SZ`, der das ganze JSON-Array enthält.
Die Sperrliste und die Liste erlaubter Adressen schreibst du wie jede andere Liste: als `<array>` aus `<string>`-Einträgen auf einem Mac und als `REG_MULTI_SZ` oder Unterschlüssel mit nummerierten Werten unter Windows.

## Die Beispiele herunterladen {#download-the-samples}

Jedes Beispiel setzt alle fünf Schalter auf `true`, erlaubt nur **Automatisches Review** und **Vorher fragen** und gibt in jeder Review-Liste eine Beispielregel.
Lösche einen Schlüssel oder setze einen Schalter auf `false`, um diesen Teil eingeschaltet zu lassen, und ersetze die Beispielregeln durch deine eigenen.
Jedes enthält außerdem ein Beispiel für die Hooks deiner Organisation, getrennt vom Rest, bis du das Programm installierst, das es ausführt ([Die Hooks deiner Organisation ausführen](#run-your-organizations-hooks)).

- [Mac-Konfigurationsprofil](/policy/infinitary.mobileconfig) (`infinitary.mobileconfig`)
- [Administrative Vorlage für Windows](/policy/Infinitary.admx) (`Infinitary.admx`) und [ihre englische Sprachdatei](/policy/en-US/Infinitary.adml) (`en-US/Infinitary.adml`)
- [Richtliniendatei](/policy/managed-policy.json) (`managed-policy.json`) und für ihren Ordner `managed-policy.d` eine [Hooks-Datei](/policy/managed-policy.d/hooks.json), eine [Datei für die Richtlinienadresse](/policy/managed-policy.d/policy-address.json) und eine [Datei mit der Fernzugriffsliste](/policy/managed-policy.d/remote-access.json), die Telefone und Arbeit auf anderen Computern erlaubt

## Wo die Richtlinie liegt {#where-the-policy-lives}

Infinitary liest jeden der Orte unten, der eine Richtlinie enthält, bei jedem Start und erneut innerhalb von 30 Sekunden nach einer Änderung, ohne Neustart.
Nichts im Benutzerordner der Person oder in den eigenen Daten von Infinitary wird je als Richtlinie gelesen.

| Computer | Ort | Wer ihn schreibt |
| --- | --- | --- |
| Mac | Ein Konfigurationsprofil mit Einstellungs-Payload für `com.getinfinitary.infinitary`, das macOS in `/Library/Managed Preferences` ablegt | Dein Geräteverwaltungsdienst oder ein Administrator, der das Profil installiert |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` und `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | Gruppenrichtlinie oder jedes Verwaltungswerkzeug, das administrative Vorlagen importiert oder Registrierungswerte setzt |
| Mac | `managed-policy.json` in `/Library/Application Support/Infinitary` | Ein Administrator |
| Windows | `managed-policy.json` in `C:\ProgramData\Infinitary` | Ein Administrator |
| Linux | `managed-policy.json` in `/etc/infinitary` | Ein Administrator |

Neben `managed-policy.json` wird auch jede `.json`-Datei in einem Ordner `managed-policy.d` gelesen, sodass du eine Richtlinie in Teilen hinzufügen kannst.

### Auf einem Mac {#on-a-mac}

Lade `infinitary.mobileconfig` als eigenes Profil in deinen Geräteverwaltungsdienst hoch und weise es den Macs zu, die du verwaltest.
Die Einstellungs-Payload des Profils hat den Typ `com.getinfinitary.infinitary`, und ihre Schlüssel sind die oben genannten: jeder Schalter `<true/>` oder `<false/>`, `allowedApprovalModes` ein `<array>` aus `<string>`-Modi, `autoReview` ein `<dict>`, dessen Schlüssel die Namen der Listen sind, jede ein `<array>` aus `<string>`-Regeln, und `hooks` ein `<dict>`, dessen Schlüssel die Ereignisse sind, jedes ein `<array>` aus `<dict>`-Gruppen.
Um es auf einem einzelnen Mac auszuprobieren, öffne die Datei und genehmige sie dann in Systemeinstellungen → **Allgemein** → **Geräteverwaltung** mit dem Passwort eines Administrators.
Ein Profil, das für ein Benutzerkonto installiert ist, gilt nur für dieses Konto.

### Unter Windows {#on-windows}

Kopiere `Infinitary.admx` nach `C:\Windows\PolicyDefinitions` und `Infinitary.adml` nach `C:\Windows\PolicyDefinitions\en-US` oder in den zentralen Speicher deiner Domäne.
Die Richtlinien erscheinen dann unter **Administrative Vorlagen** → **Infinitary**, sowohl unter Computerkonfiguration als auch unter Benutzerkonfiguration.
**Aktiviert** schreibt den Wert `1`, der seinen Teil ausschaltet, und **Deaktiviert** schreibt `0`, der nichts ausschaltet.
**Limit the crew's approval modes** nimmt die erlaubten Modi, einen pro Zeile, **Automatic review rules** nimmt die Regeln jeder Liste, eine pro Zeile, und **Run your organization's hooks** nimmt die Hooks als JSON-Text in einer Zeile, wie seine Erklärung zeigt.
Ohne die Vorlagen setzt du jeden Schalter selbst als `REG_DWORD` mit `1` unter einem der beiden Richtlinienschlüssel, `allowedApprovalModes` als `REG_MULTI_SZ` aus Modi, `autoReview` als Unterschlüssel, der für jede Liste einen `REG_MULTI_SZ` aus Regeln enthält, benannt nach der Liste, und `hooks` als `REG_SZ` mit dem JSON-Text der Hooks.

### Unter Linux oder als Datei auf jedem Computer {#on-linux-or-as-a-file-on-any-computer}

Leg `managed-policy.json` in den Ordner für das System des Computers, unter Linux etwa so:

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

Die Datei ist ein JSON-Objekt aus den Schlüsseln oben: jeder Schalter `true` oder `false`, `allowedApprovalModes` ein Array aus Modi, `autoReview` ein Objekt aus den vier Listen, jede ein Array aus Regeln, und `hooks` ein Objekt aus Ereignissen, wie die Einstellungen von Claude Code es schreiben.
Halte den Ordner und seine Dateien nur für Administratoren beschreibbar, denn wer eine Richtliniendatei löschen kann, kann sie aufheben.
Unter Windows legst du `C:\ProgramData\Infinitary` selbst an und gibst Standardbenutzern nur Lesezugriff, da sonst jedes Konto diesen Ordner anlegen und besitzen kann, was darin liegt.

## Der strengste Wert gewinnt {#the-strictest-value-wins}

Wenn mehr als ein Ort einen Schlüssel setzt, gewinnt der strengste Wert: Ein Teil ist aus, wenn irgendein Ort ihn ausschaltet.
Ein Ort, der einen Schlüssel auf `false` setzt, schaltet nie wieder ein, was ein anderer Ort ausgeschaltet hat, also lässt sich eine Einstellung nur aufheben, indem du sie an jedem Ort löschst, der sie setzt.
Bei `allowedApprovalModes` bleibt ein Modus nur erlaubt, wenn jeder Ort, der den Schlüssel setzt, ihn aufführt, `autoReview` vereint die Regeln aller Orte, und `hooks` vereint die Hooks aller Orte.

Ein Ort, der eine Richtlinie enthält, aber nicht vollständig gelesen werden kann, etwa eine Datei, die kein gültiges JSON ist, oder ein Wert vom falschen Typ, zählt so, als würde er jeden Teil ausschalten, und erlaubt nur **Vorher fragen**.
Die Einstellungen nennen ihn, damit du siehst, welchen Ort du korrigieren musst.

## Die Richtlinie von deiner eigenen Adresse bereitstellen {#serve-the-policy-from-your-own-address}

Statt jedes Mal ein neues Profil oder eine neue Datei zu verteilen, kannst du die Richtlinie von einer eigenen HTTPS-Adresse bereitstellen, signiert mit einem Schlüssel, den nur du besitzt.
Ein Ort auf dem Computer nennt die Adresse mit drei Schlüsseln:

| Schlüssel | Enthält |
| --- | --- |
| `policyAddress` | Die Adresse, nur `https`, ohne Benutzernamen oder Passwort darin. |
| `policyKeys` | Einen bis vier öffentliche Ed25519-Schlüssel in Base64, die die Richtlinie signieren dürfen. |
| `policyRefreshMinutes` | Wie oft die Adresse erneut gelesen wird, von 15 bis 1440 Minuten; 60, wenn weggelassen. |

Jedes Beispiel enthält sie: Lösche im Mac-Profil die beiden Zeilen des Kommentars um sie herum; aktiviere unter Windows **Read the policy from an address**; füge bei Dateien `policy-address.json` zu `managed-policy.d` hinzu.
Unter Windows liest **Deaktiviert** oder **Nicht konfiguriert** keine Adresse, und jede andere Richtlinie, die du setzt, gilt weiter.
Ersetze die Adresse und den Schlüssel des Beispiels durch deine eigenen, denn niemand besitzt die private Hälfte des Beispielschlüssels, und seine Richtlinie gilt nie.

### Was die Adresse antwortet {#what-the-address-answers}

Die Adresse antwortet mit einem JSON-Objekt aus zwei Base64-Werten: `policy`, den genauen Bytes der Richtlinie, und `signature`, der Ed25519-Signatur dieser Bytes.
Die Richtlinie ist ein JSON-Objekt mit `serial`, einer ganzen Zahl, die nie kleiner wird, einer optionalen Zeit `expires` und beliebigen Schlüsseln von oben:

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

So erzeugst du mit OpenSSL 3 einen Schlüssel und signierst eine Richtlinie:

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

Stelle `answer.json` unter der Adresse bereit und halte den Signaturschlüssel von den Computern fern, die du verwaltest.
Lege einen zweiten Schlüssel fest, um ohne Lücke zu einem neuen zu wechseln.

### Wie jeder Computer sie liest {#how-each-computer-reads-it}

Jeder Computer liest die Adresse, wenn Infinitary startet, und danach alle `policyRefreshMinutes`, ohne dass die Anfrage etwas enthält, das den Computer oder die Person nennt.
Er verbindet sich direkt, ohne Proxy, und folgt keiner Weiterleitung.
Er wendet eine Kopie nur an, wenn ein festgelegter Schlüssel ihre Signatur bestätigt, ihre Seriennummer nicht niedriger ist als die zuletzt angewendete und sie nicht abgelaufen ist, und er behält die letzte gültige Kopie, die auch gilt, solange die Adresse nicht erreichbar ist, bis zu ihrem `expires`.
Vor der ersten gültigen Kopie und wenn eine Antwort falsch signiert, älter oder abgelaufen ist, gilt die Adresse als nicht lesbar, was jeden Teil ausschaltet.

Um schrittweise auszurollen, gib jeder Gruppe von Computern ein Profil oder eine Datei, die ihre eigene Adresse nennt.

## Was Personen auf einem verwalteten Computer sehen {#what-people-see-on-a-managed-computer}

Einstellungen → **Allgemein** zeigt **Von deiner Organisation festgelegt**, nur auf einem Computer, den du verwaltest, mit einer Zeile für jeden Schlüssel, den du setzt, und dem Ort, von dem er kommt.
Dort lässt sich in der App nichts ändern.
Ein Ort, der nicht gelesen werden kann, und Schlüssel oder Werte, die diese Version nicht kennt, bekommen jeweils eine eigene Zeile.

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="Die Einstellungen auf „Allgemein“, mit „Von deiner Organisation festgelegt“ zwischen „Infinitary zurücksetzen“ und „Teilen“: „Aufgabenbrowser“ und „Verbindungen von anderen Geräten“ stehen beide auf „Aus“, aus dem Konfigurationsprofil." width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="Die Einstellungen auf „Allgemein“, mit „Von deiner Organisation festgelegt“ zwischen „Infinitary zurücksetzen“ und „Teilen“: „Aufgabenbrowser“ und „Verbindungen von anderen Geräten“ stehen beide auf „Aus“, aus dem Konfigurationsprofil." width="984" height="492" />

- Ist der Browser der Crew aus, hat eine Aufgabe keinen Tab **Browser**, und ein Crewmitglied, das nach einem Browser fragt, erfährt, dass deine Organisation ihn ausgeschaltet hat.
  Website-Anmeldungen von früher bleiben in den Einstellungen aufgelistet, und **Entfernen** wird weiter angeboten.
- Ist der Fernzugriff aus, sagt Einstellungen → **Geräte**, dass deine Organisation ihn ausgeschaltet hat, und bietet keine Möglichkeit zum Koppeln.
  Gekoppelte Geräte bleiben aufgelistet und verbinden sich wieder, sobald die Richtlinie aufgehoben ist, ohne erneutes Koppeln.
  Das iPhone oder iPad der Person zeigt diesen Computer als außer Reichweite.
- Sind nur einige Arten von Fernverbindungen erlaubt, nennt Einstellungen → **Geräte** die Arten, die deine Organisation erlaubt, und bietet nur an, diese hinzuzufügen.
  Der Schalter **Kann deinen ersten Offizier steuern** oder **Kann Arbeit übernehmen** eines gekoppelten Computers steht auf aus, wenn seine Art ausgelassen ist, mit deiner Organisation als Grund.
- Ist die Diagnose aus, zeigt ihre Zeile in Einstellungen → **Allgemein** statt des Schalters **Aus**, mit dem Ort, der es festlegt.
- Sind die Nutzungsberichte aus, zeigt ihre Zeile in Einstellungen → **Intelligenz** auf dieselbe Weise **Aus** und bietet für eine bereits gespeicherte Verbindung nur **Entfernen** an.
- Ist eine Zustimmung erforderlich, nennt ihre Zeile die Regel, und jede geltende Zustimmung steht in der Liste, mit **Jede Zustimmung beenden** daneben.
- Sind die Genehmigungsmodi begrenzt, bietet **Crew-Aktionen** in Einstellungen → **Allgemein** jeden Modus an, lässt die Person aber nur einen erlaubten wählen und sagt, unter welchem Modus die Crew arbeitet, wenn ihre Wahl nicht erlaubt ist.
  **Von deiner Organisation festgelegt** listet die erlaubten Modi und wie viele Regeln jede Review-Liste enthält.
- Sind Hooks festgelegt, listet **Hooks** in Einstellungen → **Allgemein** die Hooks deiner Organisation unter **Von deiner Organisation festgelegt**, schreibgeschützt, jeden mit seinem Befehl, seinem Zeitlimit, dem Ort, von dem er kommt, und ob er läuft.
  Sind nur die Hooks deiner Organisation erlaubt, zeigt **Hooks** **Aus** mit dem Ort, der es festlegt, und die eigenen Hooks der Person lassen sich weder einschalten noch ändern.

Siehe [Einstellungen](/de/settings/#general) für den Rest von Allgemein und [Was deinen Computer verlässt](/de/what-leaves-your-computer/) dafür, was jeder Teil sendet.

## Was die Schalter auslassen {#what-the-switches-leave-out}

- Die Shell eines Crewmitglieds kann weiterhin einen Befehl ausführen, der den Standardbrowser der Person öffnet, etwa `open` auf einem Mac oder `xdg-open` unter Linux.
- Claudes eigene Werkzeuge zum Abrufen und Durchsuchen des Webs und jeder Netzwerkbefehl, den die Shell eines Crewmitglieds ausführt, funktionieren weiter, wenn der Browser der Crew aus ist.
- Links und Anmeldungen, die die Person öffnet, öffnen sich weiter in ihrem Standardbrowser.
- Die App für iPhone und iPad liest keine eigene Richtlinie: Sie zeigt einen Computer, dessen Fernzugriff aus ist, als außer Reichweite, ohne die Richtlinie zu nennen.
- Ist der Fernzugriff aus, erreicht der Computer weiterhin die KI-Anbieter, die du nutzt, und die Hosts, auf denen Projekte liegen, und sucht weiterhin nach Updates.

## Nutzung, Fehler und ein Audit-Protokoll an deinen Collector senden {#send-usage-errors-and-an-audit-log-to-your-collector}

Infinitary sendet dem OpenTelemetry-Collector deiner Organisation, was du brauchst, um es auf vielen Computern zu betreiben: die Nutzung jedes KI-Anbieters, Fehler, einen Heartbeat und ein Audit-Protokoll dessen, was die Crew außerhalb der Projekte der Person getan hat.
Es hat dafür keine eigene Einstellung: Es liest die Berichtseinrichtung in den verwalteten Einstellungen von Claude Code, der Datei, mit der ein Administrator bereits die eigenen Berichte von Claude Code sammelt.
Es liest diese Datei selbst, sodass auch ein Computer berichtet, auf dem niemand Claude Code nutzt oder sich dort anmeldet.
Nichts in den eigenen Einstellungen der Person setzt sie außer Kraft, und die Person kann sie in der App nicht entfernen.

Jeder Computer liest seine eigenen verwalteten Einstellungen und sendet seine eigenen Fehler, seinen Heartbeat und seine Audit-Ereignisse.
Der Computer, auf dem der erste Offizier lebt, sendet die Nutzung jeder Aufgabe, auch der Aufgaben, die er auf den anderen Computern der Person ausführt.
Einstellungen → **Allgemein** nennt den Host deines Collectors unter **Von deiner Organisation festgelegt**.

### Die Datei mit den verwalteten Einstellungen {#the-managed-settings-file}

Lege die Datei auf jedem System dort ab, wo Claude Code seine verwalteten Einstellungen liest:

| Computer | Ort |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

Infinitary liest dieselben Einstellungen, wenn dein Geräteverwaltungsdienst sie auf einem anderen Weg liefert, den Claude Code liest, etwa als Mac-Profil für `com.anthropic.claudecode` oder über die Windows-Registry.
Lade ein Beispiel herunter, um damit anzufangen:

- [Verwaltete Einstellungen für einen Mac oder Linux](/policy/claude-code/managed-settings.json) (`claude-code/managed-settings.json`)
- [Verwaltete Einstellungen für Windows](/policy/claude-code/windows/managed-settings.json) (`claude-code/windows/managed-settings.json`)

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.example.com:4318",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_RESOURCE_ATTRIBUTES": "department=engineering"
  },
  "otelHeadersHelper": "/usr/local/bin/otel-headers"
}
```

| Schlüssel | Was er tut |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` schaltet die Berichte ein. |
| `OTEL_METRICS_EXPORTER` | `otlp` sendet Nutzungszahlen und den Heartbeat. |
| `OTEL_LOGS_EXPORTER` | `otlp` sendet den Eintrag jedes KI-Aufrufs, Fehler und das Audit-Protokoll. Ohne ihn werden keine Fehler und keine Audit-Ereignisse gesendet. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, `http/json` oder `grpc`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Die Adresse deines Collectors. Der eigene Schlüssel jedes Signals, etwa `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, funktioniert auch. |
| `OTEL_LOG_TOOL_DETAILS` | `1` fügt dem Audit-Protokoll ganze Adressen, Befehle und Eingaben an Integrationen hinzu und den Fehlern ihre Fehlermeldungen. Lass ihn weg, um nur Websites und Namen zu senden. |
| `OTEL_RESOURCE_ATTRIBUTES` | Eigene Bezeichnungen, etwa ein Team, auf jedem Eintrag. |
| `otelHeadersHelper` | Ein Befehl, der die Header ausgibt, die dein Collector verlangt, etwa ein Token. |

Der eigene Client von Claude Code liest dieselbe Datei und sendet seine eigenen Berichte, sodass die Arbeit jedes Anbieters unter denselben Namen ankommt.
Eine Datei mit verwalteten Einstellungen, die `policyHelper` nutzt, sendet nichts von Infinitary, da Infinitary nie erfährt, was dieser Helfer entscheidet.

### Das Token des Collectors aus der Datei heraushalten {#keep-the-collectors-token-out-of-the-file}

Die Datei mit den verwalteten Einstellungen muss für jedes Konto lesbar sein, das den Computer nutzt, deshalb kann ein Token, das darin steht, etwa in `OTEL_EXPORTER_OTLP_HEADERS`, von jedem lokalen Konto gelesen werden.
Nutze stattdessen `otelHeadersHelper`: einen Befehl, der ein JSON-Objekt mit Headern ausgibt, etwa `{"Authorization": "Bearer …"}`.
Infinitary führt ihn so aus wie Claude Code, beim ersten Senden und danach alle 29 Minuten erneut, sodass er ein kurzlebiges Token ausgeben kann.
Lass den Befehl sein Token von einem Ort holen, den nur die richtigen Konten lesen können, etwa von deinem Geräteverwaltungsdienst oder dem eigenen Zertifikat des Computers, statt aus einer Datei, die jedes Konto lesen kann.
Claude Code nutzt die Header des Befehls nur über `http/protobuf` und `http/json`, behalte also das Protokoll der Beispiele bei, wenn du einen solchen Befehl nutzt.

### Was ankommt {#what-arrives}

Jeder Eintrag trägt `infinitary.computer` (`home` für den Computer, auf dem der erste Offizier lebt, `work` für einen, der seine Aufgaben ausführt), den Namen des Computers als `host.name`, das Konto, unter dem Infinitary läuft, als `user.name` und, wo es eine gibt, die E-Mail-Adresse, mit der die Person bei Claude Code angemeldet ist, als `user.email`.

- **Nutzung**: die Metriken `claude_code.cost.usage` und `claude_code.token.usage` und ein Protokolleintrag `claude_code.api_request` für jeden KI-Aufruf, jeweils mit seinem `provider`, so wie Claude Code seine eigenen benennt.
- **Fehler**: ein Protokolleintrag `infinitary.error` für jeden gescheiterten Schritt des ersten Offiziers oder eines Crewmitglieds, jede Aufgabe, die gescheitert endet, und jeden Absturz der eigenen Prozesse von Infinitary, mit `error.source`, `error.kind`, der Rolle, dem Anbieter und dem Modell.
  Ist `OTEL_LOG_TOOL_DETAILS` an, kommt die `message` des Fehlers hinzu, mit verborgenen Schlüsseln und nach 1.000 Zeichen abgeschnitten.
- **Heartbeat**: die Metrik `infinitary.heartbeat` alle 5 Minuten und `infinitary.report.waiting` („Einen Computer bemerken, der nicht mehr berichtet“ unten).
- **Audit-Ereignisse**: die unten genannten Protokolleinträge.

### Die Audit-Ereignisse {#the-audit-events}

Jedes Audit-Ereignis ist ein Protokolleintrag, dessen Inhalt sein Name ist, wie bei den eigenen Ereignissen von Claude Code, mit `event.name` und `event.timestamp`.
Jedes trägt außerdem:

| Feld | Enthält |
| --- | --- |
| `infinitary.audit.id` | Eine ID pro Ereignis, dieselbe auf jedem Collector, den es erreicht, sodass eine Wiederholung verworfen werden kann. |
| `infinitary.task.id`, `infinitary.task.key` | Die Aufgabe, zu der es gehört. |
| `infinitary.role` | `firstmate` oder `crewmate`. |
| `infinitary.harness` | `pi`, `claude` oder `antigravity`. |

Die Ereignisse, ihre eigenen Felder und was `OTEL_LOG_TOOL_DETAILS` jedem hinzufügt:

- `infinitary.browser.page`: jede Seite, die der Browser der Crew geöffnet oder abgelehnt hat.
  Es trägt die Website als `url.domain`, `browser.outcome` (`opened` oder `refused`) und bei einer Ablehnung den Grund als `browser.refusal`.
  Der Schalter fügt die ganze Adresse als `url.full` hinzu.
- `infinitary.browser.download`: jeder Download, einmal an seinem Anfang und einmal an seinem Ende (`download.phase`).
  Es trägt `url.domain`, `file.size`, `download.outcome` (`completed`, `cancelled`, `interrupted` oder `not-saved`) und am Ende eines abgeschlossenen den SHA-256 der Datei als `file.hash.sha256`.
  Der Schalter fügt `url.full` und den Namen der Datei als `file.name` hinzu.
- `infinitary.integration.call`: jeder Aufruf einer Integration.
  Es trägt `integration.kind`, `integration.connection`, `integration.action`, `integration.effect` (`reads`, `changes` oder `sends`), `integration.caller`, das Ja, das ihn erlaubt hat, als `integration.approval` und `integration.outcome` (`ran`, `refused`, `unknown` oder `asked`).
  Der Schalter fügt die Eingabe des Aufrufs als `integration.input` hinzu, nach 2.000 Zeichen abgeschnitten.
- `claude_code.tool_result` mit `tool_name` `Bash`: jeder Shell-Befehl, den der erste Offizier oder ein Crewmitglied angefordert hat, so wie Claude Code seine eigenen sendet.
  Es trägt `tool_use_id`, `success`, `duration_ms`, `tool_parameters` mit dem Namen des Programms als `bash_command` und, wo er bekannt ist, den Exit-Code als `infinitary.shell.exit_code`.
  Der Schalter fügt `tool_parameters` den ganzen Befehl und seine Beschreibung als `full_command` und `description` hinzu, dasselbe als `tool_input`, und den Ordner relativ zum Projekt als `infinitary.shell.folder`; der Befehl wird nach 2.000 Zeichen abgeschnitten.
- `infinitary.shell.job_end`: ein Befehl, der im Hintergrund weiterlief, wenn er endet.
  Es trägt `tool_use_id`, `infinitary.shell.job_id`, `infinitary.shell.exit_code`, `success` und `duration_ms`.

Schlüssel, Tokens und Passwörter, die Infinitary erkennt, werden verborgen, bevor etwas abgeschnitten wird, und Benutzername und Passwort einer Adresse werden entfernt.
Eine Sitzung mit Claude sendet kein `claude_code.tool_result` von Infinitary: Der eigene Client von Claude Code sendet eins für jeden seiner Befehle, nach demselben `OTEL_LOG_TOOL_DETAILS`.

### Audit-Ereignisse an dein SIEM weiterleiten {#forward-audit-events-to-your-siem}

Dein Collector kann die Audit-Ereignisse anhand ihrer Namen an dein SIEM senden und alles andere an dein Observability-Backend.
Dieses [Beispiel für den OpenTelemetry Collector](/policy/otel-collector.yaml) (`otel-collector.yaml`), für die Contrib-Distribution des Collectors, tut das:

```yaml
processors:
  filter/audit-events:
    error_mode: ignore
    logs:
      log_record:
        - >-
          not (body == "infinitary.browser.page"
          or body == "infinitary.browser.download"
          or body == "infinitary.integration.call"
          or body == "claude_code.tool_result"
          or body == "infinitary.shell.job_end")

service:
  pipelines:
    logs/siem:
      receivers: [otlp]
      processors: [filter/audit-events, batch]
      exporters: [otlphttp/siem]
```

Der Filter lässt in der Pipeline des SIEM nur die Audit-Ereignisse durch, während die anderen Pipelines weiterhin jeden Eintrag bekommen.
`claude_code.tool_result` trägt auch die anderen Werkzeuge, die der eigene Client von Claude Code meldet; um nur Shell-Befehle zu behalten, schreib diese Zeile als `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`.
Ersetze die Adressen des Beispiels durch deine eigenen und setze `SIEM_TOKEN` dort, wo der Collector läuft.

### Einen Computer bemerken, der nicht mehr berichtet {#notice-a-computer-that-stops-reporting}

Jeder Computer sendet `infinitary.heartbeat`, wenn Infinitary startet, und danach alle 5 Minuten, mit `host.name`, `user.name`, der Version als `infinitary.version`, einem Digest der Richtlinie, die er liest, als `infinitary.policy.digest` und den Teilen, die die Richtlinie ausschaltet, als `infinitary.policy.on`.
Lass dich bei einem Computer alarmieren, dessen Heartbeat länger ausbleibt, als ein Computer deiner Erwartung nach schläft oder aus ist, und bei einem Digest, der sich vom Rest seiner Gruppe unterscheidet, denn das zeigt eine Richtlinie, die jemand geändert oder entfernt hat.

Ist dein Collector nicht erreichbar, behält Infinitary, was es senden würde, bis zu 7 Tage oder 100 MB auf dem Computer, sendet es, sobald der Collector antwortet, und sendet danach ein `infinitary.error` mit `error.kind` `report_dropped`, das alles zählt, was es verwerfen musste.
`infinitary.report.waiting` zählt die wartenden Stapel, sodass eine Lücke mit anschließendem Schwall einen Ausfall bedeutet und keinen Computer, der verstummt ist.
Nach einer Minute gescheiterter Sendungen sagt Einstellungen → **Nutzung** der Person, dass Berichte deinen Collector nicht erreichen.

### Was das Audit-Protokoll auslässt {#what-the-audit-log-leaves-out}

- Die eigenen Kindprozesse eines Befehls, etwa was ein Skript startet: Das Protokoll verzeichnet jeden Befehl, den der erste Offizier oder ein Crewmitglied angefordert hat.
- Alles, was die Person tut, während sie den Browser der Crew übernommen hat, etwa sich bei einer Website anmelden.
- Nachrichten, Antworten und Titel von Aufgaben. Der eigene Client von Claude Code folgt wie gewohnt `OTEL_LOG_USER_PROMPTS`.
- Ein Computer, dessen verwaltete Einstellungen `policyHelper` nutzen, und einer, dessen verwaltete Einstellungen keine Protokolle senden.
- Ein Frame innerhalb einer Seite und ein Wechsel zu `about:blank`.
- Ein Integrationsaufruf, der abgelehnt wurde, bevor er geprüft wurde, etwa einer für eine Verbindung, die es nicht gibt.
- Das Ende eines Hintergrundbefehls, der gestoppt wurde, als seine Aufgabe endete.
- Nutzungen von Geheimnissen und Zusammenführungen: Geheimnisse führt einen eigenen Verlauf der Nutzungen.

## Infinitary ist seine eigene Laufumgebung {#infinitary-is-its-own-harness}

Infinitary ist die Laufumgebung, in der sein erster Offizier und seine Crew arbeiten.
Es führt Modelle über andere Programme aus – Pi innerhalb von Infinitary sowie die Programme Claude Code und Antigravity, die die Person installiert hat –, überlässt die Crew aber nicht der eigenen Richtlinie jedes Programms.
Du legst die Regeln der Crew an einem Ort fest, in der Richtlinie auf dieser Seite, und dieselben Regeln gelten, egal auf welchem Modell oder bei welchem Anbieter eine Aufgabe läuft.

### Eine Richtlinie von Claude Code oder Codex übernehmen {#carry-over-a-claude-code-or-codex-policy}

Jede Einstellung unten steht für die Einstellung von Claude Code oder Codex daneben, sodass sich eine bestehende Richtlinie hier neu schreiben lässt.

- **Wo du die Regeln festlegst**
  - Infinitary: die Richtlinie dieser Seite, als Mac-Konfigurationsprofil, Windows-Gruppenrichtlinie, Richtliniendatei oder Richtlinienadresse.
  - Claude Code: verwaltete Einstellungen, als `managed-settings.json`, Profil der Geräteverwaltung, Windows-Registrierung oder vom Server verwaltete Einstellungen.
  - Codex: `requirements.toml` und verwaltete Konfiguration.
- **Wie Orte zusammenwirken**
  - Infinitary: Der strengste Wert aller Orte gewinnt, und ein Ort, der nicht gelesen werden kann, zählt als der strengste.
  - Claude Code: Die verwaltete Ebene steht über jeder anderen Ebene der Einstellungen.
  - Codex: Anforderungen begrenzen, was die Konfiguration wählen darf.
- **Welche Genehmigungsmodi erlaubt sind**
  - Infinitary: `allowedApprovalModes`.
  - Claude Code: `permissions.disableBypassPermissionsMode` und `permissions.disableAutoMode`.
  - Codex: `allowed_approval_policies` und `allowed_approvals_reviewers`.
- **Wann die Crew eine Person fragt**
  - Infinitary: **Crew-Aktionen**, eines von **Voller Zugriff**, **Automatisches Review** und **Vorher fragen**, eine Karte für alles Heikle oder Kostspielige und der Klick einer Person für jedes Zusammenführen.
  - Claude Code: Berechtigungsmodi (`defaultMode`) und `ask`-Regeln.
  - Codex: `approval_policy`.
- **Die Regeln des automatischen Reviewers**
  - Infinitary: `autoReview`.
  - Claude Code: `autoMode`, mit denselben vier Listen.
  - Codex: `guardian_policy_config` von Auto-Review.
- **Jede Aktion, die ein Crewmitglied ausführt**
  - Infinitary: eine Prüfung vor jeder Aktion auf jedem Modell, bei der Lesen und Bearbeiten innerhalb der eigenen Projektkopie des Crewmitglieds laufen und der Genehmigungsmodus über den Rest entscheidet.
  - Claude Code: `PreToolUse`-Hooks und Berechtigungsregeln (`permissions.allow`, `ask` und `deny`).
  - Codex: die Genehmigungsrichtlinie und die Sandbox.
- **Hooks, die jede Aktion prüfen**
  - Infinitary: `hooks`, in der Form von Claude Code, und `allowManagedHooksOnly`, auf jedem Modell.
  - Claude Code: `hooks` und `allowManagedHooksOnly` in den verwalteten Einstellungen.
  - Codex: keine Entsprechung.
- **Was die Crew anfassen darf**
  - Infinitary: Jedes Crewmitglied arbeitet in seiner eigenen Kopie des Projekts, und Infinitary hat keine eigene Sandbox.
  - Claude Code: `sandbox` und Berechtigungsregeln.
  - Codex: `allowed_permission_profiles` oder `allowed_sandbox_modes`.
- **Welche externen Werkzeuge erreicht werden**
  - Infinitary: Integrationen, jede Aktion immer erlaubt, für eine Aufgabe, einmal oder jedes Mal erfragt.
  - Claude Code: `allowedMcpServers` und `deniedMcpServers`.
  - Codex: `mcp_servers`.
- **Der Browser der Crew und Verbindungen von anderen Geräten**
  - Infinitary: `disableBrowser` und `disableRemoteAccess`.
  - Claude Code und Codex: keine Entsprechung.
- **Welches Modell läuft**
  - Infinitary: die Konten, die die Person verbindet, und die Modelle, die Infinitary unter ihnen wählt.
  - Claude Code: `model` und `availableModels`.
  - Codex: `model`.
- **Nutzungsaufzeichnungen für deine Firma**
  - Infinitary: Eine Berichtseinrichtung von Claude Code in den verwalteten Einstellungen berichtet weiter, und `disableUsageConnection` schaltet die eigenen Berichte der Person aus.
  - Claude Code: `env`-Berichtsschlüssel und `otelHeadersHelper`.
  - Codex: `otel`.

Die Anforderungen von Codex werden nicht gelesen: Ein Codex-Modell läuft innerhalb von Infinitary über Pi, wo die Richtlinie dieser Seite die einzige ist.
Schreib eine bestehende Codex-Richtlinie hier neu; bis du das tust, folgt ein Codex-Modell nur der Richtlinie dieser Seite.

### Was Claude Code und Antigravity weiter durchsetzen {#what-claude-code-and-antigravity-still-enforce}

Zwei der Programme, über die Infinitary Modelle ausführt, sind vollständige Programme mit einer eigenen Firmenrichtlinie, die sie in jeder Sitzung durchsetzen, egal was Infinitary verlangt.
Ein Modell in einem der beiden unterliegt zwei Richtlinien, der dieser Seite und der seines Programms; ein Modell über Pi unterliegt nur der dieser Seite.

- **Claude Code** liest seine verwalteten Einstellungen in jeder Sitzung: seine `deny`- und `ask`-Regeln, seine Hooks, seine Sandbox, seine Listen von MCP-Servern, die `autoMode`-Regeln seines Auto-Modus und die Berechtigungsmodi, die es akzeptiert.
  Infinitary verlangt von ihm nur einen Modus, den diese Einstellungen erlauben: das Umgehen von Berechtigungen, wenn es erlaubt ist, sonst den Auto-Modus, sonst den Modus, der vorher fragt, in dem jede Aktion außer einem Lesen oder einer Bearbeitung innerhalb der eigenen Projektkopie des Crewmitglieds auf das Ja der Person auf einer Karte wartet.
  Vom Server verwaltete Einstellungen können Claude Code erst nach dem Start erreichen: Schalten sie das Umgehen von Berechtigungen aus, wechselt das Claude Code eines Crewmitglieds in den Modus, den sie erlauben, und das Crewmitglied arbeitet weiter.
  Eine Aktion, die Claude Code für eine Person zurückhält, wird erst nach dem Ja der Person auf einer Karte ausgeführt.
  Erzwingt deine Claude-Code-Richtlinie den Auto-Modus, entscheidet Claudes eigener Reviewer über jede Aktion, wobei ihm deine `autoReview`-Regeln als seine Einstellung `autoMode` übergeben werden, und der Reviewer von Infinitary wird nicht zusätzlich gefragt, sodass sich nie zwei Reviews stapeln.
  Einstellungen → **Allgemein** nennt eine Claude-Code-Richtlinie, die das Umgehen von Berechtigungen ausschaltet, und sagt, in welchem Modus Claude-Crewmitglieder arbeiten.
- **Antigravity** führt seine eigene Agentenschleife unter dem Google-Konto der Person und den Bedingungen von Google aus.
  Es fragt Infinitary vor jeder Aktion, und Infinitary beantwortet jede über dieselbe Prüfung wie bei jedem anderen Modell, mit seinem eigenen Reviewer unter **Automatisches Review**.
  Eine Aktion, die Antigravity von sich aus ablehnt, bleibt abgelehnt.

Infinitary lockert nie die Richtlinie eines der beiden Programme: Es übergibt keine Einstellung, die sie schwächt, und führt eine abgelehnte Aktion nie auf anderem Weg aus.
