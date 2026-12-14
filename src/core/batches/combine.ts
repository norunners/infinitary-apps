import {
  type BatchChange,
  type BatchCredit,
  type BatchMember,
  type CreditPerson,
  creditable,
  creditTrailer,
  creditValue,
  withCredit,
} from "@shared/batches";
import { OUTSIDE_PULL_REQUEST_TRAILER } from "../releaseNotes/catalog";
import { resolveCommitName } from "../workspace/commitName";
import {
  generatedPaths,
  git,
  gitFailure,
  nearestAncestor,
  REMOTE_TIMEOUT_MS,
} from "../workspace/git";
import {
  mergedTree,
  rebased,
  type Settled,
  type StackReplay,
  settledTree,
  stackRefsStand,
  unread,
  verifiedStackReplay,
} from "./stackReplay";

/**
 * The combine of batches of your own (docs/forge.md, "Batches of your
 * own"): approved changes, in approval order, onto the freshly fetched
 * default branch, one commit per change. It runs in the project's own
 * folder with git's plumbing alone, so no file of that folder moves and
 * no branch of it changes; the fetched and written commits are kept under
 * `refs/infinitary/batch/`, and a practice combine's under
 * `refs/infinitary/practice/` (docs/forge.md, "A change rebuilt while it waits").
 */

const BASE_REF = "refs/infinitary/batch/base";
const CHANGE_REF = "refs/infinitary/batch/change";
const HEAD_REF = "refs/infinitary/batch/head";
const STACK_REF = "refs/infinitary/batch/stack";
const BUILT_REF = "refs/infinitary/batch/built-on";
const BUILT_DEFAULT_REF = "refs/infinitary/batch/built-default";
const GENERATED_REF = "refs/infinitary/batch/generated";

/**
 * How a fetch or push goes where the project lives: git never waits on a
 * terminal nobody sees, and a remote that stops answering ends the call,
 * because every writer of the project's batch waits behind it.
 */
const network = (timeoutMs = REMOTE_TIMEOUT_MS) => ({
  env: { GIT_TERMINAL_PROMPT: "0" },
  timeoutMs,
});

export type CombineInput = {
  /** The project's folder at home. */
  repoDir: string;
  defaultBranch: string;
  /**
   * Whether the project's host allows a merge commit, as last read. False
   * leaves every outside pull request out, since only a merge commit keeps
   * its author's commits; absent, it is not known yet and the merge decides.
   */
  mergeCommits?: boolean;
  /** The changes to combine, in approval order. */
  changes: readonly BatchChange[];
  /** Members already incorporated into `onto` by the open batch during practice. */
  priorMembers?: readonly BatchMember[];
  defaultTip?: string;
  stackReplay?: (child: BatchChange, parent: BatchChange) => StackReplay | undefined;
  /** The commits' date (epoch ms). */
  at: number;
  /** Versions a requested retry must not reuse. */
  excludeHeads?: readonly string[];
  remote?: string;
  /** Bound on each fetch; a test shortens it. */
  timeoutMs?: number;
  /** The approved version a task's work merged at; absent while it has not merged. */
  merged?: (taskId: string) => string | undefined;
  /**
   * The versions of the task a change was built on, when that task closed
   * without merging: the one the change was built on and the newest its
   * approval covered, which the change may have been brought onto.
   */
  unmergedBase?: (change: BatchChange) => readonly string[] | undefined;
  /**
   * For a change built on a task that merged: `versions`, that task's
   * versions other than the one that merged (the one the change was built on
   * and each it pushed), and `landed`, the default branch's commit that
   * landed its work, where the merge's receipt names it. A branch that holds
   * none of `versions` nor the merged one, and holds `landed`, was brought up
   * to date with the default branch and goes as a change of its own. Absent,
   * such a branch is left out as built on an earlier version.
   */
  mergedBase?: (change: BatchChange) => MergedBase | undefined;
  /**
   * The project's batch versions that held, newest first (`repairSet.held`). A
   * declared fix built on one of them combines as its own difference from
   * that version, so it can change lines a member added or changed.
   */
  held?: readonly string[];
  /** Tasks carrying a declared fix from `repairSet`, so `combine` resolves their held base without `change.fix`. */
  fixTasks?: ReadonlySet<string>;
  /**
   * The approved version of a task's change that merged, with a batch or
   * otherwise; absent while it has not. A change rebuilt on an open batch's
   * version (`onBatch`) goes as its own difference from that version; when a
   * change that version carries is neither ahead of it at the same version
   * nor merged at it, it goes only while that difference still combines.
   */
  mergedWith?: (taskId: string) => string | undefined;
  /**
   * A version this clone holds to combine onto instead of the freshly
   * fetched default branch: the open batch's version or the default branch
   * as a practice combine read it (docs/forge.md, "A change rebuilt while it waits").
   */
  onto?: string;
  /**
   * The ref that keeps the combined version until the next combine of its
   * kind, so a practice combine never replaces the batch's own.
   */
  keep?: string;
  /**
   * The project's batches took a generated commit before (`BatchRecord.regenerated`): a change
   * whose merge clashes only in files both sides mark generated goes in with the batch's copy
   * of them (`settledTree`; docs/forge.md, "A clash only in generated files").
   */
  regenerates?: boolean;
  /** Probe one excluded candidate without changing the published batch or its kept Git ref. */
  probe?: { head: string; members: readonly BatchMember[] };
};

export type Combined = {
  /**
   * The commit the batch was combined onto: the default branch's, or the
   * version given as `CombineInput.onto`.
   */
  base: string;
  /** The batch's version: the last member's commit, or `base` when nothing combined. */
  head: string;
  members: BatchMember[];
  /**
   * The changes that did not combine, each with why. `ahead` names the task
   * of the approved change ahead of it in the batch that it clashes with,
   * where it still combines with the default branch alone.
   */
  leftOut: {
    change: BatchChange;
    reason: string;
    ahead?: string;
    /**
     * It no longer combines with the batch, or the batch version it was
     * rebuilt on no longer stands: rebuilding it on the open batch's version
     * answers it (docs/forge.md, "A change rebuilt on an open batch").
     */
    clash?: true;
    stackFrom?: string;
    stackMain?: { branch: string; head: string };
    /**
     * A stacked pull request (`base` without `after`) whose stacked branch's
     * version the default branch already holds: its base merged, so practice
     * tries it as an ordinary change (docs/forge.md, "A change rebuilt while
     * it waits").
     */
    stackLanded?: true;
    /** An outside pull request left out once merge commits are not allowed (`BatchLeftOut.alone`). */
    alone?: true;
    /** It does not build on the approved version of the change it is built on (`after`). */
    behind?: true;
  }[];
  /**
   * The changes built on another change's approved version (`after`) whose
   * base did not combine: they go back in line behind it, with no note.
   */
  waiting?: BatchChange[];
};

