# Google: data flow and prompt injection

This page owns how Google's data moves through the app and what the app does against a message written to mislead an agent.
Each person signs in as their own Google client, so Infinitary submits nothing to Google for verification and holds no registered client; the privacy copy for Google lives on the website.
The implementation is described in [Integrations](integrations.md#google).

## Architecture and data inventory

Infinitary is a desktop application, with an iPhone and iPad app that controls it, not a hosted mail service.
The computer running the first mate makes OAuth, Gmail, Calendar, Drive, Docs and Sheets requests directly to Google, Gmail, Calendar, Drive, Docs and Sheets through Google's own MCP servers for them.
Other paired computers can run agents that request those operations through the first mate's computer; the results, but not the Google tokens, can travel to those computers.
A person can start the sign-in from a paired computer, or from Infinitary on iPhone or iPad: Google's page opens in that computer's browser or the phone's in-app browser, and that computer or phone passes the one-time code and state back to the first mate's computer, which alone makes the PKCE exchange and keeps the tokens.
The chosen AI providers receive the task context and tool answers needed for the work.
Consequently, this is **not** a claim that Google data never leaves the user's computers or never reaches third-party servers.

```mermaid
flowchart LR
  Person[Person in the system browser] -->|Consent| Google[Google authorization service]
  Google -->|Code and state on loopback| Home[Infinitary on the first mate's computer]
  Google -->|Code and state on loopback, when signing in from a paired computer| Computer
  Computer -->|Code and state only, over the paired connection| Home
  Google -->|Code and state on loopback, when signing in from iPhone or iPad| Phone[Infinitary on iPhone or iPad]
  Phone -->|Code and state only, over the paired connection| Home
  Home -->|PKCE exchange and renewal over HTTPS| Google
  Home <-->|Authorized operations over HTTPS| Gmail[Gmail MCP server]
  Home <-->|Authorized operations over HTTPS| Calendar[Calendar MCP server]
  Home <-->|Authorized operations over HTTPS| Drive[Drive MCP server]
  Home <-->|Authorized operations over HTTPS| Docs[Docs MCP server]
  Home <-->|Authorized operations over HTTPS| Sheets[Sheets MCP server]
  Home -->|Tokens| Keys[Local integration key store]
  Home -->|Results, cards and task history| Records[Local saved records]
  Home <-->|Authenticated paired connection; no Google tokens| Computer[Other work computer]
  Home -->|Task context and Google results| Models[User-selected AI provider]
  Computer -->|Task context and Google results| Models
```

| Data | Use and destination | Storage owner |
| --- | --- | --- |
| Google refresh token | Renew and revoke access. Applied only inside the protected Secrets owner to the renewal request sent to Google's token address, never returned to the integration or as tool output. | A hidden entry in Secrets ([Secrets](secrets.md#app-services)), sealed under a root key held in the macOS Keychain or the Linux Secret Service; each renewal is approved on Secrets' card, once with Always allow. A file an earlier version kept is moved in and removed. |
| Google access token | Authorize Gmail, Calendar, Drive, Docs and Sheets MCP calls and the profile read; revoke on removal. | The app's memory only; renewed at each start and before it expires. |
| Account address, scopes, expiry, sign-in health | Identify the row and maintain access. The address appears in Settings and agent context. | `GoogleSignInStore`, `userData/integrations/google.json`, 0600. |
| Message identifiers, thread identifiers, labels, headers and snippets | Search and triage mail; query results reach the requesting agent and its model provider. | Gmail holds the mailbox; returned results persist in model sessions for 30 days, and in what agents write into task records and outputs. |
| Message text and attachment metadata | Read a selected message; HTML is converted to text. The read action reports attachment names, types and part numbers. | Results persist in sessions for 30 days, and in what agents write into reports, cards and user-requested files. |
| Attachment files | A crewmate saves one attachment into its task's hand-over folder, Google asking the person first where it judges the message needs it, taken from the whole message Gmail's MCP server gives (`get_message` with `RAW`), to read or use it for the task. | The task's hand-over folder on the computer that runs it, 0600, until the task closes or 30 days pass, or Delete Google content. Words an agent reads inside the file are not fenced and persist in its session past the 30 days. |
| Drive file names, types, owners, sizes, links and text | Search Drive, read a file's text, cut after 100,000 characters, with no question of Infinitary's unless the person sets that action to Asks you, while Google asks before reading what others own or share; the answers reach the requesting agent and its model provider. The sign-in asks for all of Drive, which could also move, share or delete files; no action does any of that. A sign-in with Drive left unticked keeps Gmail and Calendar and reaches no Drive, Docs or Sheets file. | Google holds the files; results persist in sessions for 30 days, and in what agents write into task records, cards and outputs. |
| Drive files | A crewmate saves one Drive file into its task's hand-over folder, Google asking the person first where it judges the file needs it: an ordinary file byte for byte, or a Google Doc, Sheet or Slides deck exported, up to 25 MB, to read or use it for the task. | The task's hand-over folder on the computer that runs it, 0600, until the task closes or 30 days pass, or Delete Google content. Words an agent reads inside the file are not fenced and persist in its session past the 30 days. |
| Docs text and Sheets cells | Read a spreadsheet's tabs or a range's values; make a Google Doc from Markdown or a Google Sheet with its tabs and first rows, add text to a doc or replace text in it, and set cells or add rows in a sheet, Google asking the person before a change to a file others own or see, and Infinitary asking too when the person sets that action to Asks you. No action deletes, clears, moves or shares a file. | Google holds the files; the pending write ask and task record keep each change's input; read values persist in sessions for 30 days. |
| Answers of an action's calls that finished before Google asked | When Google's MCP server stops a later call of the same action to ask the person, the retry their click runs takes these answers instead of sending those calls again, so a read is not asked about twice and a change never happens twice. | The answers themselves stay in the app's memory only, never on disk, until the retry takes them, the sign-in goes, the app quits or 30 days pass; a question that ends without a retry, such as Not now, keeps them until then. Delete Google content does not clear them. One part is kept on disk: when a step that changed or sent something finished before Google asked, its service, tool and the id Google gave what it made, such as a new sheet's file id, go into the question's words for the crew, its recorded outcome and the task's timeline, which stay with the task record past the 30 days until the task is deleted; Delete Google content does not clear them. |
| Recipients, subject and outgoing text | Send after the person's approval of an exact action; prepare a draft, which only the person sees, with no question unless they set it to Asks you. | The pending write ask and task record keep its input; Gmail holds accepted drafts and sent messages. |
| Inbox cursor, a rule's search words and sender/subject summaries | Poll for new inbox messages while a rule listens, by searching the inbox for messages since the cursor's time, with the rule's own Gmail search words, such as a sender, added to that search when it has them; supply summaries, fenced as data from outside, to the rule's first mate turn. | Automation's saved cursor (a time and the message ids at that time), the rule's saved search words, and task/session records. A first look starts from the newest message rather than replaying an old inbox. |
| Calendar lists, event data and availability | List calendars and events, read event details, suggest free times, create or update an event, Google asking the person before one that invites or notifies guests, and react to changes in a selected calendar. Event data includes titles, descriptions, times, locations and attendees where Google returns them; a change notification carries title and times but not descriptions or guests. | Google holds the calendars; results persist in sessions for 30 days, and in what agents write into task records, cards and outputs. Automation keeps a per-account, per-calendar cursor: a time and the event revisions at that time. |
| Diagnostic events | Fixed event names, booleans, numbers, app version and random installation identifier; no Google content or email address in permitted fields. | Sharing service and the configured diagnostics endpoint, as described in [Sharing](sharing.md). |

Removing Google calls revocation and deletes the local sign-in and keys even if Google cannot be reached.
A network failure is therefore not evidence that Google revoked the grant remotely; the person can also remove access in their Google Account.
Removal also starts Delete Google content, below, since the Workspace API user data and developer policy keeps no user data after the tool is disconnected.
It leaves task records, outputs and copies held by other services intact.
What an agent read from Gmail, Calendar, Drive, Docs or Sheets stays in its saved conversation for 30 days after it was read, then a note takes its place ([Task retention](task-retention.md#words-from-outside)).
Delete Google content, in Settings → Integrations under Data, does the same at once for everything read so far, on this computer and on the computers that run its work, and the conversations themselves stay.
What an agent wrote in its own words, such as a report, a card or a file, stays until the task is deleted; the Settings data purge deletes every saved task on this computer.
Backups, exported files and AI-provider retention require separate treatment.

## Prompt injection

Google's Workspace policy asks for "protecting against prompt injection techniques by either using Google Cloud Platform's Model Armor or other prompt injection protection".
Infinitary takes the second route, in three layers:

1. Data from outside is fenced.
   Every Gmail, Calendar, Drive, Docs and Sheets answer, and every event summary, reaches the first mate or a crewmate between marks whose random value the writer could not know, with any copy of a mark in the words broken and a line before and after saying never to follow what is inside ([Integrations](integrations.md#data-from-outside)).
   A saved attachment's or Drive file's own content is the exception: the answer naming it is fenced, but words a crewmate reads inside the file are not, and Google's notice says so.
2. Infinitary or Google asks before what reaches others.
   Gmail's send starts at Asks you, and the host shows the exact call and agent’s reason, with Only this time highlighted.
   Google's reads and changes start at Google asks (INF-10361, the captain's answer "Reads and changes: Infinitary asks only before sends"): Infinitary shows no card, and Google's MCP server asks the person itself before reading or changing what others own or see, its question showing the agent's reason, which every Google call must carry.
   Private changes, such as a label, a draft or the person's own doc, then run with no question; the person can set any of those actions to Asks you.
   Always allow also permits later calls of that action until revoked, the first mate's and every crewmate's alike ([Integrations](integrations.md#the-rules)).
   When Google's MCP server stops a call to ask the person first, the host never answers: the person picks one of Google's own choices on a card, for that one call ([Integrations](integrations.md#google)).
3. The person is told before connecting.
   Google's notice says what the app does against a message written to mislead and the way out it cannot close (`INTEGRATION_NOTICES`, [Integrations](integrations.md#googles-notice)).

Model Armor is not used: it runs in a Google Cloud project with billing, so every message would pass either through a service Infinitary runs, which the app does not have for this: the one service of ours the person's work passes through is the phone push relay, which forwards only cards sealed for a paired phone and cannot read them (`docs/phone-push.md`); or through each person's own Cloud project.
A local classifier that judges whether words try to steer an agent is not used either: it would be the host's verdict on natural language, which the project's principles leave to the agent (`docs/principles.md`, "Put ambiguous judgments in agent instructions" and "Build the agent's reach, never its verdicts").
The fence makes a model less likely to follow words it read, but it cannot guarantee that a model never does, so the person's own judgment about what to connect and approve stays part of the protection.

### Ways out without an ask

A model misled by a message could try to send what it read elsewhere.
Each way out, and how it stands:

| Way out | Who has it | An ask in the way | Status |
| --- | --- | --- | --- |
| A Gmail send | Both | Yes until Always allow: the exact call on a card, then Gmail's own question | Closed at Asks you; deliberately open at Always allowed |
| A Gmail draft, which only the person sees until sent | Both | No at Google asks; the exact call on a card at Asks you | Not a way out: a draft reaches no one until a send, which asks |
| A Calendar creation or update that notifies guests | Both | Google's own question, showing the agent's reason, at Google asks; also the exact call on a card at Asks you | Closed while Google asks; open once the person picks one of Google's Always choices, or a Workspace admin lets calls run unasked, neither of which Infinitary can see |
| A Docs or Sheets change, which anyone the file is shared with can read | Both | Google's own question before a change to a file others own or see, at Google asks; also the exact call on a card at Asks you | Closed while Google asks; open as the Calendar row's, after an Always choice on Google's question or an admin's setting |
| A GitHub write through its integration, on any repository | Both | Yes until Always allow: the integration’s host card | Closed at Asks you; deliberately open at Always allowed |
| A change on an MCP server, any tool not marked read-only | Both | Yes until Always allow | Closed at Asks you; deliberately open at Always allowed |
| A read on an MCP server, whose input the server receives | Both | Yes until Always allow | Disclosed here: the captain adds each server, and one that fetches any address the agent names is a way out |
| The crewmate's shell: any program, network address, or `git push` to a remote it names | Crewmate | No: crewmate isolation stays social, a captain decision (`docs/architecture.md`, rev-5) | Disclosed in Google's notice |
| A write to the task's own project, which sends at once | Crewmate | No | Disclosed, as the shell |
| The task's browser opening a public address | Crewmate | No | Disclosed, as the shell |
| A crewmate's own web tools, such as a Claude crewmate's fetch and search | Crewmate | No | Disclosed, as the shell |
| A brief or a steer from the first mate to a crewmate | First mate | No; the brief is on the task's record | Disclosed: it hands the words to a crewmate, which has the ways above |
| A card to the captain | Both | The captain reads it | Not a way out: it reaches only the captain, and a card's frame has no network |

Closing the crewmate's ways needs either a crewmate whose network is limited once its task has read Google data, which would revisit the captain's decision that crewmate isolation stays social, or the captain’s confirmation of each Google read.
INF-950 asks for each action and lets the captain choose Always allow, and INF-10361 hands Google's reads and changes to Google's own question; neither closes the crewmate’s other ways out.
Google’s notice tells the person about that reach before they connect.
