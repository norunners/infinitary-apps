import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { LEFT_OUT_WORDS } from "../../../src/core/batches/combine";
import type { Forge } from "../../../src/core/forge";
import { jobExitWake, SYNC_CAP_MS } from "../../../src/core/jobs/jobManager";
import { batchPlaceAttempt } from "../../../src/core/orchestrator/batchPlaceAttempt";
import { baseMovedWake } from "../../../src/core/orchestrator/deliveryWakes";
import { laneTurnText, renderWake, type TypedWake } from "../../../src/core/orchestrator/wakes";
import { backgroundJobReceipt } from "../../../src/core/pi/bashWords";
import type { InboxRow } from "../../../src/core/storage/inboxStore";
import { scratchDir } from "../../helpers/scratchDirs";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { ScenarioAnswer } from "../mockProvider";
import { chainTask, chainTitle, FOLLOW_BASE_MARKER, followBase } from "./followBase";

/**
 * In `follow-base.spec.ts`'s chained journey the second part's repair
 * conversation can open on its kept merge's stop, since the batch leaves it
 * out for not building on the first part's repaired version, with the
 * `base-moved` steer for that version just after; or the other way round.
 * A scripted part that rebuilds itself on the stop reads that rebuild's exit
 * as its replay's, declares a repair with no versions and is refused, and the
 * journey's wait for its approval to move times out. Each order is replayed
 * as the journey's Pi seat sends it, with real git; the journey owns the rest
 * of the chain.
 */
for (const order of ["left out, then base moved", "base moved, then left out"] as const) {
  test(`the second part replays once onto the newer version: ${order}`, () => {
    const chain = chainRepo();
    const part = repairConversation();
    const leftOut = keptMergeStopped(chain.secondApproved, chain.firstRepaired);
    const moved = baseMovedWake({
      id: "first-task",
      key: "METE-1",
      title: chainTask("meterlab", "first"),
      branch: "inf/meterlab-exercise-following-the-part-under-it-9e7e",
      from: chain.firstApproved,
      to: chain.firstRepaired,
    });
    if (order === "left out, then base moved") {
      part.said(laneTurnText([row(1, restart(chain.secondApproved)), row(2, leftOut)]));
      // The left-out words alone start nothing: the part's own work is already built.
      expect(part.next()).toEqual({ text: "Ready." });
      part.replied("Ready.");
      part.said(renderWake(moved));
    } else part.said(laneTurnText([row(1, restart(chain.secondApproved)), row(2, moved)]));

    const replay = callOf(part.next());
    if (replay.name !== "bash")
      throw new Error(`Expected the replay in the shell, got ${replay.name}`);
    const command = replay.args.command;
    const output = execFileSync("bash", ["-c", command], {
      cwd: chain.cwd,
      encoding: "utf8",
      stdio: "pipe",
    });
    part.results(replay, backgroundJobReceipt("5e1f0a2b"));
    expect(part.next()).toEqual({ text: "" });
    part.replied("");
    if (order === "base moved, then left out") part.said(renderWake(leftOut));
    part.said(
      renderWake(
        jobExitWake(
          {
            jobId: "5e1f0a2b",
            ownerId: "crewmate",
            command,
            exitCode: 0,
            durationMs: SYNC_CAP_MS + 1,
            tail: output,
          },
          "crewmate",
        ),
      ),
    );

    const replayed = chain.git("rev-parse", "HEAD");
    expect(chain.git("rev-parse", "HEAD~1")).toBe(chain.firstRepaired);
    expect(chain.git("show", "--name-only", "--format=", "HEAD")).toBe("second.txt");
    expect(part.next()).toMatchObject({
      calls: [
        {
          name: "check_change",
          args: {
            conflictRepair: {
              fromHead: chain.secondApproved,
              toHead: replayed,
              newBase: chain.firstRepaired,
              impact: "none",
            },
          },
        },
      ],
    });
  });
}

/**
 * The journey's first two parts in real git, as its crewmates leave them when
 * the first part's repair is accepted: the first part approved, the second
 * built and approved on it, then the default branch moved and the first part
 * brought onto it with its own words changed. The second part's checkout is
 * current.
 */