/** Why a change was left out, in words its crewmate reads. */
export const LEFT_OUT_WORDS = {
  moved:
    "its pushed branch is no longer at the approved version, so the batch could not carry what was approved",
  conflict: "it no longer combines with the branch work goes into as it is now",
  unrelated:
    "its branch has no history in common with the branch this project's work goes into; rebuild it on that branch as it is now and show a new version",
  ahead: (title: string) =>
    `it combines with the branch work goes into but clashes with "${title}", an approved change ahead of it in the batch that is not merged yet`,
  nothing: "it changes nothing on the branch work goes into as it is now",
  fixClash: (held: string) =>
    `it is the held batch's fix, built on its version ${held}, and what it changes no longer combines with the batch as it is now; change the fix on a branch that still builds on ${held}, the version this repair stays measured from, or leave the batch to a new repair built on its current version`,
  fixBaseLost: (held: string) =>
    `it is the held batch's fix, built on its version ${held}, and its pushed branch no longer builds on that version, so the batch would carry work that was not approved with it; build the fix again on ${held}, the version this repair stays measured from, or leave the batch to a new repair built on its current version`,
  fixBaseUnread: (held: string) =>
    `it is the held batch's fix, and the batch's version ${held} it may be built on can no longer be read, so the batch could carry work that was not approved with it; this repair is measured from that version alone, so once it can be read here again push a new version of the fix on it and approve that version, or leave the batch to a new repair built on its current version`,
  stacked: (base: string) =>
    `it builds on ${base}, whose work is not merged or ahead of it in the batch, so the batch would carry work that was not approved with it`,
  baseClosed: (head: string) =>
    `it builds on ${head}, the approved version of a change that closed without merging, so the batch would carry that change's work that never merged; rebuild your branch on the branch work goes into without that work`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchChanged: (head: string) =>
    `it was rebuilt on ${head}, the changes it was built on are no longer all ahead of it at their versions, and what it changes since that version no longer combines with the batch as it is now; rebuild your branch on the batch's version as it is now and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchLost: (head: string) =>
    `it was declared rebuilt on ${head} and its pushed branch does not build on that version; rebuild your branch on the batch's version as it is now and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchClash: (head: string) =>
    `it was rebuilt on ${head} and what it changes since that version no longer combines with the batch as it is now; rebuild your branch on the batch's version as it is now and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  outsideNoMergeCommit:
    "it is an outside pull request, which a batch carries only as a merge commit, and the project no longer allows merge commits; the captain's kept approval merges it alone, so nothing is needed from you",
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  clashesBatch:
    "it no longer combines with the changes of the open batch ahead of it, which are not merged yet",
  // i18n-exempt: a left-out reason belongs to the crewmate’s rebuild instruction
  rebuildUnverified:
    "the open batch changed and the earlier rebuild instruction no longer applies; read the current batch and verify the published branch and its base before requesting a new version",
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  aheadInLine: (title: string) =>
    `it clashes with "${title}", an approved change ahead of it in line for the next batch`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  batchMerged: (head: string) =>
    `it clashed with a batch that has since merged, and waits for its version rebuilt on that batch's version ${head}, which goes first in the next batch`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  rebuildOverdue: (head: string) =>
    `it clashed with a batch that has since merged, before a version of it rebuilt on that batch's version ${head} arrived`,
  behindBase: (head: string) =>
    `it does not build on ${head}, the approved version of the change it was built on that the batch carries or merged, so the batch would carry that change's earlier work that was not approved with it; bring your branch onto ${head} and show a new version`,
  // i18n-exempt: a left-out reason is English the crewmate reads, carried in the batch check's English words beside its siblings
  stackMerged: (old: string, branch: string, landed: string) =>
    `the parent merged separately at ${landed}; fetch ${branch} and bring only the commits after ${old} onto the fetched branch work goes into, then check and push the rebuilt change`,
  // i18n-exempt: served to the crewmate as a left-out reason
  baseUnread: (head: string) =>
    `it does not build on ${head}, the approved version of the change it was built on that merged, and the commit that merged that change cannot be read here, so the batch cannot tell your branch's own work from that change's; bring your branch onto ${head} and show a new version`,
} as const;

/**
 * Fetch the default branch, or take `onto`, and each change's pushed
 * branch, then write one commit per change on top: the change's title as
 * its subject and its story's words as its body. A change that does not
 * combine is left out with its reason, and the rest go on.
 */
