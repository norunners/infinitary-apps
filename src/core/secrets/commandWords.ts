import type { UseCheck, UseCheckProblem } from "./requests";

/** The one command name, shared by its launcher, help and a granted task's instructions. */
export const SECRETS_COMMAND = "infinitary-secrets-axi";

const SECRETS_USE_START = `Your task can request protected secret access: run \`${SECRETS_COMMAND}\` to list the secrets the captain added, and its help for exact requests, status and cancellation. Before asking, \`check\` the exact run: it says which check fails, or whether asking raises the captain's card. Values and raw recipient output never return to you. Infinitary raises its own approval card; never ask for a value in a card or conversation. `;
const SECRETS_USE_END = `A waiting request releases your shell: end the turn, and its result resumes this task through its inbox. After an app restart, read its status before continuing; never repeat an unknown outcome. Listing or naming a reference grants no access, and approval to use a secret does not authorize an external action.`;

/** Served only with the closed command facade, never because a task names a project or secret. */
export const CREWMATE_SECRETS_LINE = `${SECRETS_USE_START}When the work needs a secret the captain has not kept, or one that stopped working, run \`${SECRETS_COMMAND} ask --help\`. ${SECRETS_USE_END}`;

/**
 * Served instead to a task on a computer that runs work whose app takes uses
 * but not asks (docs/secrets.md, "On a computer that runs work"): the same
 * uses, and no ask to keep a secret, which that computer's command does not
 * offer. One whose app takes asks too reads `CREWMATE_SECRETS_LINE`.
 */
export const CREWMATE_SECRETS_THERE_LINE = `${SECRETS_USE_START}This task runs on another computer, where asking the captain to keep a new secret is not offered: when the work needs one the captain has not kept, name it and its place in your report so the first mate can ask for it. ${SECRETS_USE_END}`;

/**
 * Served instead to a task on another computer, whose command lists the
 * home's catalog and has no use (docs/secrets.md, "Current command seam").
 */
export const CREWMATE_SECRETS_CATALOG_LINE = `Your task can list the secrets the captain added: run \`${SECRETS_COMMAND}\` to list them, or its \`show <reference>\` for one, by name, environment, reference and version, never a value. This task runs on another computer, so it cannot request a use; when the work needs one, say so in your report. Never ask for a value in a card or conversation, and listing or naming a reference grants no access.`;

/** What a use asked from a task on another computer answers beside `unavailable`. */
export const SECRETS_ELSEWHERE_HELP =
  "This task runs on another computer: it can list and show secrets, and a use is requested only by a task on the computer that keeps them. Say so in your report when the work needs one.";

/**
 * Why no use can be allowed: the computer that keeps Secrets cannot confirm
 * the captain and no phone, Mac or Windows PC approves secret uses (`secretAllowsWhere`
 * answers `nowhere`).
 */
// i18n-exempt: served to the asking agent, which reads English
const CANNOT_CONFIRM =
  "the computer that keeps Secrets cannot confirm the captain, and no phone, Mac or Windows PC approves secret uses";
// i18n-exempt: served to the asking agent, which reads English
const REPORT_IT =
  "Say in your report that the work needs it and that this computer cannot allow its use.";

/**
 * What the crew's pre-check answers beside its typed result (docs/secrets.md,
 * "The crew's pre-check"): host words for each failed check and each saved
 * decision a checked run meets, never a backend's text.
 */
