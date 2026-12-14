import { secretName } from "@shared/secretNames";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_CHECKED_WORDS,
  SECRET_ROW_VALUE,
  SECRET_ROWS_WORDS,
  SECRETS_WORDS,
  type SecretsView,
  secretProgramName,
  secretRowField,
} from "@shared/secrets";
import { escapeCardText } from "../orchestrator/cardText";
import type { BrokerFacts } from "./brokers";
import type { ProtectedSecrets } from "./protected";
import type { RecipientFacts } from "./recipient";

type Use = SecretsView["uses"][number];

/**
 * What the use will do, from its checked facts: a program run, or one request a
 * service adapter sends. `program` is the checked executable's path, never the
 * requester's own word for it; `env` is the checked variable each secret goes
 * in as, by reference.
 */
export type SecretRun =
  | (ProgramRun & { env: Readonly<Record<string, string>> })
  | { kind: "service"; label: string; destination: string; operation: string };

/** A program's run as `runWords` names it; which variable gets which secret is not part of its words. */
type ProgramRun = {
  kind: "program";
  program: string;
  argv: readonly string[];
  cwd: string;
  /** The computer that runs work it runs on, by the name the person knows it by; absent here. */
  computer?: string;
  /**
   * Its saved decision follows the project: the run lies inside the asking
   * task's working copy, here or on a computer that runs work, so Always
   * allow covers the same run from any task of that project on any computer
   * (docs/secrets.md, "A decision that follows the project").
   */
  follows?: true;
};

/**
 * Who asks and what runs, beside the use: the task's own title when a task
 * asked. `runner` is the program a task allowance would name: a script's
 * interpreter, or the program itself.
 */
export type SecretAsk = { task: string | null; run: SecretRun; runner?: string };

/** The use's own secrets as prepared, then every other saved one, so the card names each as Settings does (`secretNames.secretName`). */
/**
 * Where a use card's allows can be carried out: `here` with this computer's
 * own confirmation; `elsewhere` only as Only this time or Allow for this
 * task, signed by an enrolled phone, Mac or Windows PC, because this computer
 * cannot confirm the person; `nowhere` when neither can.
 */
export type SecretAllowsWhere = "here" | "elsewhere" | "nowhere";

/**
 * Only this computer's own confirmation saves a decision or a short read
 * allowance; an enrolled phone, Mac or Windows PC signs Only this time and
 * Allow for this task from the card's own actions, so those stay while any
 * device could sign them.
 */
export async function secretAllowsWhere(
  owner: Pick<ProtectedSecrets, "canConfirm" | "approvers">,
): Promise<SecretAllowsWhere> {
  if (await owner.canConfirm()) return "here";
  return owner.approvers().length > 0 ? "elsewhere" : "nowhere";
}

/** The label of each enrolled phone, Mac or Windows PC, which the card names when only they can allow. */
export function secretApprovers(owner: Pick<ProtectedSecrets, "approvers">): string[] {
  return owner.approvers().map((device) => device.label);
}

export type SecretIdentities = readonly { ref: string; label: string; environment: string }[];

/**
 * A program's run as a person reads it: the checked program's path, so a
 * look-alike script shows where it is, then its arguments as named, with a
 * file inside the working folder named from there.
 */
export function runWords(run: ProgramRun | Exclude<SecretRun, ProgramRun>): string {
  if (run.kind === "service") return `${run.label}: ${run.operation}`;
  const [, ...args] = run.argv;
  const folder = `${run.cwd.replace(/\/+$/, "")}/`;
  const shown = args.map((arg) => (arg.startsWith(folder) ? arg.slice(folder.length) : arg));
  return [run.program, ...shown].map(shellWord).join(" ");
}

/**
 * One argument as a shell would read it back: bare when it needs no quotes,
 * otherwise in single quotes, which keep every character as it is, with an
 * inner single quote written '\''.
 */