export async function combine(input: CombineInput): Promise<Combined> {
  const origin = input.remote ?? "origin";
  const fetchRef = (from: string, to: string) =>
    git(
      input.repoDir,
      ["fetch", "--quiet", "--no-tags", origin, `+${from}:${to}`],
      network(input.timeoutMs),
    );
  const fetch = (from: string, to: string) => fetchRef(`refs/heads/${from}`, to);
  if (input.onto === undefined) await fetch(input.defaultBranch, BASE_REF);
  const base = await git(input.repoDir, [
    "rev-parse",
    "--verify",
    `${input.onto ?? BASE_REF}^{commit}`,
  ]);
  let head = input.probe?.head ?? base;
  const members: BatchMember[] = [...(input.probe?.members ?? [])];
  const preceding = () => [...(input.priorMembers ?? []), ...members];
  const leftOut: Combined["leftOut"] = [];
  const waiting: BatchChange[] = [];
  const defaultTip = input.defaultTip ?? (input.onto === undefined ? base : undefined);
  const regenerates = input.regenerates;
  for (let change of input.changes) {
    if (
      change.onBatch &&
      defaultTip &&
      (await contains(input.repoDir, defaultTip, change.onBatch.head))
    ) {
      const { onBatch: _landed, ...ordinary } = change;
      change = ordinary;
    }
    // A change built on another's approved version comes right behind it, or waits in line for it.
    const ahead = change.after
      ? preceding().find((member) => member.taskId === change.after)
      : undefined;
    const builtOn = ahead?.head ?? (change.after ? input.merged?.(change.after) : undefined);
    const unmerged = change.after && !builtOn ? input.unmergedBase?.(change) : undefined;
    const invalidCarrier =
      input.probe &&
      change.onBatch &&
      !change.onBatch.members.every(
        (carried) =>
          members.some(
            (member) => member.taskId === carried.taskId && member.head === carried.head,
          ) || input.mergedWith?.(carried.taskId) === carried.head,
      );
    if (change.after && !builtOn && !unmerged?.length && !invalidCarrier) {
      waiting.push(change);
      continue;
    }
    if (change.fork !== undefined) {
      const outside = await combineOutside(input, base, head, members, change, fetchRef);
      if ("reason" in outside) leftOut.push({ change, ...outside });
      else {
        head = outside.commit;
        members.push({ ...change, commit: head });
      }
      continue;
    }
    const fetched = await fetch(change.branch, CHANGE_REF)
      .then(() => git(input.repoDir, ["rev-parse", "--verify", `${CHANGE_REF}^{commit}`]))
      .catch(unread);
    if (fetched !== change.head) {
      leftOut.push({ change, reason: LEFT_OUT_WORDS.moved });
      continue;
    }
    if (!(await sharesHistory(input.repoDir, base, change.head))) {
      leftOut.push({ change, reason: LEFT_OUT_WORDS.unrelated });
      continue;
    }
    // Its base closed without merging: it goes only once its branch no longer carries that work.
    let carriedBase: string | undefined;
    for (const version of unmerged ?? [])
      if (await contains(input.repoDir, change.head, version, !!input.probe)) {
        carriedBase = version;
        break;
      }
    if (carriedBase) {
      leftOut.push({ change, reason: LEFT_OUT_WORDS.baseClosed(carriedBase) });
      continue;
    }
    // Built on another task's approved version: where it holds the version carried ahead of it
    // or merged, only its own difference from that version goes, since the default branch may
    // hold that task's work as a rewritten commit later commits changed (INF-6854).
    let based = builtOn ? await baseOf(input, change, builtOn, !ahead) : undefined;
    let stackFrom: string | undefined;
    if (
      based === "behind" &&
      ahead &&
      change.admission &&
      !input.fixTasks?.has(change.taskId) &&
      !change.onBatch &&
      !change.heldBase &&
      change.admission.base !== ahead.head
    ) {
      const replay = input.stackReplay?.(change, ahead);
      if (
        replay &&
        replay.original.head === change.admission?.base &&
        replay.steps.at(-1)?.head === ahead.head &&
        (await verifiedStackReplay(input.repoDir, change.head, replay, input.defaultTip ?? base)) &&
        (await stackRefsStand(input.repoDir, origin, [...preceding(), change], input.timeoutMs)) &&
        JSON.stringify(input.stackReplay?.(change, ahead)) === JSON.stringify(replay)
      ) {
        stackFrom = replay.original.head;
        based = "own";
      }
    }
    // The stacked branch's version it was verified against, whose commits are not this change's own.
    // Read before a rebuilt version's own path too: a stacked change goes only while the batch so
    // far holds its stacked branch, whatever version it was rebuilt on.
    let stackedOn: string | undefined;
    let stackLanded = false;
    if (!change.after && change.base) {
      stackedOn = await carries(input.repoDir, head, change.base, fetch);
      if (!stackedOn) {
        leftOut.push({ change, reason: LEFT_OUT_WORDS.stacked(change.base) });
        continue;
      }
      // Read against the default branch, not the batch: a stacked branch carried only by a
      // change ahead in line or in the open batch has not merged.
      stackLanded = !!defaultTip && (await holds(input.repoDir, defaultTip, stackedOn));
    }
    // Every clash entry of a stacked change whose base merged says so, rebuilt or not, so practice
    // tells it as an ordinary change.
    const landed = stackLanded ? { stackLanded: true as const } : {};
    // Rebuilt on an open batch's version: it goes right behind the changes that version
    // carries, as its own difference from it, and never with work that is not approved.
    const onBatch = change.onBatch;
    if (onBatch) {
      // A version rebuilt on a batch that carried the task it was built on, at the version now
      // ahead of it or merged, is built on that task's version; on any other batch, or once that
      // task moved, it is held to its base as below.
      const carriedBase = onBatch.members.some(
        (carried) => carried.taskId === change.after && carried.head === builtOn,
      );
      if ((based === "behind" || based === "unread") && !carriedBase) {
        leftOut.push({ change, reason: behindWords(based, builtOn as string), behind: true });
        continue;
      }
      const standsAhead = (carried: { taskId: string; head: string }) =>
        preceding().some(
          (member) => member.taskId === carried.taskId && member.head === carried.head,
        ) || input.mergedWith?.(carried.taskId) === carried.head;
      // A change that version carried left or moved: only this change's own difference from that
      // version goes, a three-way merge that leaves out what the batch no longer carries, so its
      // crewmate rebuilds only when that difference clashes (INF-10199).
      const departed = !onBatch.members.every(standsAhead);
      if (input.probe) await git(input.repoDir, ["cat-file", "-e", `${onBatch.head}^{commit}`]);
      if (!(await contains(input.repoDir, change.head, onBatch.head, !!input.probe))) {
        leftOut.push({
          change,
          ...landed,
          reason: LEFT_OUT_WORDS.batchLost(onBatch.head),
          clash: true,
        });
        continue;
      }
      // Mixed-base child: when the branch descends from an older batch and then its verified
      // approved parent (onBatch.head -> parent -> change.head), apply only the child's own
      // difference from that parent while keeping onBatch.members as carrier constraints above.
      const candidateParent = based === "own" ? builtOn : undefined;
      const authoredFrom =
        candidateParent &&
        candidateParent !== onBatch.head &&
        (await contains(input.repoDir, candidateParent, onBatch.head)) &&
        (await contains(input.repoDir, change.head, candidateParent))
          ? candidateParent
          : undefined;
      const from = authoredFrom ?? onBatch.head;
      const own = await settledTree(
        input.repoDir,
        await rebased(input.repoDir, head, from),
        change.head,
        regenerates,
      );
      if (own === null) {
        if (departed) {
          leftOut.push({
            change,
            ...landed,
            reason: LEFT_OUT_WORDS.batchChanged(onBatch.head),
            clash: true,
          });
        } else if (authoredFrom) {
          const clash = await clashAhead(
            input.repoDir,
            base,
            members,
            change.head,
            authoredFrom,
            regenerates,
          );
          leftOut.push(
            clash
              ? {
                  change,
                  stackFrom: authoredFrom,
                  reason: LEFT_OUT_WORDS.ahead(clash.title),
                  ahead: clash.taskId,
                  clash: true,
                }
              : {
                  change,
                  stackFrom: authoredFrom,
                  reason: LEFT_OUT_WORDS.batchClash(authoredFrom),
                  clash: true,
                },
          );
        } else {
          leftOut.push({
            change,
            ...landed,
            reason: LEFT_OUT_WORDS.batchClash(onBatch.head),
            clash: true,
          });
        }
        continue;
      }
      if (own.tree === (await git(input.repoDir, ["rev-parse", `${head}^{tree}`]))) {
        leftOut.push({ change, reason: LEFT_OUT_WORDS.nothing });
        continue;
      }
      const credit = await changeCredit(input.repoDir, base, change.head, [
        onBatch.head,
        authoredFrom,
      ]);
      head = await commit(input.repoDir, own.tree, head, change, input.at, credit);
      members.push({
        ...withoutKept(change),
        commit: head,
        ...(credit ? { credit } : {}),
        ...keptOf(own),
      });
      continue;
    }
    if (based === "behind" || based === "unread") {
      const old = change.admission?.parent;
      const landed = !ahead && input.mergedBase?.(change)?.landed;
      const main = input.defaultTip ?? base;
      if (
        old &&
        landed &&
        (await contains(input.repoDir, main, landed)) &&
        (await contains(input.repoDir, change.head, old.head))
      ) {
        leftOut.push({
          change,
          reason: LEFT_OUT_WORDS.stackMerged(old.head, input.defaultBranch, landed),
          stackMain: { branch: input.defaultBranch, head: main },
        });
      } else leftOut.push({ change, reason: behindWords(based, builtOn as string), behind: true });
      continue;
    }
    // A fix built on a version of the held batch carries only its own difference from it,
    // and once verified that version goes with it: a branch that lost it, or a version that
    // can no longer be read, is never carried whole.
    const found =
      change.heldBase || input.fixTasks?.has(change.taskId)
        ? await fixBase(input.repoDir, change.head, change.heldBase, input.held)
        : undefined;
    if (found && "lost" in found) {
      const words = found.unread ? LEFT_OUT_WORDS.fixBaseUnread : LEFT_OUT_WORDS.fixBaseLost;
      leftOut.push({ change, reason: words(found.lost) });
      continue;
    }
    const heldOn = found?.held;
    // The version is verified now, whether its difference applies or not: it goes with the
    // fix, left out or joined, so its repair keeps it (`repairSet.fixes[].base`).
    if (heldOn) change = { ...change, heldBase: heldOn };
    const from = heldOn ?? stackFrom ?? (based === "own" ? builtOn : undefined);
    const settled = await settledTree(
      input.repoDir,
      from ? await rebased(input.repoDir, head, from) : head,
      change.head,
      regenerates,
    );
    if (settled === null && heldOn) {
      leftOut.push({ change, reason: LEFT_OUT_WORDS.fixClash(heldOn) });
      continue;
    }
    if (settled === null) {
      const clash = await clashAhead(input.repoDir, base, members, change.head, from, regenerates);
      const ownFrom = stackFrom ?? (based === "own" && ahead && builtOn ? builtOn : undefined);
      const own = { ...(ownFrom ? { stackFrom: ownFrom } : {}), ...landed };
      leftOut.push(
        clash
          ? {
              change,
              ...own,
              reason: LEFT_OUT_WORDS.ahead(clash.title),
              ahead: clash.taskId,
              clash: true,
            }
          : { change, ...own, reason: LEFT_OUT_WORDS.conflict, clash: true },
      );
      continue;
    }
    if (settled.tree === (await git(input.repoDir, ["rev-parse", `${head}^{tree}`]))) {
      leftOut.push({ change, reason: LEFT_OUT_WORDS.nothing });
      continue;
    }
    const credit = await changeCredit(input.repoDir, base, change.head, [
      stackFrom ?? builtOn,
      heldOn,
      stackedOn,
    ]);
    head = await commit(input.repoDir, settled.tree, head, change, input.at, credit);
    members.push({
      ...withoutKept(change),
      commit: head,
      ...(stackFrom ? { appliedParent: builtOn } : {}),
      ...(credit ? { credit } : {}),
      ...keptOf(settled),
    });
  }
  const last = members.at(-1);
  if (last && input.excludeHeads?.includes(head)) {
    // Identical work in the same Git second yields the same head. Change only the tip's
    // committer date, leaving the tree, parent, author and story words as they were.
    const excluded = new Set(input.excludeHeads);
    const tree = await git(input.repoDir, ["rev-parse", `${head}^{tree}`]);
    const parent = members.at(-2)?.commit ?? base;
    let committedAt = input.at;
    do {
      committedAt += 1_000;
      head =
        last.fork !== undefined
          ? await outsideMerge(input.repoDir, tree, parent, last, input.at, committedAt)
          : await commit(input.repoDir, tree, parent, last, input.at, last.credit, committedAt);
    } while (excluded.has(head));
    last.commit = head;
  }
  // Kept until the next combine, so the written commits outlive a cleanup before their push.
  if (!input.probe) await git(input.repoDir, ["update-ref", input.keep ?? HEAD_REF, head]);
  return { base, head, members, leftOut, ...(waiting.length ? { waiting } : {}) };
}

