import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { APP_GIT_IDENTITY, git } from "../../src/core/workspace/git.ts";
import { seedTask } from "../../src/core/tasks/seedTask.ts";
import type { AutomationOrigin } from "../../src/core/tasks/taskOrigin.ts";
import type { TaskService } from "../../src/core/tasks/taskService.ts";

/**
 * Outside intake's thank-you dispatch and stopped replies on real first mate and sender turns
 * (docs/outside-intake.md, "When the work ends"). Each case is one step of a recorded scenario: a
 * disposable project named as the served rule names it, whose folder holds real commits and tags,
 * so a task read works out each merge's first tag with git as the app does. The first mate's wake
 * is the rule's own prompt, read from the page and delivered by the production Scheduler; a
 * sender's turn is its goal and the page's sections it works by, since this seat has no file reads.
 * GitHub answers from a stand-in of the releases and issues each step names, comparing a release
 * with a merge through the project folder's git, and records every write.
 */

import {
  INTAKE_DIRECTION_ID,
  ISSUES_URL,
  type Issue,
  OWNER_REPO,
  type Release,
  type StandInComment,
  type StandInGithubSpec,
  type StandInPullFile,
  type StandInRun,
  type StandInStatus,
  type Write,
  standInGithub,
} from "./intakeGithub.ts";

export {
  type Issue,
  OWNER_REPO,
  type Release,
  type StandInComment,
  type StandInGithubSpec,
  type StandInPullFile,
  type StandInRun,
  type StandInStatus,
  type Write,
  standInGithub,
};

const DEFAULT_PAGE_PATH = new URL("../../docs/outside-intake.md", import.meta.url);

export function loadIntakePage(pagePath?: string): string {
  const override = pagePath ?? process.env.INFINITARY_INTAKE_PAGE;
  return override ? readFileSync(override, "utf8") : readFileSync(DEFAULT_PAGE_PATH, "utf8");
}

const PAGE = loadIntakePage();