export const SECRETS_CHECK_WORDS = {
  problem: {
    secret: `A secret this names is not one your task can use. Run \`${SECRETS_COMMAND}\` to list the secrets the captain added.`,
    folder: "The working folder could not be checked. Run the command from a folder that exists.",
    variable:
      "A variable this names cannot carry a secret: the program keeps it from this computer. Choose another variable name.",
    program:
      "The program was not found: no file at that path from the working folder, and no program by that name on the search path. Name it by its path.",
    interpreter:
      "The script's #! line names no interpreter that could be checked. Name the interpreter as the program and the script as its first argument.",
    unavailable:
      "Secrets cannot check this run now. Nothing was asked; when the work needs it, say so in your report.",
    // i18n-exempt: served to the asking agent, which reads English
    confirmation: `This run passed every check, but ${CANNOT_CONFIRM}, so it cannot be allowed and inject raises no card. Nothing was asked. ${REPORT_IT}`,
  } satisfies Record<UseCheckProblem, string>,
  decision: {
    ask: "This run passed every check. Inject it with its reason to raise the captain's approval card; nothing has been asked yet.",
    allow:
      "This run passed every check, and a saved decision or this task's Allow for this task already allows it: inject runs it without a card.",
    never:
      "This run passed every check, but a saved decision never gives a secret it names: inject is refused. When the work needs it, say so in your report.",
  } satisfies Record<Exclude<UseCheck, { problem: UseCheckProblem }>["decision"], string>,
  /** Beside an inject that answered unavailable because no allow can be carried out here. */
  // i18n-exempt: served to the asking agent, which reads English
  cannotConfirm: `Nothing was asked: ${CANNOT_CONFIRM}, so this run cannot be allowed. ${REPORT_IT}`,
  /** Beside an inject that answered unavailable: no card was raised. */
  refused: `Nothing was asked: this request did not pass its checks. Run \`${SECRETS_COMMAND} check\` with the same --env and program to see which one, then inject again with a new --id.`,
} as const;

export function checkWords(check: UseCheck): string {
  return "problem" in check
    ? SECRETS_CHECK_WORDS.problem[check.problem]
    : SECRETS_CHECK_WORDS.decision[check.decision];
}

/**
 * What an ask to keep a secret answers beside its state (docs/secrets.md,
 * "Asking to keep a secret"): host words, never a backend's.
 */
export const SECRET_ASK_WORDS = {
  waiting:
    "Infinitary's own card asks the captain to type it. End the turn: whether it was kept, and its reference, reach this task once through its inbox.",
  /** The home is on an older version that takes no how-to (no `secret-ask-how`): the card went up without it. */
  // i18n-exempt: served to the asking agent, which reads English
  waitingWithoutHow:
    "Infinitary's own card asks the captain to type it, without your how-to: the computer that keeps Secrets is on an older version that does not draw one. If the captain must make or find the secret, say how in your report. End the turn: whether it was kept, and its reference, reach this task once through its inbox.",
  kept: "Already kept under that name and place: use its reference. Nothing was asked.",
  notOffered:
    "Secrets is not offered on this computer, so nothing was asked. Say so in your report.",
  /** No crewmate could use a secret kept here (docs/secrets.md, "On a computer that cannot confirm you"). */
  // i18n-exempt: served to the asking agent, which reads English
  cannotConfirm: `Nothing was asked: ${CANNOT_CONFIRM}, so no crewmate could use a secret kept there. ${REPORT_IT}`,
  /** A task on a computer that runs work whose command takes uses but no ask (no `secret-asks-elsewhere`). */
  notHere:
    "Asking to keep a secret is not offered on this computer, so nothing was asked. Name the secret and its place in your report so the first mate can ask for it.",
  cannotRead:
    "Secrets storage cannot be read now, so the secret this replaces could not be named. Nothing was asked; ask again later.",
  noSuchSecret: "That reference names no secret the captain added. List them, then ask again.",
  cancelled: "The asker withdrew it.",
  closed: "The task that asked has closed.",
} as const;

/**
 * What `status <id>` answers when it finds no use, ask or bring by that id
 * (docs/secrets.md, "Current command seam"): host words, so an unknown id
 * never reads as Secrets being down.
 */