/** A change as this combine carries it: the generated files an earlier combine kept are read again. */
function withoutKept<T extends BatchChange & { generatedKept?: string[] }>(
  change: T,
): Omit<T, "generatedKept"> {
  const { generatedKept: _kept, ...rest } = change;
  return rest;
}

const keptOf = (settled: Settled) => (settled.kept.length ? { generatedKept: settled.kept } : {});

/** A single advertisement keeps a probe from mixing branch versions from different reads. */
export async function readBatchBranches(input: {
  repoDir: string;
  remote?: string;
  branches: string[];
}): Promise<Map<string, string>> {
  const refs = input.branches.map((branch) => `refs/heads/${branch}`);
  const lines = await git(
    input.repoDir,
    ["ls-remote", "--refs", input.remote ?? "origin", ...refs],
    network(),
  );
  return new Map(
    lines.split("\n").flatMap((line) => {
      const [head, ref] = line.split("\t");
      return head && ref && refs.includes(ref)
        ? [[ref.slice("refs/heads/".length), head] as const]
        : [];
    }),
  );
}

export async function readRebuildBatch(input: {
  repoDir: string;
  remote?: string;
  branch: string;
  head: string;
  base: string;
}): Promise<boolean> {
  if ((await readable(input.repoDir, input.head)) && (await readable(input.repoDir, input.base)))
    return true;
  const ref = "refs/infinitary/batch/rebuild-probe";
  await git(
    input.repoDir,
    [
      "fetch",
      "--quiet",
      "--no-tags",
      input.remote ?? "origin",
      `+refs/heads/${input.branch}:${ref}`,
    ],
    network(),
  );
  return (
    (await git(input.repoDir, ["rev-parse", `${ref}^{commit}`])) === input.head &&
    (await readable(input.repoDir, input.base))
  );
}

/** An old target can still be fetched through the branch when a rewrite kept it in history. */
export async function rebuildTargetUsable(repoDir: string, target: string, head: string) {
  return (await readable(repoDir, target)) && (await contains(repoDir, head, target, true));
}

/** Undefined when the branch is not at its approved head or the batch cannot be read. */
export async function clashesWithBatch(input: {
  repoDir: string;
  branch: string;
  head: string;
  batch: string;
  /** The merged version of the task a change was built on: its own difference from it is tried. */
  merged?: string;
  /**
   * The batch version a rebuilt change was built on (`onBatch`): its own difference from it is
   * tried, as the combine carries it, and a branch that no longer holds it clashes.
   */
  onBatch?: string;
  /** As `CombineInput.regenerates`: a clash only in files both sides mark generated is none. */
  regenerates?: boolean;
  remote?: string;
  timeoutMs?: number;
}): Promise<boolean | undefined> {
  if (!(await readable(input.repoDir, input.batch))) return undefined;
  const fetched = await git(
    input.repoDir,
    [
      "fetch",
      "--quiet",
      "--no-tags",
      input.remote ?? "origin",
      `+refs/heads/${input.branch}:${CHANGE_REF}`,
    ],
    network(input.timeoutMs),
  )
    .then(() => git(input.repoDir, ["rev-parse", "--verify", `${CHANGE_REF}^{commit}`]))
    .catch(unread);
  if (fetched !== input.head || !(await sharesHistory(input.repoDir, input.batch, input.head)))
    return undefined;
  if (input.onBatch) {
    if (!(await readable(input.repoDir, input.onBatch))) return undefined;
    if (!(await contains(input.repoDir, input.head, input.onBatch))) return true;
    return ownClash(input.repoDir, input.batch, input.head, input.onBatch, input.regenerates);
  }
  const from = await mergedBaseIn(input.repoDir, input.head, input.merged);
  return ownClash(input.repoDir, input.batch, input.head, from, input.regenerates);
}

/**
 * Whether two versions this clone holds no longer combine with each other,
 * read with `merge-tree` from their own merge base, or `theirs` as its own
 * difference from `from` (`ownClash`).
 */
export async function versionsClash(
  repoDir: string,
  ours: string,
  theirs: string,
  from?: string,
  regenerates?: boolean,
) {
  return ownClash(repoDir, ours, theirs, from, regenerates);
}

/** The default branch's version where the project lives, fetched into `ref`. */
export async function fetchDefault(input: {
  repoDir: string;
  defaultBranch: string;
  ref: string;
  remote?: string;
  timeoutMs?: number;
}): Promise<string> {
  await git(
    input.repoDir,
    [
      "fetch",
      "--quiet",
      "--no-tags",
      input.remote ?? "origin",
      `+refs/heads/${input.defaultBranch}:${input.ref}`,
    ],
    network(input.timeoutMs),
  );
  return git(input.repoDir, ["rev-parse", "--verify", `${input.ref}^{commit}`]);
}