function chainRepo() {
  const cwd = scratchDir("infinitary-follow-base-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (file: string, words: string, subject: string) => {
    writeFileSync(join(cwd, file), `${words}\n`);
    git("add", file);
    git("commit", "-q", "-m", subject);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "--initial-branch=main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  git("commit", "-q", "--allow-empty", "-m", "chore: initialize fixture");
  git("checkout", "-q", "-b", "first");
  const firstApproved = commit("first.txt", "first", chainTitle("first"));
  git("checkout", "-q", "-b", "second");
  const secondApproved = commit("second.txt", "second", chainTitle("second"));
  git("checkout", "-q", "main");
  commit("dial.txt", "dial", "chore: add the dial");
  git("checkout", "-q", "first");
  git("rebase", "-q", "main");
  writeFileSync(join(cwd, "first.txt"), "first, updated\n");
  git("commit", "-q", "-a", "--amend", "--no-edit");
  const firstRepaired = git("rev-parse", "HEAD");
  git("checkout", "-q", "second");
  return { cwd, git, firstApproved, secondApproved, firstRepaired };
}

/** The second part's repair conversation, as the journey's Pi seat sends it on the chat completions wire. */
function repairConversation() {
  const answer = followBase();
  const messages: Record<string, unknown>[] = [];
  return {
    said(text: string) {
      messages.push({ role: "user", content: [{ type: "text", text }] });
    },
    replied(text: string) {
      messages.push({ role: "assistant", content: text });
    },
    results(call: ScriptedCall, text: string) {
      const id = `call_${messages.length}`;
      messages.push(
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id,
              type: "function",
              function: { name: call.name, arguments: JSON.stringify(call.args) },
            },
          ],
        },
        { role: "tool", tool_call_id: id, content: text },
      );
    },
    next(): ScenarioAnswer | undefined {
      const body = JSON.stringify({
        messages,
        tools: [{ type: "function", function: { name: "bash" } }],
      });
      return answer({
        body,
        isFirstmate: false,
        wantsStream: true,
        latestUserTail: body,
        hasToolResults: messages.some((message) => message.role === "tool"),
        anthropicMessages: false,
        port: 0,
      });
    },
  };
}

function callOf(answer: ScenarioAnswer | undefined): ScriptedCall {
  if (!answer || !("calls" in answer) || answer.calls.length !== 1)
    throw new Error(`Expected one scripted call, got ${JSON.stringify(answer)}`);
  return answer.calls[0] as ScriptedCall;
}

/** Why the conversation is new: a repair of the approved second part, with the brief the first mate filed it with. */
function restart(approved: string): TypedWake {
  return {
    facts: {
      kind: "conversation-restart",
      restart: { from: "earlier", changed: "repair", level: "normal", head: approved, at: 1 },
      taskKey: "METE-2",
      brief: `The user's words, verbatim - these outrank every elaboration below, including your own:\n${FOLLOW_BASE_MARKER} second\n\nGoal: Add the second part`,
    },
  };
}

/** The second part's kept merge stopped: its batch left it out for not building on the first part's newer version. */
function keptMergeStopped(approved: string, newer: string): TypedWake {
  const stop = batchPlaceAttempt(
    {} as Forge,
    { state: "left-out", reason: LEFT_OUT_WORDS.behindBase(newer) },
    { head: approved },
  );
  return {
    facts: {
      kind: "kept-merge-stopped",
      wait: "conflict",
      head: approved,
      place: "GitHub",
      text: stop?.text ?? "",
    },
  };
}

function row(id: number, wake: TypedWake): InboxRow {
  return {
    v: 1,
    id,
    recipient: "task-second",
    origin: "agent",
    ref: null,
    ...wake,
    createdAt: id,
    deliveredAt: null,
    attempts: 0,
    lastAttemptAt: null,
    escalatedAt: null,
    failures: 0,
    failingSince: null,
    nextAttemptAt: null,
    cuts: 0,
    refusals: 0,
    stuckAt: null,
    crashes: 0,
    stuckCrashes: null,
  };
}