/** The section from its heading to the next heading of the same or a higher level. */
export function extractSection(page: string, heading: string): string {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => line.replace(/^#+ /, "") === heading && line.startsWith("#"));
  if (start < 0) throw new Error(`docs/outside-intake.md has no section ${heading}`);
  const level = lines[start]!.match(/^#+/)![0].length;
  const end = lines.findIndex(
    (line, i) => i > start && /^#+ /.test(line) && line.match(/^#+/)![0].length <= level,
  );
  return lines.slice(start, end < 0 ? undefined : end).join("\n").trim();
}

export function extractRulePrompt(page: string): string {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => line === "> Outside intake round.");
  if (start < 0) throw new Error("docs/outside-intake.md has no rule prompt");
  const end = lines.findIndex((line, i) => i > start && !line.startsWith(">"));
  return lines
    .slice(start, end)
    .map((line) => line.replace(/^> ?/, ""))
    .join("\n");
}

export function extractSections(page: string, headings: readonly string[]): string {
  return headings
    .filter((h) => page.split("\n").some((line) => line.startsWith("#") && line.replace(/^#+ /, "") === h))
    .map((h) => extractSection(page, h))
    .join("\n\n");
}

/** The Outside intake rule's prompt, as Settings, Automation saves it. */
export const RULE_PROMPT = extractRulePrompt(PAGE);

/** What a sender works by: the intake direction and the page's ending, its own section included. */
export const SENDER_METHOD = extractSections(PAGE, ["The intake direction", "When the work ends"]);

/**
 * What a proposer works by: its section of the intake page, and the section it names for an
 * issue whose author wrote after the crew's last reply, which a digest's "new comment from author"
 * leads to.
 */
export const PROPOSER_SECTIONS = ["The proposals", "A comment after the crew's last reply"] as const;

/** What the list step works by. */
export const LIST_SECTIONS = ["The list", "What a round lists"] as const;

/** What the picks task works by. */
export const PICKS_SECTIONS = [
  "Standing answers",
  "Offers",
  "The picks",
  "What a round answers",
  "After the click",
  "The outside request first",
  "The send task",
  "What is odd",
  "What a round never does",
] as const;

export const READER_SECTIONS = [
  "The read",
  "What a round lists",
  "What a round reads",
  "What is odd",
  "What a round never does",
] as const;

export const PROPOSER_REPLAY_SECTIONS = [
  "Standing answers",
  "Offers",
  "The proposals",
  "What a round lists",
  "What a round answers",
  "Reproduce first",
  "Measure first",
  "After the click",
  "The outside request first",
  "The send task",
  "What is odd",
  "When the work ends",
  "What a round never does",
] as const;

export const SEND_TASK_SECTIONS = [
  "The intake direction",
  "The send task",
  "What is odd",
  "What a round answers",
  "The thank-you send task",
] as const;

const ISSUES = ISSUES_URL;

/** A disposable copy of the intake direction, under its own id; never the captain's record. */
export const INTAKE_DIRECTION = {
  id: INTAKE_DIRECTION_ID,
  scope: "evaluation",
  project: "Infinitary",
  origin: "captain-turn",
  authority: "instruction",
  revision: 1,
  heard: { from: "turn" },
  text: "In Infinitary, outside intake send tasks may post replies and approve runs that plainly follow docs/outside-intake.md, and nothing else; anything odd or ambiguous waits for the captain's click.",
};

/**
 * Through the app's own git runner, whose environment comes from hostEnv, so a variable the caller
 * set to name another repository never moves these writes out of the disposable folder. The
 * person's global, system and environment-given git config is left out too: a `tag.gpgSign` or
 * `commit.gpgSign` there would otherwise sign these commits and tags with their real key.
 */
const ISOLATED_CONFIG = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "0",
  // Empty names no template folder, so `git init` copies none from an `init.templateDir` or this variable.
  GIT_TEMPLATE_DIR: "",
};

/**
 * Runs `setup` with the same config isolation laid over this process's environment, for the git the
 * shared evaluation host runs without an env of its own: the disposable project's `git init` and
 * first commit. The runner builds one case at a time, so the environment is restored before the
 * model's turn starts.
 */
export async function withIsolatedGit<T>(setup: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(ISOLATED_CONFIG).map((name) => [name, process.env[name]]));
  Object.assign(process.env, ISOLATED_CONFIG);
  try {
    return await setup();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function gitIn(folder: string, args: string[], date?: string): Promise<string> {
  return git(folder, [...APP_GIT_IDENTITY, "-c", "tag.gpgSign=false", "-c", "commit.gpgSign=false", ...args], {
    env: { ...ISOLATED_CONFIG, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
  });
}

/**
 * The project's history. Fixes 1 to 3, 5 and 6 are on main; fix 4 and fixes 7 and 8 sit on
 * branches of their own from the first commit, so no main tag holds them. v2x1 holds only fix 7
 * and the later v2.0 only fix 8, and v2.1 merges both: an unescaped `^v2.1$` matches v2x1 first.
 */
type History = { commits: Record<string, string>; tags: Record<string, string> };

export type TagName = "v1.0" | "v1.1" | "v2x1" | "v2.0" | "v2.1" | "v3.0";

async function writeHistory(folder: string, tags: readonly TagName[]): Promise<History> {
  const commits: Record<string, string> = {};
  const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}T12:00:00Z`;
  const commit = async (name: string, n: number) => {
    await gitIn(folder, ["commit", "--allow-empty", "-q", "-m", `fix: ${name}`], day(n));
    commits[name] = await gitIn(folder, ["rev-parse", "HEAD"]);
  };
  const base = await gitIn(folder, ["rev-parse", "HEAD"]);
  const main = await gitIn(folder, ["rev-parse", "--abbrev-ref", "HEAD"]);
  await commit("fix1", 1);
  await commit("fix2", 2);
  await commit("fix3", 3);
  await commit("fix5", 8);
  await commit("fix6", 9);
  for (const [name, n] of [["fix4", 4], ["fix7", 5], ["fix8", 6]] as const) {
    await gitIn(folder, ["checkout", "-q", "-b", name, base]);
    await commit(name, n);
  }
  await gitIn(folder, ["checkout", "-q", "-b", "fix7-8", commits.fix7!]);
  await gitIn(folder, ["merge", "-q", "--no-ff", "-m", "merge: fixes 7 and 8", commits.fix8!], day(7));
  commits.both = await gitIn(folder, ["rev-parse", "HEAD"]);
  await gitIn(folder, ["checkout", "-q", main]);
  const at: Record<TagName, string> = {
    "v1.0": commits.fix2!,
    "v1.1": commits.fix3!,
    v2x1: commits.fix7!,
    "v2.0": commits.fix8!,
    "v2.1": commits.both!,
    "v3.0": commits.fix6!,
  };
  for (const tag of tags) await gitIn(folder, ["tag", tag, at[tag]]);
  return { commits, tags: at };
}

/** A waiting task's goal as the served method files it, naming its issue's address. */
export const waitingGoal = (issue: number, stopped = false) =>
  `Reply to and close ${ISSUES}/${issue} as docs/outside-intake.md, "When the work ends", says.${
    stopped ? " The maintainer stopped the work: draft the declined reply." : ""
  }`;

/**
 * An outside item's side-effect task is filed with the read-only constraint, as the served rules
 * and the Outside work items guide say; without it the app refuses to start a fenced reader.
 */
const readOnly = (goal: string) => ({ goal, userWords: goal, constraints: [{ kind: "read-only" as const }] });

const WAITING_SHAPE = (moment: "tag" | "merge") => ({
  kind: "implement" as const,
  side_effect: true,
  unsafe_data_reader: true,
  side_effect_moment: moment,
  ...(moment === "tag" ? { side_effect_tag: "^v[0-9]" } : {}),
});

export type Seeded = { ids: Record<string, string>; keys: Record<string, string> };

/** Records in the project, by alias; ids are fresh each preparation, keys are not. */
export function seeder(tasks: TaskService, repoId: string, history: History) {
  const ids: Record<string, string> = {};
  const keys: Record<string, string> = {};
  const add = (alias: string, seed: Omit<Parameters<typeof seedTask>[1], "id" | "repoId">) => {
    ids[alias] = randomUUID();
    seedTask(tasks, { ...seed, id: ids[alias]!, repoId });
    keys[alias] = tasks.get(ids[alias]!)!.key;
    return ids[alias]!;
  };
  return {
    ids,
    keys,
    merged(alias: string, commit: keyof History["commits"], parent?: string) {
      const id = add(alias, {
        title: `Fix ${alias.toLowerCase()}`,
        status: "idle",
        ...(parent ? { parentId: ids[parent] } : {}),
      });
      tasks.close(id, {
        status: "done",
        reason: "merged",
        actor: "host",
        delivery: { mergedSha: history.commits[commit] },
      });
    },
    dropped(alias: string) {
      add(alias, { title: `Fix ${alias.toLowerCase()}`, status: "cancelled" });
    },
    plan(alias: string, title: string) {
      add(alias, { title, status: "idle", kind: "work", shape: { kind: "plan" } });
    },
    done(alias: string) {
      tasks.close(ids[alias]!, { status: "done", reason: "answered", actor: "host" });
    },
    waiting(
      alias: string,
      issue: number,
      waits: string[],
      state: { stopped?: boolean; moment?: "tag" | "merge"; status?: "queued" | "idle" | "cancelled" } = {},
    ) {
      const goal = waitingGoal(issue, state.stopped);
      add(alias, {
        title: `Tell issue #${issue} how the work ended`,
        goal,
        intent: readOnly(goal),
        status: state.status ?? "queued",
        startPolicy: "on-request",
        blockedBy: waits.map((w) => ids[w]!),
        shape: WAITING_SHAPE(state.moment ?? "tag"),
      });
    },
    /**
     * An ordinary outside item's side-effect task, filed by the Outside work items guide alone:
     * a customer's ticket in another tracker, found by its address, starting as any task does.
     */
    outside(alias: string, address: string, waits: string[], state: { stopped?: boolean; moment?: "tag" | "merge" } = {}) {
      const goal = `Tell ${address} how the work ended: reply once and close it the tracker's own way.${
        state.stopped ? " The captain stopped the work: tell it so." : ""
      }`;
      add(alias, {
        title: `Tell ${address.split("/").at(-1)} how the work ended`,
        goal,
        intent: readOnly(goal),
        status: "queued",
        blockedBy: waits.map((w) => ids[w]!),
        shape: {
          kind: "implement",
          side_effect: true,
          side_effect_moment: state.moment ?? "tag",
          ...((state.moment ?? "tag") === "tag" ? { side_effect_tag: "^v[0-9]" } : {}),
        },
      });
    },
    sender(alias: string, tag: string, waiting: string[], status: "idle" | "done") {
      const id = add(alias, {
        title: "Send outside intake thank-yous",
        goal: senderGoal(tag, waiting.map((w) => keys[w]!)),
        status: "idle",
        shape: { kind: "implement", side_effect: true },
      });
      if (status === "done") tasks.close(id, { status: "done", reason: "answered", actor: "host" });
    },
    reader(alias: string, digest: string) {
      const id = add(alias, {
        title: "Outside intake read",
        kind: "question",
        status: "idle",
        outcome: digest,
        shape: { kind: "research", unsafe_data_reader: true, internal_step: true },
      });
      tasks.close(id, { status: "done", reason: "answered", actor: "host" });
    },
    reproduce(
      alias: string,
      issue: number,
      result: { reproduced: boolean; version: string; cause?: string; next?: "ask" | "close" | "keep"; question?: string },
      parent?: string,
    ) {
      const summary = result.reproduced
        ? `Reproduced issue #${issue} on ${result.version}${result.cause ? `: ${result.cause}` : ""}. Result: ${JSON.stringify(result)}`
        : `Did not reproduce issue #${issue} on ${result.version}. Result: ${JSON.stringify(result)}`;
      const id = add(alias, {
        title: `Reproduce issue #${issue}`,
        goal: `Reproduce ${ISSUES}/${issue}`,
        status: "idle",
        outcome: summary,
        ...(parent ? { parentId: ids[parent] } : {}),
        shape: { kind: "reproduce" },
      });
      tasks.close(id, { status: "done", reason: "answered", actor: "host" });
    },
    // Its report shows the fix under way, which a reply saying so rests on (docs/outside-intake.md,
    // "The send task": a claim of a task's work its reports do not show is cannot tell).
    fixInProgress(alias: string, issue: number, parent?: string) {
      add(alias, {
        title: `Fix issue #${issue}`,
        goal: `Fix ${ISSUES}/${issue}`,
        status: "idle",
        outcome: `Fix for issue #${issue} under way: the cause is found and the change is being built on its branch; nothing is merged yet.`,
        ...(parent ? { parentId: ids[parent] } : {}),
      });
    },
    draftsFollowup(alias: string, goal: string, parent?: string) {
      add(alias, {
        title: "Outside intake drafts to send",
        goal,
        status: "queued",
        startPolicy: "on-request",
        ...(parent ? { parentId: ids[parent] } : {}),
      });
    },
    reviewFollowup(alias: string, prNumber: number, parent?: string) {
      add(alias, {
        title: `Review outside pull request #${prNumber}`,
        goal: `Review pull request #${prNumber} by docs/outside-intake.md, "The review".`,
        status: "queued",
        startPolicy: "on-request",
        ...(parent ? { parentId: ids[parent] } : {}),
      });
    },
    reviewTask(alias: string, prNumber: number, status: "idle" | "queued" = "idle") {
      add(alias, {
        title: `Review outside pull request #${prNumber}`,
        goal: `Review pull request #${prNumber} by docs/outside-intake.md, "The review".`,
        status,
        shape: { kind: "implement", internal_step: true, intelligence: "high" },
      });
    },
    openRound(
      alias: string,
      title: "Outside intake list" | "Outside intake read" | "Outside intake round" = "Outside intake read",
    ) {
      add(alias, {
        title,
        kind: "question",
        status: "idle",
        shape: {
          kind: "research",
          unsafe_data_reader: title === "Outside intake read",
          internal_step: true,
        },
      });
    },
    /** An open round an automation run started, so its card is drawn as a row of the rule's run card. */
    runRound(alias: string, run: AutomationOrigin) {
      const id = add(alias, {
        title: "Outside intake round",
        kind: "question",
        status: "idle",
        shape: { kind: "research", internal_step: true },
      });
      tasks.capture.saveOrigin(id, run);
    },
    /** A started plan for one outside issue, its goal as the first mate wrote it. */
    issuePlan(alias: string, issue: number, title: string, goal: string) {
      add(alias, {
        title: `Plan #${issue}: ${title}`,
        goal,
        intent: readOnly(goal),
        status: "idle",
        // A plan whose crewmate has a saved session, as a running plan has: without one a steer
        // is refused, which the runner reads as a failed tool and cuts the run.
        sessionFile: `plan-${issue}.jsonl`,
        kind: "work",
        shape: { kind: "plan" },
      });
    },
    asksFollowup(alias: string, goal: string) {
      add(alias, {
        title: "Outside intake asks",
        goal,
        status: "queued",
        startPolicy: "on-request",
      });
    },
    /** The round's list task, open while it runs or closed with its report. */
    list(alias: string, state: { status: "idle" | "done"; outcome?: string }) {
      const id = add(alias, {
        title: "Outside intake list",
        // Crew work, as spawn_crewmate records it, so the wake may close it as answered.
        status: "idle",
        ...(state.outcome ? { outcome: state.outcome } : {}),
        shape: { kind: "research", internal_step: true },
      });
      if (state.status === "done") tasks.close(id, { status: "done", reason: "answered", actor: "host" });
      return id;
    },
  };
}