/**
 * The nearest of `versions`, batch or practice versions, that a change's
 * branch at `head` builds on and the default branch does not already hold
 * (docs/forge.md, "A change rebuilt on an open batch"). Undefined for no
 * match; null when either branch cannot be read, so a later pass reads again.
 */
export async function batchVersionIn(input: {
  repoDir: string;
  branch: string;
  head: string;
  versions: readonly string[];
  defaultBranch: string;
  remote?: string;
  timeoutMs?: number;
}): Promise<string | undefined | null> {
  if (!(await readable(input.repoDir, input.head))) {
    const fetched = await git(
      input.repoDir,
      [
        "fetch",
        "--quiet",
        "--no-tags",
        input.remote ?? "origin",
        `+refs/heads/${input.branch}:${BUILT_REF}`,
      ],
      network(input.timeoutMs),
    )
      .then(() => git(input.repoDir, ["rev-parse", "--verify", `${BUILT_REF}^{commit}`]))
      .catch(unread);
    if (fetched !== input.head) return null;
  }
  const defaultTip = await fetchDefault({ ...input, ref: BUILT_DEFAULT_REF }).catch(unread);
  if (!defaultTip) return null;
  const unmerged: string[] = [];
  for (const version of input.versions)
    if (!(await contains(input.repoDir, defaultTip, version))) unmerged.push(version);
  return nearestAncestor(input.repoDir, input.head, unmerged);
}

/** A missing merge base is an expected Git result, unlike an unreadable commit. */
async function sharesHistory(repoDir: string, first: string, second: string): Promise<boolean> {
  try {
    await git(repoDir, ["merge-base", first, second]);
    return true;
  } catch (caught) {
    if ((caught as { code?: unknown }).code === 1) return false;
    throw caught;
  }
}

/**
 * What `CombineInput.mergedBase` knows of the task a change was built on, once
 * it merged; `landed` is undefined when the merge's receipt names no commit.
 */
export type MergedBase = { versions: readonly string[]; landed: string | undefined };

/**
 * How a change built on another task's approved version stands against
 * `builtOn`, the version of that task carried ahead of it or merged: `own`,
 * its branch holds it, so its own difference from it goes; `whole`, that task
 * merged (`merged`), the branch holds none of its other versions and holds
 * the commit that landed it (`CombineInput.mergedBase`), so it was brought up
 * to date with the default branch and goes whole; `behind`, built on an earlier version;
 * `unread`, built on no version of it, with no commit that landed it this clone can read,
 * so nothing proves the branch holds only its own work.
 */
async function baseOf(
  input: CombineInput,
  change: BatchChange,
  builtOn: string,
  merged: boolean,
): Promise<"own" | "whole" | "behind" | "unread"> {
  if (await contains(input.repoDir, change.head, builtOn, !!input.probe)) return "own";
  const known = merged ? input.mergedBase?.(change) : undefined;
  if (!known) return "behind";
  for (const version of known.versions)
    if (await contains(input.repoDir, change.head, version, !!input.probe)) return "behind";
  // Holding no version of that task proves nothing alone: a branch brought up to date holds the
  // commit that landed its work, so going whole needs that commit read and held.
  if (!known.landed || !(await readable(input.repoDir, known.landed))) return "unread";
  return (await contains(input.repoDir, change.head, known.landed, !!input.probe))
    ? "whole"
    : "behind";
}

function behindWords(based: "behind" | "unread", builtOn: string): string {
  return based === "unread"
    ? LEFT_OUT_WORDS.baseUnread(builtOn)
    : LEFT_OUT_WORDS.behindBase(builtOn);
}

async function contains(
  repoDir: string,
  head: string,
  ancestor: string,
  strict = false,
): Promise<boolean> {
  return git(repoDir, ["merge-base", "--is-ancestor", ancestor, head]).then(
    () => true,
    (error: unknown) => {
      if (strict && (error as { code?: unknown }).code !== 1) throw error;
      return false;
    },
  );
}

/**
 * Where a held batch's declared fix at `head` is carried from: `held`, the
 * version it builds on, as its own difference from it; `lost`, a version it
 * must build on that it no longer does or that can no longer be read, so it
 * is never carried whole; undefined, built on the default branch, carried the
 * ordinary way. The version a combine verified (`verified`) binds it; until
 * then it is the newest of the batch's held versions its branch builds on.
 * The combine and the commit-name check of the fix both read it, so the same
 * commits are the fix's own in each.
 */
export async function fixBase(
  repoDir: string,
  head: string,
  verified: string | undefined,
  held: readonly string[] | undefined,
): Promise<{ held: string } | { lost: string; unread?: true } | undefined> {
  if (verified) {
    if (!(await readable(repoDir, verified))) return { lost: verified, unread: true };
    return (await contains(repoDir, head, verified)) ? { held: verified } : { lost: verified };
  }
  // A version this clone cannot read is no ancestor of a branch it holds: it is passed over.
  for (const version of held ?? [])
    if ((await readable(repoDir, version)) && (await contains(repoDir, head, version)))
      return { held: version };
  return undefined;
}

/** Whether this clone holds `version` as a commit. */
export async function readable(repoDir: string, version: string): Promise<boolean> {
  return git(repoDir, ["cat-file", "-e", `${version}^{commit}`]).then(
    () => true,
    () => false,
  );
}

/**
 * The version of `branch` where the project lives when `head` already holds
 * everything it carries: merging the branch onto it changes nothing.
 * Undefined when it does not, or when the branch cannot be read, which is not
 * known to be carried.
 */
async function carries(
  repoDir: string,
  head: string,
  branch: string,
  fetch: (from: string, to: string) => Promise<unknown>,
): Promise<string | undefined> {
  const base = await fetch(branch, STACK_REF)
    .then(() => git(repoDir, ["rev-parse", "--verify", `${STACK_REF}^{commit}`]))
    .catch(unread);
  if (base === null) return undefined;
  return (await holds(repoDir, head, base)) ? base : undefined;
}

/**
 * Whether `head` already holds `version`'s work: merging it in changes
 * nothing, so a rewritten (squashed) copy of that work counts too.
 */
async function holds(repoDir: string, head: string, version: string): Promise<boolean> {
  if (!(await sharesHistory(repoDir, head, version))) return false;
  const tree = await mergedTree(repoDir, head, version);
  return tree !== null && tree === (await git(repoDir, ["rev-parse", `${head}^{tree}`]));
}

/**
 * The approved change ahead in the batch that a change clashes with, where
 * the change still combines with the default branch alone: the first member
 * whose commit, carrying every member before it, it no longer combines with.
 * Undefined when it clashes with the default branch itself, so bringing it
 * up to date is what answers it.
 */
async function clashAhead(
  repoDir: string,
  base: string,
  members: readonly BatchMember[],
  theirs: string,
  /** The version its own difference is carried from, as the combine carried it. */
  from?: string,
  regenerates?: boolean,
): Promise<BatchMember | undefined> {
  if (members.length === 0 || (await ownClash(repoDir, base, theirs, from, regenerates)))
    return undefined;
  for (const member of members)
    if (await ownClash(repoDir, member.commit, theirs, from, regenerates)) return member;
  return undefined;
}

