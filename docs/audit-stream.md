# The audit stream

An organization that runs Infinitary on many computers sees what the crew did outside the person's projects: each page the crew's browser opened or was refused, each file it downloaded, each integration call, and each shell command the first mate or a crewmate asked for.
The events go to the collector an administrator's managed Claude Code setup names, beside the organization's errors and heartbeat (`docs/usage-report.md`, "Errors, the heartbeat and kept batches"), and only where that setup exports logs: there is no policy key of its own, and a setup without logs gets none.
The collector forwards them to the organization's SIEM by event name.

| Piece | Where |
| --- | --- |
| The event, as the computer it happened on heard it | `auditEventSchema`, `auditBodySchema` (`src/shared/auditEvents.ts`) |
| The sender: kept on disk and sent with the errors | `OrgTelemetry.audit`, `OrgTelemetry.auditFrom` (`src/core/usageReport/orgTelemetry.ts`) |
| The log records and what of an event leaves | `orgAuditBodies`, `auditSite`, `auditAddress`, `auditInput` (`src/core/usageReport/auditFormats.ts`) |
| A page and a download, on every engine | `TaskBrowsers`' page policy and `onDownload` (`src/core/browser/taskBrowsers.ts`), `auditDownload` (`src/core/browser/browserAudit.ts`), a refused open in `CrewmateCommands` (`src/core/browser/crewmateCommands.ts`) |
| An integration call | `IntegrationsService.call` and `sendTaken` (`src/core/integrations/service.ts`), `callAudit` (`src/core/integrations/callAudit.ts`) |
| A shell command, on every harness | `ShellCalls` (`src/core/session/shellCalls.ts`), fed by the Pi session's tool events and bash runner (`src/core/pi/session.ts`) and the Antigravity session's execute calls (`src/core/antigravity/antigravitySession.ts`), heard through `ModelSession.shellCommands`; a background job's end from `JobManager.run`'s `jobEnded` (`src/core/jobs/jobManager.ts`) |
| From a computer that runs work to the home | `ComputerBrowsers` (`src/core/helper/browsers.ts`), `inf:work:browser-event`'s `audit` kind (`src/shared/work.ts`, `src/shared/contract-changes/audit-events.md`), `PlacedBrowsers.heardEvent` (`src/core/placed/placedBrowsers.ts`) |

## The events

Each event is a log record in Claude Code's event shape: a body naming it (`infinitary.browser.page`), `event.name` without the prefix, and `event.timestamp`.

- `infinitary.browser.page`: each top-level page the crew's browser opened or was refused, heard where `TaskBrowsers` decides whether a page may load, so the built-in engine and Google Chrome alike, a redirect's every hop included.
  A frame inside a page is not a page.
  A page's own move to a `blob:` address is heard once on the built-in engine, which asks its policy about it; a move to `about:blank` reaches no check on either engine and is not sent, and Google Chrome loads every such move without a request and sends none of them.
  A crewmate's open the browser refuses before any page loads, such as a `file:` address, is a refused page too.
  It carries `browser.outcome` (`opened` or `refused`) and, for a refusal, `browser.refusal`, the browser policy's reason (`RequestDecision.kind`, or `kept-profile` for a site its task may not use in the kept profile, or the open check's own).
- `infinitary.browser.download`: each download, once at its start and once at its end (`download.phase`), with its size (`file.size`) and, at the end of one that completed, the saved file's SHA-256 (`file.hash.sha256`), read from the evidence folder after the file is whole, so the end may arrive after later pages.
  `download.outcome` is `completed`, `cancelled`, `interrupted`, or `not-saved` where the evidence folder could not take it.