export const SECRETS_STATUS_WORDS = {
  // i18n-exempt: served to the asking agent, which reads English
  unknown:
    "This task made no use, ask or bring with that id, so there is nothing to read. Check the id it was made with. An ask or bring that ended before the app last restarted is not remembered: its outcome reached this task's inbox once.",
  /** A computer whose home answers asks but no status read of one (no `secret-ask-status`). */
  // i18n-exempt: served to the asking agent, which reads English
  askNotRead:
    "This task made no use or bring with that id. An ask's state cannot be read from this computer: the computer that keeps Secrets is on an older version. If it is an ask, whether it was kept, and its reference, reach this task's inbox once.",
} as const;

/**
 * What a bring answers beside its state (docs/secrets.md, "Bringing secrets
 * from another tool"): host words, never a source's output.
 */
export const SECRET_BRING_WORDS = {
  waiting:
    "Infinitary's own card asks the captain to bring them. End the turn: what was kept, by name and reference, reaches this task once through its inbox. You never receive a value.",
  notOffered:
    "Secrets is not offered on this computer, so nothing was asked. Say so in your report.",
  /** No crewmate could use what a bring keeps (docs/secrets.md, "On a computer that cannot confirm you"). */
  // i18n-exempt: served to the asking agent, which reads English
  cannotConfirm: `Nothing was asked: ${CANNOT_CONFIRM}, so no crewmate could use what a bring keeps. ${REPORT_IT}`,
  /** A task on a computer that runs work whose app or home cannot carry a bring (no `secret-brings-elsewhere`). */
  notHere:
    "Bringing secrets is offered only to a task on the computer that keeps them, so nothing was asked. Name the tool and the secrets in your report so the first mate can start a task there.",
  cannotRead:
    "Secrets storage cannot be read now, so nothing was asked. Say so in your report, or ask again later.",
  noSuchSecret:
    "A reference this replaces names no secret the captain added. List them, then ask again.",
  refused: {
    folder:
      "The folder could not be found. Name an absolute folder that exists, then ask with a new --id.",
    program:
      "The program was not found: no file at that path from the folder, and no program by that name on the search path. Name it by its path, then ask with a new --id.",
    interpreter:
      "The script's #! line names no interpreter that could be checked. Name the interpreter as the program, then ask with a new --id.",
    file: "The file could not be read: name an absolute path to a file that exists and is not larger than 8 MB, then ask with a new --id.",
  },
  failed:
    "The tool's command ended with an error, so nothing was kept. Only its exit code is known; its output and error output were not kept.",
  invalidJson:
    "The source did not give one JSON object with unambiguous named fields, so nothing was kept.",
  unlockUnavailable:
    "The unlock keys could not be approved for this program, so nothing was asked. Check the references and use only a trusted program with no file arguments.",
  unlockFailed:
    "The unlock run did not finish, so nothing was kept. The program output was not kept.",
  tooLarge: "The tool printed more than 8 MB, so it was stopped and nothing was kept.",
  /** A phone's or Mac's signed approval of the unlock that did not pass the home's check. */
  // i18n-exempt: served to the asking agent, which reads English
  unlockNotApproved:
    "The approval sent with Bring did not pass, so the program did not run and nothing was kept.",
  /** A bring with kept keys from a computer that runs work whose home does not list `secret-bring-uses-elsewhere`. */
  // i18n-exempt: served to the asking agent, which reads English
  usesNotThere:
    "The computer that keeps Secrets runs an older Infinitary that cannot hand unlock keys (uses) to a program on this computer, so nothing was asked. Bring without uses, or name the tool and the secrets in your report so the first mate can start a task on the computer that keeps Secrets.",
  /** The computer that runs work did not run the source and send what it read within the bring's lifetime. */
  // i18n-exempt: served to the asking agent, which reads English
  unreached:
    "The computer that runs this task did not send what it read in time, so nothing was kept.",
  cancelled: "The asker withdrew it.",
  closed: "The task that asked has closed.",
  /** Its conversation on that computer closed or restarted before the press. */
  // i18n-exempt: served to the asking agent, which reads English
  gone: "This task's conversation on its computer ended, so nothing was kept.",
} as const;