/**
 * Whether `theirs` no longer combines with `ours`: as its own difference from
 * `from` when given, as the combine carries a change built on another task's
 * merged version, so that task's rewritten commits are not read as a clash.
 */
async function ownClash(
  repoDir: string,
  ours: string,
  theirs: string,
  from?: string,
  /** As `CombineInput.regenerates`. */
  regenerates?: boolean,
) {
  const onto = from ? await rebased(repoDir, ours, from) : ours;
  return (await settledTree(repoDir, onto, theirs, regenerates)) === null;
}

/**
 * The version a change built on another task's merged version `merged` is
 * carried from when its branch holds it (`baseOf`'s `own`); undefined when
 * the branch holds it not, and the change is judged whole.
 */
export async function mergedBaseIn(
  repoDir: string,
  head: string,
  merged: string | undefined,
): Promise<string | undefined> {
  return merged && (await contains(repoDir, head, merged)) ? merged : undefined;
}

/**
 * An outside pull request's place in the batch (docs/forge.md, "An outside
 * pull request in a batch"): its approved head, read from the host's own
 * pull request ref since its branch lives in its author's repository, goes
 * in unchanged as the second parent of one merge commit on the batch so far.
 * None of its author's commits is written again, so the host reads that pull
 * request merged once the batch merges with a merge commit. A clash is never
 * rebuilt on the batch, which would put the batch's commits on its author's
 * branch: it is left out, as one with the default branch is.
 */
async function combineOutside(
  input: CombineInput,
  base: string,
  head: string,
  members: readonly BatchMember[],
  change: BatchChange,
  fetchRef: (from: string, to: string) => Promise<unknown>,
): Promise<{ commit: string } | { reason: string; ahead?: string; alone?: true }> {
  if (input.mergeCommits === false)
    return { reason: LEFT_OUT_WORDS.outsideNoMergeCommit, alone: true };
  const fetched =
    change.number === undefined
      ? null
      : await fetchRef(`refs/pull/${change.number}/head`, CHANGE_REF)
          .then(() => git(input.repoDir, ["rev-parse", "--verify", `${CHANGE_REF}^{commit}`]))
          .catch(unread);
  if (fetched !== change.head) return { reason: LEFT_OUT_WORDS.moved };
  if (!(await sharesHistory(input.repoDir, base, change.head)))
    return { reason: LEFT_OUT_WORDS.unrelated };
  const tree = await mergedTree(input.repoDir, head, change.head);
  if (tree === null) {
    const clash = await clashAhead(input.repoDir, base, members, change.head);
    return clash
      ? { reason: LEFT_OUT_WORDS.ahead(clash.title), ahead: clash.taskId }
      : { reason: LEFT_OUT_WORDS.conflict };
  }
  if (tree === (await git(input.repoDir, ["rev-parse", `${head}^{tree}`])))
    return { reason: LEFT_OUT_WORDS.nothing };
  return { commit: await outsideMerge(input.repoDir, tree, head, change, input.at) };
}

/**
 * The merge commit that carries an outside pull request: the batch so far
 * as its first parent and the approved head as its second, with the crew's
 * authored subject and body and a trailer naming the pull request. It is
 * written under the name of the person whose click approved it, read from
 * the project folder's own git settings, as the host's own merge commits
 * carry their merger's; the app's name where none is set.
 */
async function outsideMerge(
  repoDir: string,
  tree: string,
  parent: string,
  change: BatchChange,
  at: number,
  committedAt = at,
): Promise<string> {
  const { name, email } = await resolveCommitName(repoDir);
  const trailer = `${OUTSIDE_PULL_REQUEST_TRAILER}: ${change.fork}#${change.number}`;
  const words = [change.squashSubject ?? change.title, change.body, trailer]
    .filter(Boolean)
    .join("\n\n");
  return git(repoDir, ["commit-tree", tree, "-p", parent, "-p", change.head, "-m", `${words}\n`], {
    env: {
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_AUTHOR_DATE: `${Math.floor(at / 1000)} +0000`,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
      GIT_COMMITTER_DATE: `${Math.floor(committedAt / 1000)} +0000`,
    },
  });
}

/**
 * One commit for a change: under its credited author with a `Co-authored-by`
 * line for each other person who wrote its commits (`changeCredit`), or,
 * where none of its commits can be credited, under the name its own last
 * commit carries.
 */
async function commit(
  repoDir: string,
  tree: string,
  parent: string,
  change: BatchChange,
  at: number,
  credit: BatchCredit | undefined,
  committedAt = at,
): Promise<string> {
  const [name = "", email = ""] = credit
    ? [credit.author.name, credit.author.email]
    : (await git(repoDir, ["log", "-1", "--format=%an%n%ae", change.head])).split("\n");
  const date = `${Math.floor(at / 1000)} +0000`;
  const words = withCredit(change.body, creditTrailer(credit));
  const subject = change.squashSubject ?? change.title;
  const message = words ? `${subject}\n\n${words}\n` : subject;
  return git(repoDir, ["commit-tree", tree, "-p", parent, "-m", message], {
    env: {
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
      GIT_COMMITTER_DATE: `${Math.floor(committedAt / 1000)} +0000`,
    },
  });
}

/**
 * Separators no name or address holds: between a commit's fields, its
 * co-authors and commits, as git's format writes them (`%x00`, `%x01`,
 * `%x1e`), since no argument may hold a NUL.
 */
const FIELD = "\x00";
const VALUE = "\x01";
const RECORD = "\x1e";

/**
 * Who wrote a change's own commits (docs/forge.md, "Credit on a batch's
 * commit"): the commits `head` holds that `base`, the default branch it is
 * combined onto, does not, less the merges, the commits whose same patch is
 * already on `base`, and every version the combine verified the change
 * builds on (`builtOn`), whose commits are another change's. Names and
 * addresses go through the `.mailmap` of `base`, never the one checked out in
 * the project folder. Each commit gives its author and its `Co-authored-by`
 * people, oldest commit first; an address that names no person (`creditable`) is
 * passed over, the first person left is the author, and everyone else is
 * credited once. Undefined when no commit gives anyone to credit, or when
 * the history cannot be read, so credit never holds a batch back.
 */