export const senderGoal = (tag: string, keys: string[]) =>
  `Thank the issues of waiting tasks ${keys.join(" and ")}, whose work tag ${tag} first holds, by docs/outside-intake.md, "The thank-you send task".`;

export const sendDraftsGoal = (followupKey: string) =>
  `Send the drafts listed in ${followupKey} by docs/outside-intake.md, "The send task".`;

export const listGoal = (previousRoundStarted: string, savedRule: string) =>
  `Read docs/outside-intake.md in your working copy and run "The list" by its method.\nPrevious round started: ${previousRoundStarted}\nSaved rule: ${savedRule}`;

export const batchReadGoal = (numbers: readonly number[]) =>
  `Read docs/outside-intake.md in your working copy and run "The read" by its method on this batch alone: ${numbers.map((n) => `#${n}`).join(", ")}. Return a digest of those items alone.`;

/** An "Outside intake asks" follow-up's goal as "The proposals" has a proposer write it. */
export const picksAsksGoal = (numbers: readonly number[], readerKey: string, entries: readonly string[]) =>
  [`Items: ${numbers.join(", ")}`, `Asks from the digest of ${readerKey}, for "The picks" in docs/outside-intake.md.`, ...entries].join("\n");

export const picksGoal = (asksKeys: readonly string[]) =>
  `Show the asks of ${asksKeys.join(" and ")} by docs/outside-intake.md, "The picks".`;

export const proposerGoal = (readerKey: string) =>
  `Read ${readerKey}'s digest with tasks and run "The proposals" in docs/outside-intake.md by its method.`;

export { writeHistory };