- `infinitary.integration.call`: each call that reached a rule's decision, with the integration's kind, the connection's name, the action and its effect (`reads`, `changes` or `sends`), the caller (`task`, `firstmate` or `panel`), the yes that let it run (`integration.approval`) and how it ended (`integration.outcome`: `ran`, `refused`, `unknown` or `asked`).
  The approval is `always` (Always allowed), `place-asks` (a place that asks the captain itself), `place` (a place's Always allow here), `task` (allowed for the rest of the task), `job` (a call an inside job placed), `reader` (an unsafe data reader's rule), `captain-once`, `captain-task` or `captain-always` (the captain's pick on its card), or `none` where nothing let it run: a call held for the captain's card is `asked`, and one refused for a missing reason is `refused`.
  A call refused before any rule, for an unknown connection, a paused one, an action turned off or an input that does not parse, is not on the stream.
- `claude_code.tool_result` with `tool_name` `Bash`: each shell command the agent asked for, shaped as Claude's own client sends its own ("Shell commands" below).
- `infinitary.shell.job_end`: a background job's exit, after its command.

Every record carries the task's `infinitary.task.id`, its `infinitary.task.key` (the home keeps the task's record, and a computer that runs work has the key from the home's open, `taskKey`), `infinitary.role`, the harness as `infinitary.harness` (`pi`, `claude` or `antigravity`), the Claude sign-in's email as `user.email` where the setup names one, the computer as `infinitary.computer` (`home` or `work`), `host.name`, and the account the app runs under as `user.name`.
`infinitary.audit.id` is one id per event, the same on every collector it reaches, so a collector can drop a repeat.
No record carries a prompt, a reply or a task's title.

## Shell commands

Each command is read from the harness's own view of the call, the arguments the agent's tool call carried, so a person's own shell setup, such as a prefix their shell adds, neither hides nor changes it.
A Pi session hears each `bash` call at its start and its answer, and its bash runner says how the command ended; an Antigravity session hears each `execute` call the program reports or asks leave for, the same call id once, reading the input its `run_command` carries (`CommandLine`, `Cwd` where given and `toolSummary` as the description).
A call id longer than 256 characters, such as one a LiteLLM proxy in front of Vertex AI signs, leaves as its first 128 characters, a colon and the SHA-256 of the whole id, so a command and its job end keep one id.
The record goes once the call's answer reaches the agent, or when the session closes on a call still open, which then goes without a duration and as not successful.
It carries `tool_use_id`, `success`, `duration_ms` and, on Pi, the exit code as `infinitary.shell.exit_code` where the command ended (a signal leaves it out).
On Pi, `success` is `true` only for a call answered without error whose command exited 0; Antigravity tells the app no exit code, so its records carry none, and its `success` is the program's own word that the call completed rather than failed.
On Pi it also carries, for a command that became a background job (one the agent sent to the background, or still running when the tool stops waiting, `SYNC_CAP_MS` in `src/core/jobs/jobManager.ts`), the job as `infinitary.shell.job_id` and no exit code: the job's own `infinitary.shell.job_end` follows when it exits on its own, with its `exit_code`, `success` and `duration_ms`, a job its crewmate stopped by its id sends one too, and a job stopped by its task's end or the app's quit sends none.

A Claude session sends none: Claude's own client sends each of its commands to the same managed setup as `claude_code.tool_result`, so the app never repeats one, and what that record holds is the client's own choice.

The stream records the commands the agent asked for, not every process they start: a script's own children, a command a program runs for itself and a process a background job starts are not on it.

The command's text rides an in-process listener from the session to the sender (`ModelSession.shellCommands`), never the session's broadcast events, so no window or phone receives it.

## What of an event leaves

The managed setup's `OTEL_LOG_TOOL_DETAILS` decides, as it decides what Claude's own client sends of a tool's details (the client reads it as a plain switch, and with it off sends only an MCP server's and tool's names):
- With it on, a page's or download's whole address goes as `url.full`, and a download's file name as `file.name`, with its sign-in part dropped and the keys `redactObserveText` recognizes hidden, and an integration call's input goes as `integration.input`, JSON with its keys hidden (`redactDeep`), cut at 2,000 characters (`AUDIT_INPUT_MAX`).
- With it off, only the site goes (`url.domain`: a web address's host, or the scheme of an address another app opens) and the integration's names, never a downloaded file's name.
- A shell command goes as Claude's client sends its own: with the switch on, `tool_parameters` holds `bash_command` (the program's name), `full_command` (the whole command with the keys `redactObserveText` recognizes hidden, cut at 2,000 characters, `AUDIT_COMMAND_LEAVES_MAX`) and the call's `description`, `tool_input` the same command and description, and `infinitary.shell.folder` the folder it ran in relative to the working copy (`.` for the copy itself); with it off, `tool_parameters` holds only `bash_command`.

An event keeps at most 8,192 characters of an address and of a command, and 1,024 of a file's name, a command's description or its folder (`AUDIT_URL_MAX`, `AUDIT_COMMAND_MAX`, `AUDIT_FILE_MAX`), since a page may build a whole document into its own address.

## The captain's hold

Nothing the captain does while holding the browser is on the stream (`docs/task-browser.md`, "Taking control"): no page heard while its control is `captain`, and no download that started then, even one that ends after the return.
While the captain waits for a crewmate's running command (`taking`), that command's pages are still the crewmate's.

## On a computer that runs work

The computer where an event happens sends it to its own managed setup with the task's key the home's open named, as it sends its own errors, and crosses it to the home on `inf:work:browser-event` with the computer's name, its account and the logs address it already sent to.
The home sends it to its own managed setup with the task's key and harness from its own record of the task, since the crossing carries the task's id alone, unless that setup's logs address is the one the event was already sent to, so a collector both computers share gets each event once.
A home that predates the stream does not list `audit-events`, and the computer crosses nothing to it; a home that predates shell commands does not list `audit-shell-commands` (`src/shared/contract-changes/audit-shell-commands.md`), and the computer crosses none of them to it, while still sending them to its own setup.
A task's browser hears nothing for the stream, and reads no download back for its hash, while nothing would take the event: on the home, while its setup takes no logs (`auditing`, `auditSender`); on a computer that runs work, while neither its own setup takes logs nor its home lists `audit-events`.
Integration calls happen at the home, which sends them.

## Tests

`auditStream.integration.test.ts` (`src/core/usageReport/`) holds this page against real local collectors and managed settings files: each page, refusal and download with its hash from a crewmate's browser, nothing during the captain's hold, the content switch, a setup without logs, integration calls asked, run under each of the captain's answers, under a task's yes, a place kept, a place that asks itself and Always allow, and a computer that runs work crossing to the home, a shared collector and an older home.
`shellAudit.integration.test.ts` holds "Shell commands" the same way: a real Pi crewmate session on a real Pi runtime and the app's own bash runner, with the switch on and off, a setup without logs, a background job that ends and one its task stopped, an Antigravity session against the program's stand-in, the installed Claude client boxed against a stand-in model whose command reaches the collector once, from its own client, and a computer that runs work crossing to the home, a shared collector and an older home; each checks that no broadcast event carries the command.
`shellCalls.test.ts` runs every order of up to five steps of one call, starts, answers, ends, job ends and the session's close, on the real `ShellCalls`: each command is reported once and its job's end at most once, after it.
`auditFormats.test.ts` checks every event kind and phase against each shape of address, input and command with the switch on and off, and `taskBrowsers.audit.test.ts` every hold phase against every way an event starts.
`tests/e2e/task-browser-audit.spec.ts` drives the built-in engine on the real Electron host to a local collector, and `chromeEngine.integration.test.ts` the installed Google Chrome.