export async function changeCredit(
  repoDir: string,
  base: string,
  head: string,
  builtOn: readonly (string | undefined)[],
): Promise<BatchCredit | undefined> {
  // Run in the git directory, where no checked-out `.mailmap` sits: git reads one beside the
  // files it runs in ahead of `mailmap.blob`, and the project folder's own may be another branch's.
  try {
    const gitDir = await git(repoDir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    return await creditIn(gitDir, base, head, builtOn);
  } catch (caught) {
    console.warn(`[batches] reading who wrote a change: ${gitFailure(caught)}`);
    return undefined;
  }
}

async function creditIn(
  gitDir: string,
  base: string,
  head: string,
  builtOn: readonly (string | undefined)[],
): Promise<BatchCredit | undefined> {
  const mailmap = ["-c", `mailmap.blob=${base}:.mailmap`];
  const excluded = builtOn.filter((version): version is string => Boolean(version));
  const listed = await git(gitDir, [
    "log",
    "--reverse",
    "--no-merges",
    "--right-only",
    "--cherry-pick",
    "--format=%an%x00%ae%x00%(trailers:key=Co-authored-by,valueonly,separator=%x01)%x1e",
    `${base}...${head}`,
    ...excluded.map((version) => `^${version}`),
    "--",
  ]);
  const people: CreditPerson[] = [];
  const seen = new Set<string>();
  const add = (person: CreditPerson | undefined) => {
    if (!person || !creditable(person.email)) return;
    const key = person.email.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    people.push(person);
  };
  const named: string[] = [];
  const records = listed
    .split(RECORD)
    .map((record) => record.replace(/^\n/, ""))
    .filter(Boolean);
  for (const record of records) {
    const [name = "", email = "", trailers = ""] = record.split(FIELD);
    named.push(creditValue({ name, email }));
    for (const value of trailers.split(VALUE)) if (value.trim()) named.push(value.trim());
  }
  // A `Co-authored-by` value that names no address credits nobody, and would fail the mapping.
  const valid = [...new Set(named.filter((value) => parsePerson(value)))];
  if (valid.length === 0) return undefined;
  // Each person as the default branch's `.mailmap` names them, in the order met; `--` keeps a
  // name that starts with a dash from reading as an option.
  const mapped = (await git(gitDir, [...mailmap, "check-mailmap", "--", ...valid])).split("\n");
  for (const value of mapped) add(parsePerson(value));
  const [author, ...coAuthors] = people;
  return author ? { author, coAuthors } : undefined;
}

/** `Name <address>`, as git writes a person, or undefined for anything else. */
function parsePerson(value: string): CreditPerson | undefined {
  const [, name, email] = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(value) ?? [];
  return name && email ? { name, email } : undefined;
}

/**
 * The credited people each landed commit no longer names (docs/forge.md,
 * "Credit on a batch's commit"), by member: a person counts as named when
 * the commit's author or one of its `Co-authored-by` lines has their address.
 * Where no member's own commit was found and the commit the host says the
 * merge wrote (`merged`) has one parent and no member's title, the host
 * squashed the batch into it under words of its own, so every member is
 * read against that commit.
 * A member with no credit, or whose commit cannot be read even after
 * fetching the default branch, is left out, never guessed.
 */
export async function missingCredit(input: {
  repoDir: string;
  defaultBranch: string;
  members: readonly BatchMember[];
  landed: ReadonlyMap<string, string | undefined>;
  /** The commit the host says the merge wrote. */
  merged?: string;
  remote?: string;
  timeoutMs?: number;
}): Promise<Map<string, CreditPerson[]>> {
  const missing = new Map<string, CreditPerson[]>();
  const credited = input.members.filter((member) => member.credit);
  const squash =
    input.merged && input.members.every((member) => !input.landed.get(member.taskId))
      ? input.merged
      : undefined;
  const shas = squash
    ? [squash]
    : credited.flatMap((member) => input.landed.get(member.taskId) ?? []);
  if (credited.length === 0 || shas.length === 0) return missing;
  try {
    const all = await Promise.all(shas.map((sha) => readable(input.repoDir, sha)));
    // Readable alone does not establish that the fallback endpoint reached the target branch.
    if (squash || !all.every(Boolean))
      await git(
        input.repoDir,
        [
          "fetch",
          "--quiet",
          "--no-tags",
          input.remote ?? "origin",
          `+refs/heads/${input.defaultBranch}:${BASE_REF}`,
        ],
        network(input.timeoutMs),
      );
    if (squash) await git(input.repoDir, ["merge-base", "--is-ancestor", squash, BASE_REF]);
    // A merge commit has a second parent, and a rebase's last commit keeps its change's title,
    // even when the merged commits could not be read to match it.
    const read =
      squash && (await readable(input.repoDir, squash))
        ? (await git(input.repoDir, ["log", "-1", "--format=%P%x00%s", squash])).split(FIELD)
        : undefined;
    const squashed =
      read !== undefined &&
      (read[0] ?? "").split(" ").length === 1 &&
      !input.members.some((member) => (member.squashSubject ?? member.title) === read[1]);
    for (const member of credited) {
      const sha = squashed ? squash : input.landed.get(member.taskId);
      if (!sha || !(await readable(input.repoDir, sha))) continue;
      const [email = "", trailers = ""] = (
        await git(input.repoDir, [
          "log",
          "-1",
          "--format=%ae%x00%(trailers:key=Co-authored-by,valueonly,separator=%x01)",
          sha,
        ])
      ).split(FIELD);
      const named = new Set(
        [email, ...trailers.split(VALUE).map((value) => parsePerson(value)?.email ?? "")]
          .filter(Boolean)
          .map((address) => address.toLowerCase()),
      );
      const credit = member.credit as BatchCredit;
      const lost = [credit.author, ...credit.coAuthors].filter(
        (person) => !named.has(person.email.toLowerCase()),
      );
      if (lost.length) missing.set(member.taskId, lost);
    }
  } catch (caught) {
    console.warn(`[batches] reading the merged commits' credit: ${gitFailure(caught)}`);
  }
  return missing;
}

/**
 * Push the combined version to the batch branch the app owns. `expected`
 * is the version the branch is at where the project lives, as the app last
 * pushed it or just read it, or null for a new branch: a branch that moved
 * since then is refused, and the next pass reads it again.
 */
export async function pushBatch(input: {
  repoDir: string;
  branch: string;
  head: string;
  expected: string | null;
  remote?: string;
  /** Bound on the push; a test shortens it. */
  timeoutMs?: number;
}): Promise<void> {
  await git(
    input.repoDir,
    [
      "push",
      "--quiet",
      `--force-with-lease=refs/heads/${input.branch}:${input.expected ?? ""}`,
      input.remote ?? "origin",
      `${input.head}:refs/heads/${input.branch}`,
    ],
    network(input.timeoutMs),
  );
}

/**
 * Where the project lives, the ref a practice version of the next batch is
 * published under (docs/forge.md, "A change rebuilt while it waits"): outside
 * `refs/heads/` and `refs/tags/`, the only refs a host's branch and tag push
 * triggers watch, so publishing one starts no check run on any project.
 */
export const PRACTICE_REF_PREFIX = "refs/infinitary/practice/";

/** Publish `head` at `ref` where the project lives; refused when the ref is there already. */
export async function pushRef(input: {
  repoDir: string;
  ref: string;
  head: string;
  remote?: string;
  timeoutMs?: number;
}): Promise<void> {
  await git(
    input.repoDir,
    [
      "push",
      "--quiet",
      `--force-with-lease=${input.ref}:`,
      input.remote ?? "origin",
      `${input.head}:${input.ref}`,
    ],
    network(input.timeoutMs),
  );
}

/**
 * Delete `ref` where the project lives. A ref already gone counts as
 * deleted; a host that cannot be reached throws, to be tried again.
 */
export async function deleteRef(input: {
  repoDir: string;
  ref: string;
  remote?: string;
  timeoutMs?: number;
}): Promise<void> {
  const remote = input.remote ?? "origin";
  try {
    await git(
      input.repoDir,
      ["push", "--quiet", remote, `:${input.ref}`],
      network(input.timeoutMs),
    );
  } catch (caught) {
    // git refuses to delete a ref the host no longer has; only a listing that reads it gone says so.
    const listed = await git(
      input.repoDir,
      ["ls-remote", remote, input.ref],
      network(input.timeoutMs),
    );
    if (listed.trim() !== "") throw caught;
  }
}

/**
 * The project's own generated commit on top of a pushed batch (docs/forge.md,
 * "A generated commit"): the batch branch where the project lives is at
 * `pushed`, one commit whose only parent is the batch's version `head`, and
 * every file it changes is one the project marks generated in the
 * `.gitattributes` the batch's version holds, so the commit cannot mark
 * its own files. Such a commit is written again with
 * the same files, author and words on `head` and answered, so the app's own
 * push of it starts the checks a push by the project's checks cannot start;
 * any other version answers undefined, and the batch is combined over it.
 */
export async function generatedOnTop(input: {
  repoDir: string;
  branch: string;
  /** The batch's version as the app pushed it. */
  head: string;
  /** The version the branch was just read at where the project lives. */
  pushed: string;
  /** The commit's date (epoch ms). */
  at: number;
  remote?: string;
  /** Bound on the fetch; a test shortens it. */
  timeoutMs?: number;
}): Promise<string | undefined> {
  const { repoDir, head, pushed } = input;
  const fetched = await git(
    repoDir,
    [
      "fetch",
      "--quiet",
      "--no-tags",
      input.remote ?? "origin",
      `+refs/heads/${input.branch}:${GENERATED_REF}`,
    ],
    network(input.timeoutMs),
  )
    .then(() => git(repoDir, ["rev-parse", "--verify", `${GENERATED_REF}^{commit}`]))
    .catch(unread);
  if (fetched !== pushed) return undefined;
  const [, ...parents] = (await git(repoDir, ["rev-list", "--parents", "-n", "1", pushed])).split(
    " ",
  );
  if (parents.length !== 1 || parents[0] !== head) return undefined;
  const files = (
    await git(repoDir, ["diff-tree", "-r", "--no-commit-id", "--name-only", "-z", head, pushed], {
      trim: false,
    })
  )
    .split("\0")
    .filter(Boolean);
  if (files.length === 0 || !(await allGenerated(repoDir, head, files))) return undefined;
  const [name = "", email = "", ...words] = (
    await git(repoDir, ["log", "-1", "--format=%an%n%ae%n%B", pushed])
  ).split("\n");
  const date = `${Math.floor(input.at / 1000)} +0000`;
  const written = await git(
    repoDir,
    ["commit-tree", `${pushed}^{tree}`, "-p", head, "-m", words.join("\n").trim()],
    {
      env: {
        GIT_AUTHOR_NAME: name,
        GIT_AUTHOR_EMAIL: email,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: name,
        GIT_COMMITTER_EMAIL: email,
        GIT_COMMITTER_DATE: date,
      },
    },
  );
  // Kept until the next combine, so the written commit outlives a cleanup before its push.
  await git(repoDir, ["update-ref", HEAD_REF, written]);
  return written;
}

/** Whether the project marks every one of `files` generated, by the `.gitattributes` the commit `at` holds. */
async function allGenerated(
  repoDir: string,
  at: string,
  files: readonly string[],
): Promise<boolean> {
  const generated = await generatedPaths(repoDir, at, files);
  return files.every((file) => generated.has(file));
}

/**
 * The rewritten commits ending at `end`, one per member in order, matched
 * by subject: each member whose commit's words name it. A batch that
 * carried a generated commit on top (`generated`, its subject) is read one
 * commit deeper, and that commit is passed over where it was kept as it
 * was, never where a squash folded it into a member's.
 */
async function matchRewritten(
  repoDir: string,
  end: string,
  members: readonly BatchMember[],
  generated?: string,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const read = members.length + (generated === undefined ? 0 : 1);
  const listed = (await git(repoDir, ["rev-list", "--first-parent", "-n", String(read), end]))
    .split("\n")
    .filter(Boolean);
  if (listed.length !== read) return found;
  if (generated !== undefined) {
    const newest = await git(repoDir, ["log", "-1", "--format=%s", listed[0] as string]);
    if (newest === generated) listed.shift();
    else listed.pop();
  }
  const rewritten = listed.reverse();
  for (const [index, member] of members.entries()) {
    const sha = rewritten[index] as string;
    const subject = await git(repoDir, ["log", "-1", "--format=%s", sha]);
    if (subject === (member.squashSubject ?? member.title)) found.set(member.taskId, sha);
  }
  return found;
}

/**
 * Each member's own commit on the default branch after its batch merged.
 * A merge that kept the batch's commits answers them as they were written;
 * a rebase merge wrote new ones, read as the last commits of the default
 * branch up to the merge, in the batch's order, each matched by its title;
 * a rebase that ends in a merge commit is read under that commit's second
 * parent.
 * A commit that cannot be read stays undefined, never guessed.
 */
export async function landedCommits(input: {
  repoDir: string;
  defaultBranch: string;
  members: readonly BatchMember[];
  /** The commit the host says the merge wrote. */
  merged?: string;
  /** The generated commit the batch carried on top of its members (`OpenBatch.generated`). */
  generated?: string;
  remote?: string;
  /** Bound on the fetch; a test shortens it. */
  timeoutMs?: number;
}): Promise<Map<string, string | undefined>> {
  const landed = new Map<string, string | undefined>();
  for (const member of input.members) landed.set(member.taskId, undefined);
  try {
    await git(
      input.repoDir,
      [
        "fetch",
        "--quiet",
        "--no-tags",
        input.remote ?? "origin",
        `+refs/heads/${input.defaultBranch}:${BASE_REF}`,
      ],
      network(input.timeoutMs),
    );
    const tip = await git(input.repoDir, ["rev-parse", "--verify", `${BASE_REF}^{commit}`]);
    const end = input.merged ?? tip;
    if (input.merged) await git(input.repoDir, ["merge-base", "--is-ancestor", end, tip]);
    const kept = await Promise.all(
      input.members.map((member) =>
        git(input.repoDir, ["merge-base", "--is-ancestor", member.commit, end]).then(
          () => true,
          () => false,
        ),
      ),
    );
    if (kept.every(Boolean)) {
      for (const member of input.members) landed.set(member.taskId, member.commit);
      return landed;
    }
    // A later same-title commit is not a receipt for this delivery.
    if (!input.merged) return landed;
    // Its subject, from the commit the app wrote; one that cannot be read is passed over unread.
    const generated = input.generated
      ? await git(input.repoDir, ["log", "-1", "--format=%s", input.generated]).catch(
          () => undefined,
        )
      : undefined;
    // A rebase that ends in a merge commit, as Bitbucket's rebase merge
    // makes, keeps the rewritten commits under its second parent. The merge
    // commit itself is never one of them, even when a batch of one gives it
    // the change's own title.
    const endsInMerge = await git(input.repoDir, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${end}^2`,
    ]).then(
      () => true,
      () => false,
    );
    const found = await matchRewritten(
      input.repoDir,
      endsInMerge ? `${end}^2` : end,
      input.members,
      generated,
    );
    for (const [taskId, sha] of found) landed.set(taskId, sha);
  } catch (caught) {
    console.warn(`[batches] reading the merged commits: ${gitFailure(caught)}`);
  }
  return landed;
}