function shellWord(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

/** A path a Windows computer bound: a drive letter then a separator, or a share's `\\server\`. */
const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/** How many of a fingerprint's characters a person reads; the whole one binds the run. */
const FINGERPRINT_SHOWN = 12;

/**
 * What was checked before the card, one line each (INF-1690's plan, piece 3):
 * the program, its interpreter and each file argument by real path, how each
 * is bound and its fingerprint; the arguments, the working folder, which
 * variable gets which secret, where output goes, and what is not checked.
 */
export function checkedFacts(
  facts: RecipientFacts,
  secrets: readonly { ref: string; label: string; environment?: string }[],
  computer?: string,
): { name: string; value: string }[] {
  const words = SECRET_CHECKED_WORDS;
  const print = (sha256: string) => `${words.fingerprint} ${sha256.slice(0, FINGERPRINT_SHOWN)}`;
  // A Windows path (a drive letter) names a program that runs in place
  // whether or not the person could change it, wherever the card is read.
  const placement = (file: { path: string; copied: boolean }) =>
    file.copied
      ? words.copied
      : WINDOWS_PATH.test(file.path)
        ? words.inPlaceWindows
        : words.inPlace;
  const bound = (file: { path: string; sha256: string; copied: boolean }) =>
    `${file.path} · ${placement(file)} · ${print(file.sha256)}`;
  return [
    ...(computer ? [{ name: words.computer, value: words.computerValue(computer) }] : []),
    { name: words.program, value: bound(facts.executable) },
    ...(facts.interpreter
      ? [
          {
            name: words.interpreter,
            value: `${bound(facts.interpreter)}${facts.interpreter.arg ? ` · ${facts.interpreter.arg}` : ""}`,
          },
        ]
      : []),
    ...facts.inputs.map((input) => ({
      name: words.file,
      value: `${input.path} · ${words.input} · ${print(input.sha256)}`,
    })),
    { name: words.arguments, value: facts.argv.map(shellWord).join(" ") },
    { name: words.folder, value: facts.cwd },
    { name: words.secrets, value: goesIn(facts.env, secrets) },
    { name: words.output, value: words.outputValue },
    { name: words.limit, value: words.limitValue },
  ];
}

/** Which variable gets which secret, each secret by the name Settings shows. */
function goesIn(
  env: Readonly<Record<string, string>>,
  secrets: readonly { ref: string; label: string; environment?: string }[],
): string {
  const named = (ref: string) => {
    const secret = secrets.find((one) => one.ref === ref);
    if (!secret) return ref;
    return secret.environment ? `${secret.label} (${secret.environment})` : secret.label;
  };
  return Object.entries(env)
    .map(([variable, ref]) => `${variable} ${SECRET_CHECKED_WORDS.gets} ${named(ref)}`)
    .join("; ");
}

/**
 * What was checked for a service's request: where it goes, what it asks, and
 * what comes back. A program the service starts and keeps talking to lists
 * what a program run does, each file checked where it is.
 */
export function brokerCheckedFacts(
  facts: BrokerFacts,
  secrets: readonly { ref: string; label: string; environment?: string }[] = [],
): { name: string; value: string }[] {
  const words = SECRET_CHECKED_WORDS;
  const program = facts.program;
  if (program) {
    const print = (sha256: string) => `${words.fingerprint} ${sha256.slice(0, FINGERPRINT_SHOWN)}`;
    const bound = (file: { path: string; sha256: string }) =>
      `${file.path} · ${words.startsInPlace} · ${print(file.sha256)}`;
    return [
      { name: words.program, value: bound(program.executable) },
      ...(program.interpreter
        ? [
            {
              name: words.interpreter,
              value: `${bound(program.interpreter)}${program.interpreter.arg ? ` · ${program.interpreter.arg}` : ""}`,
            },
          ]
        : []),
      ...program.inputs.map((input) => ({
        name: words.file,
        value: `${input.path} · ${words.readInPlace}`,
      })),
      { name: words.arguments, value: program.argv.map(shellWord).join(" ") },
      { name: words.folder, value: program.cwd },
      { name: words.secrets, value: goesIn(facts.secrets, secrets) },
      { name: words.output, value: words.keepsRunningOutput },
      { name: words.limit, value: words.keepsRunningLimit },
    ];
  }
  return [
    { name: words.destination, value: facts.destination },
    { name: words.operation, value: facts.operation },
    { name: words.result, value: facts.result },
    { name: words.read, value: facts.read ? words.readYes : words.readNo },
    {
      name: words.request,
      value: `${words.fingerprint} ${facts.inputDigest.slice(0, FINGERPRINT_SHOWN)}`,
    },
  ];
}

/**
 * The rule a window adds to a use card to leave out the lines for allows it
 * does not offer: the lasting ones but Allow for this task where it signs
 * that too, every lasting one where it allows one use, every one where it
 * allows none. Each outranks the card's own `dl.inf-asks-buttons` rules
 * (0,2,1 and 0,2,2), whatever order the window adds it in.
 */
export function secretAllowLinesHidden(offers: "task" | "once" | "none"): string {
  const hidden =
    offers === "task"
      ? '.secret-request dl.inf-asks-buttons > [data-secret-allow="lasting"]:not([data-secret-task])'
      : offers === "once"
        ? '.secret-request dl.inf-asks-buttons > [data-secret-allow="lasting"]'
        : ".secret-request dl.inf-asks-buttons[aria-label]";
  return `${hidden} { display:none; }`;
}

/**
 * App-authored presentation only (INF-1690's plan, piece 2; INF-4087's rows;
 * INF-7339's answer-in-footer shape): one labelled row per fact - each secret
 * and the variable it goes in as, what runs and where or what is sent and to
 * whom, and the reason in quotes with who wrote it - then every checked fact
 * one click deeper, then one line per allow button, just above the footer,
 * saying how far it reaches, then one muted line on what holds for every yes.
 * The controller still owns the exact offer and every approval. Where only an
 * enrolled phone, Mac or Windows PC can allow, the line names each by its `approvers`
 * label, since this computer cannot. `forTask` adds Allow for this task's
 * line, which this computer's window and an approving device offer.
 */
export function secretApprovalBody(
  use: Use,
  ask: SecretAsk,
  identities: SecretIdentities,
  notice?: string,
  forTask = false,
  confirms: SecretAllowsWhere = "here",
  approvers: readonly string[] = [],
): string {
  const text = escapeCardText;
  const words = SECRET_APPROVAL_CARD_WORDS;
  const run = ask.run;
  const many = use.secrets.length > 1;
  const row = (name: string, value: string, quiet = false, allow?: "once" | "lasting") =>
    `<div${allow ? ` data-secret-allow="${allow}"` : ""}><dt>${text(name)}</dt><dd${quiet ? ' class="secret-request-quiet"' : ""}>${value}</dd></div>`;
  // Each button line says which kind of allow it explains, so a window that
  // offers fewer (a phone, another Mac) can leave the lasting ones out.
  // Allow for this task's line is lasting, which an older window leaves out
  // with the rest, and marked as the one lasting allow a device signs.
  const choice = (label: string, line: string, allow: "once" | "lasting" | "task") =>
    `<div data-secret-allow="${allow === "once" ? "once" : "lasting"}"${allow === "task" ? " data-secret-task" : ""}><dt>${text(label)}</dt><dd>${text(line)}</dd></div>`;
  const variables = (ref: string) =>
    run.kind === "program"
      ? Object.entries(run.env)
          .filter(([, one]) => one === ref)
          .map(([variable]) => `<code>${text(variable)}</code>`)
      : [];
  const secrets = `<ul aria-label="${text(words.listSecrets)}">${use.secrets
    .map((secret) => {
      const as = variables(secret.ref);
      return `<li data-secret-ref="${text(secret.ref)}"><b data-secret-name>${text(secretName(identities, secret.ref))}</b>${as.length ? ` <span class="secret-request-as">${text(words.goesIn)} ${as.join(", ")}</span>` : ""}</li>`;
    })
    .join("")}</ul>`;
  const what =
    run.kind === "program"
      ? row(words.runs, `<code class="secret-request-cmd">${text(runWords(run))}</code>`) +
        (run.computer ? row(words.on, `<b>${text(run.computer)}</b>`) : "")
      : row(words.sends, `<code class="secret-request-cmd">${text(run.destination)}</code>`) +
        row(words.request, text(run.operation));
  const checked = [
    ...use.secrets.map((secret) =>
      row(
        SECRET_CHECKED_WORDS.secret,
        `${text(secretName(identities, secret.ref))} · <code>${text(secret.ref)}</code> · version ${secret.version}`,
      ),
    ),
    // Each check reads as words; a path inside one wraps anywhere.
    ...use.facts.map((fact) => row(fact.name, text(fact.value))),
  ].join("");
  const runner = run.kind === "program" ? secretProgramName(ask.runner ?? run.program) : "";
  const lasting = confirms === "here";
  const choices = [
    choice(SECRETS_WORDS.once, words.once, "once"),
    forTask && run.kind === "program"
      ? choice(
          SECRETS_WORDS.task,
          run.computer ? words.taskOn(runner, many, run.computer) : words.task(runner, many),
          "task",
        )
      : "",
    !lasting
      ? ""
      : use.shortReadEligible
        ? choice(SECRETS_WORDS.short, words.read, "lasting")
        : choice(
            SECRETS_WORDS.always,
            run.kind !== "program"
              ? words.always
              : run.follows
                ? words.alwaysProject
                : run.computer
                  ? words.alwaysOn(run.computer)
                  : words.always,
            "lasting",
          ),
  ].join("");
  return `<style>
    .secret-request { max-width:44rem; color:var(--fg-2); }
    .secret-request :is(p, dl, ul, summary) { max-width:none; }
    .secret-request [role="status"] { margin:0 0 var(--space-3); color:var(--fg-1); }
    .secret-request dl { display:grid; row-gap:10px; margin:0; }
    .secret-request dl > div { display:grid; grid-template-columns:8.5rem minmax(0,1fr); column-gap:var(--space-4); align-items:baseline; }
    .secret-request dt { font-size:var(--text-sm); color:var(--fg-3); }
    .secret-request dd { margin:0; min-width:0; color:var(--fg-1); overflow-wrap:anywhere; }
    .secret-request dd.secret-request-quiet { color:var(--fg-2); }
    .secret-request b { font-weight:500; color:var(--fg-1); }
    .secret-request small { display:block; margin-top:2px; font-size:var(--text-sm); color:var(--fg-3); }
    .secret-request code { font-family:var(--font-mono); font-size:var(--text-sm); color:var(--fg-1); white-space:pre-wrap; overflow-wrap:anywhere; }
    .secret-request ul { list-style:none; margin:0; padding:0; display:grid; row-gap:4px; }
    .secret-request li { margin:0; }
    .secret-request-as { margin-inline-start:6px; color:var(--fg-3); }
    .secret-request-cmd { display:block; padding:7px 10px; background:var(--bg-0); border:1px solid var(--line-1); border-radius:var(--radius-s); line-height:1.5; }
    .secret-request details { margin:var(--space-3) 0 0; padding:0; border:0; border-radius:0; }
    .secret-request summary { font-size:var(--text-sm); font-weight:400; color:var(--fg-2); }
    .secret-request details[open] > summary { margin-bottom:10px; }
    .secret-request-deep { row-gap:8px; }
    .secret-request-deep dd { font-size:var(--text-sm); color:var(--fg-2); }
    .secret-request-deep code { color:var(--fg-2); }
    .secret-request-deep + p { margin:8px 0 0; font-size:var(--text-sm); color:var(--fg-2); }
    .secret-request dl.inf-asks-buttons { display:grid; grid-template-columns:max-content minmax(0,1fr); row-gap:var(--space-1); margin:var(--space-4) 0 var(--space-2); }
    .secret-request dl.inf-asks-buttons > div { display:contents; }
    .secret-request-none { margin:var(--space-4) 0 var(--space-2); }
    .secret-request dl.inf-asks-buttons dt { font-size:var(--text-sm); font-weight:500; color:var(--fg-1); }
    .secret-request dl.inf-asks-buttons dd { font-size:var(--text-sm); color:var(--fg-2); }
    @media (max-width:480px) {
      .secret-request dl > div { grid-template-columns:minmax(0,1fr); row-gap:2px; }
      .secret-request-as { display:block; margin-inline-start:0; }
    }
  </style>
  <div class="secret-request">
    ${notice ? `<p role="status">${text(notice)}</p>` : ""}
    <dl aria-label="${text(words.listRequest)}">
      ${row(many ? words.secrets : words.secret, secrets)}
      ${what}
      ${row(words.reason(ask.task), `“${text(use.reason)}”${ask.task ? "" : `<small>${text(words.askedApp)}</small>`}`, true)}
    </dl>
    <details><summary>${text(words.checked)}</summary>
      <dl class="secret-request-deep" aria-label="${text(words.listChecked)}">${checked}</dl>
      <p>${text(words.never)}</p>
    </details>
    ${
      confirms === "nowhere"
        ? `<p class="secret-request-none">${text(words.cannotConfirm)}</p>`
        : `<dl class="inf-asks-buttons" aria-label="${text(words.listAllows)}">${choices}</dl>
    <p class="inf-muted">${text(`${words.keep(many)} ${confirms === "here" ? words.confirm : words.confirmElsewhere(approvers)}`)}</p>`
    }
  </div>`;
}

/** Who asks and what runs for a use, from the protected owner's own description of it. */
export function secretAskOf(
  owner: Pick<ProtectedSecrets, "describe" | "describeBrokered">,
  request: string,
  task: string | null,
): SecretAsk & { operation: string; operations?: readonly string[] } {
  const script = owner.describe(request);
  if (script)
    return {
      task,
      operation: script.operation,
      operations: script.operations,
      runner: (script.facts.interpreter ?? script.facts.executable).path,
      run: {
        kind: "program",
        program: script.facts.executable.path,
        argv: script.facts.argv,
        cwd: script.facts.cwd,
        env: script.facts.env,
        ...(script.computer ? { computer: script.computer.label } : {}),
        // A run's own key leads a second one only when it names the project
        // (`operationKeys`, `elsewhereOperations`).
        ...(script.operations.length > 1 ? { follows: true as const } : {}),
      },
    };
  const broker = owner.describeBrokered(request);
  return {
    task,
    operation: broker?.operation ?? "",
    run: {
      kind: "service",
      label: broker?.facts.label ?? "",
      destination: broker?.facts.destination ?? "",
      operation: broker?.facts.operation ?? "",
    },
  };
}

/** One row of a Secrets card listing several uses: the use, who asks and what runs. */
export type SecretRow = { use: Use; ask: SecretAsk; joined: boolean };

/**
 * A Secrets card listing several crew uses that wait together (docs/secrets.md,
 * "Uses that wait together"; INF-10968's plan, part 1), in the shape of an
 * integration card's rows (docs/integrations.md, INF-2993 piece 2): oldest row
 * first, each with what runs and where, the secrets and the variables they go
 * in as, the crewmate's reason and its task, and an Allow box ticked as the
 * card comes; every checked fact one click deeper on its row; the tally under
 * the rows counts the ticked ones (`.inf-asks` in the frame stylesheet). One
 * line beside each button's name says what it does to the rows, then one
 * muted line on the one confirmation. `buttons` names the lasting buttons the
 * card offers, each only when every row offers it.
 */
export function secretRowsBody(
  rows: readonly SecretRow[],
  identities: SecretIdentities,
  notice: string | undefined,
  confirms: SecretAllowsWhere,
  approvers: readonly string[],
  buttons: { task: boolean; always: boolean },
): string {
  const text = escapeCardText;
  const words = SECRET_ROWS_WORDS;
  const card = SECRET_APPROVAL_CARD_WORDS;
  const drawn = rows.map(({ use, ask, joined }, index) => {
    const run = ask.run;
    const secrets = use.secrets
      .map((secret) => {
        const as =
          run.kind === "program"
            ? Object.entries(run.env)
                .filter(([, ref]) => ref === secret.ref)
                .map(([variable]) => `<code>${text(variable)}</code>`)
            : [];
        return `<li data-secret-ref="${text(secret.ref)}"><b data-secret-name>${text(secretName(identities, secret.ref))}</b>${as.length ? ` <span class="secret-request-as">${text(card.goesIn)} ${as.join(", ")}</span>` : ""}</li>`;
      })
      .join("");
    const checked = [
      ...use.secrets.map(
        (secret) =>
          `<div><dt>${text(SECRET_CHECKED_WORDS.secret)}</dt><dd>${text(secretName(identities, secret.ref))} · <code>${text(secret.ref)}</code> · version ${secret.version}</dd></div>`,
      ),
      ...use.facts.map(
        (fact) => `<div><dt>${text(fact.name)}</dt><dd>${text(fact.value)}</dd></div>`,
      ),
    ].join("");
    return [
      `<li class="inf-ask" data-secret-row="${text(use.request)}">`,
      '<div class="inf-ask-head">',
      `<span class="inf-ask-n">${index + 1}</span>`,
      `<code class="inf-ask-name inf-ask-call">${text(runWords(run))}</code>`,
      joined ? `<span class="inf-ask-joined">${text(words.joined)}</span>` : "",
      `<label class="inf-ask-out"><input type="checkbox" name="${text(secretRowField(use.request))}" value="${SECRET_ROW_VALUE}" checked> ${text(words.allow)}</label>`,
      "</div>",
      `<ul class="secret-row-secrets" aria-label="${text(card.listSecrets)}">${secrets}</ul>`,
      `<p class="inf-ask-why">“${text(use.reason)}”</p>`,
      `<p class="secret-row-task">${text(ask.task ? words.askedBy(ask.task) : card.askedApp)}${run.kind === "program" && run.computer ? ` · ${text(words.on(run.computer))}` : ""}</p>`,
      `<details class="secret-row-checked"><summary>${text(card.checked)}</summary><dl class="secret-request-deep" aria-label="${text(card.listChecked)}">${checked}</dl></details>`,
      "</li>",
    ].join("");
  });
  const many = rows.some(({ use }) => use.secrets.length > 1) || rows.length > 1;
  const line = (label: string, value: string, allow: "once" | "lasting" | "task" | "deny") =>
    `<div${allow === "deny" ? "" : ` data-secret-allow="${allow === "once" ? "once" : "lasting"}"`}${allow === "task" ? " data-secret-task" : ""}><dt>${text(label)}</dt><dd>${text(value)}</dd></div>`;
  const lasting = confirms === "here";
  const legend = [
    line(SECRETS_WORDS.once, words.once, "once"),
    buttons.task ? line(SECRETS_WORDS.eachTask, words.task, "task") : "",
    lasting && buttons.always ? line(SECRETS_WORDS.always, words.always, "lasting") : "",
    line(SECRETS_WORDS.deny, words.deny, "deny"),
  ].join("");
  return `<style>
    .secret-request { max-width:44rem; color:var(--fg-2); }
    .secret-request :is(p, dl, ul, summary) { max-width:none; }
    .secret-request [role="status"] { margin:0 0 var(--space-3); color:var(--fg-1); }
    .secret-request b { font-weight:500; color:var(--fg-1); }
    .secret-request code { font-family:var(--font-mono); font-size:var(--text-sm); color:var(--fg-1); }
    .secret-request .inf-ask-call { white-space:normal; overflow-wrap:anywhere; }
    .secret-row-secrets { list-style:none; margin:var(--space-1) 0 0; padding:0; display:grid; row-gap:2px; font-size:var(--text-sm); }
    .secret-request-as { margin-inline-start:6px; color:var(--fg-3); }
    .secret-row-task { margin:var(--space-1) 0 0; font-size:var(--text-sm); color:var(--fg-3); }
    .secret-row-checked { margin:var(--space-1) 0 0; padding:0; border:0; border-radius:0; }
    .secret-row-checked summary { font-size:var(--text-sm); font-weight:400; color:var(--fg-2); }
    .secret-request-deep { display:grid; row-gap:6px; margin:var(--space-2) 0 0; }
    .secret-request-deep > div { display:grid; grid-template-columns:8.5rem minmax(0,1fr); column-gap:var(--space-4); align-items:baseline; }
    .secret-request-deep dt { font-size:var(--text-sm); color:var(--fg-3); }
    .secret-request-deep dd { margin:0; min-width:0; font-size:var(--text-sm); color:var(--fg-2); overflow-wrap:anywhere; }
    .secret-request dl.inf-asks-buttons { margin:var(--space-3) 0 var(--space-2); }
    .secret-request-none { margin:var(--space-4) 0 var(--space-2); }
    @media (max-width:480px) {
      .secret-request-deep > div { grid-template-columns:minmax(0,1fr); row-gap:2px; }
      .secret-request-as { display:block; margin-inline-start:0; }
    }
  </style>
  <div class="secret-request secret-rows">
    ${notice ? `<p role="status">${text(notice)}</p>` : ""}
    <p>${text(words.lead)}</p>
    <ol class="inf-asks" aria-label="${text(card.listRequest)}">${drawn.join("")}<li class="inf-asks-tally" data-of="${text(words.of)}" data-ticked="${text(words.ticked)}"></li></ol>
    <p class="inf-muted">${text(card.never)}</p>
    ${
      confirms === "nowhere"
        ? `<p class="secret-request-none">${text(card.cannotConfirm)}</p>`
        : `<dl class="inf-asks-buttons" aria-label="${text(card.listAllows)}">${legend}</dl>
    <p class="inf-muted">${text(`${card.keep(many)} ${confirms === "here" ? words.confirm : words.confirmElsewhere(approvers)}`)}</p>`
    }
  </div>`;
}
