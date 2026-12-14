/**
 * The words of the first mate's wakes that `captainWakes.ts` words, byte for
 * byte (INF-2625's plan, the wakes row; `tests/helpers/wakeWords.ts` says
 * why): the captain's own moves: a stale validation question, a closed answer
 * task, a project setup or change, how an add the first mate's card began
 * ended, and the retry when the captain's message
 * moved nothing, and the message the captain took back.
 */
import { describe, expect, it } from "vitest";
import {
  type FirstmateCaptainWakeKind,
  pinWakeWords,
  WAKE_REVIEW as REVIEW,
  WAKE_TASK as TASK,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";
import { renderWake } from "./wakes";

const CASES: WordsCases<FirstmateCaptainWakeKind> = {
  "validation-question-stale": [
    {
      name: "its one wording",
      wake: {
        facts: {
          kind: "validation-question-stale",
          card: "card-validate-1",
          reason: "The version it asked about is no longer the pull request's head.",
        },
      },
      words:
        "The captain tried to answer validation question card-validate-1, but nothing was approved: The version it asked about is no longer the pull request's head. Its unusable actions were removed. Record a fresh request with a new identity and revise that same card for the current facts; do not repeat an unknown effect.",
    },
    {
      name: "on the first mate's gap card",
      wake: {
        facts: {
          kind: "validation-question-stale",
          card: "card-fm-10-709d37",
          reason: "The required gap changed; ask again.",
          firstmateCard: true,
        },
      },
      words:
        "The captain tried to accept your gaps on the first mate's card card-fm-10-709d37, but nothing was approved: The required gap changed; ask again. Its unusable actions were removed. Record a fresh gap request for the current gap and ask about it on your own card.",
    },
  ],
  "validation-gaps-decided": [
    {
      name: "some accepted, some held",
      wake: {
        facts: {
          kind: "validation-gaps-decided",
          card: "card-fm-10-709d37",
          accepted: ["gap-outgoing-off", "gap-move-reach"],
          held: ["gap-local-only-start"],
        },
      },
      words:
        "The captain answered your gap requests on the first mate's card card-fm-10-709d37. Accepted without live proof: gap-outgoing-off, gap-move-reach. Still held: gap-local-only-start. An accepted gap stays accepted on every later version until its check runs and fails or leaves the list of checks, so ask about it on no card again.",
    },
    {
      name: "none accepted",
      wake: {
        facts: {
          kind: "validation-gaps-decided",
          card: "card-fm-11-a1b2c3",
          accepted: [],
          held: ["gap-outgoing-off"],
        },
      },
      words:
        "The captain answered your gap requests on the first mate's card card-fm-11-a1b2c3. Accepted without live proof: none. Still held: gap-outgoing-off. An accepted gap stays accepted on every later version until its check runs and fails or leaves the list of checks, so ask about it on no card again.",
    },
  ],
  "answer-closed": [
    {
      name: "its receipt",
      wake: {
        facts: {
          kind: "answer-closed",
          handoff: {
            version: 1,
            event: "answer_task_closed",
            task: { id: "bc46286c", key: "INF-2625", title: "Verify the large-file audit" },
            card: { id: "card-bc46286c-large-files-plan", title: "Restructure 39 files" },
            choice: { id: "approve", label: "Approve and build", effect: null },
            close: { status: "done", reason: "answered", actor: "captain" },
          },
        },
      },
      words:
        '[fm-op] {"version":1,"event":"answer_task_closed","task":{"id":"bc46286c","key":"INF-2625","title":"Verify the large-file audit"},"card":{"id":"card-bc46286c-large-files-plan","title":"Restructure 39 files"},"choice":{"id":"approve","label":"Approve and build","effect":null},"close":{"status":"done","reason":"answered","actor":"captain"},"read":{"tool":"tasks","arguments":{"key":"INF-2625"}},"next":"This receipt is not the plan. For any choice that files, starts or saves work, use read to recover the full report, closing offer and submitted answers before acting. Judge the choice by meaning, not its label: Approve and build, Start the next step and Save and defer are examples, not an allowlist. Routine acknowledgements and choices that abandon work (for example, Abandon) need no read. Follow HANDOFF and the plans guide: reuse an existing successor for authorized work, save deferred work unstarted, and keep design-only and later gates."}',
    },
    {
      name: "with no key",
      wake: {
        facts: {
          kind: "answer-closed",
          handoff: {
            version: 1,
            event: "answer_task_closed",
            task: { id: "bc46286c", key: "", title: "Verify the large-file audit" },
            card: { id: "card-plan", title: "Restructure 39 files" },
            choice: { id: "abandon", label: "Abandon", effect: null },
            close: { status: "done", reason: "answered", actor: "captain" },
          },
        },
      },
      words:
        '[fm-op] {"version":1,"event":"answer_task_closed","task":{"id":"bc46286c","key":"","title":"Verify the large-file audit"},"card":{"id":"card-plan","title":"Restructure 39 files"},"choice":{"id":"abandon","label":"Abandon","effect":null},"close":{"status":"done","reason":"answered","actor":"captain"},"read":{"tool":"tasks","arguments":{"key":"bc46286c"}},"next":"This receipt is not the plan. For any choice that files, starts or saves work, use read to recover the full report, closing offer and submitted answers before acting. Judge the choice by meaning, not its label: Approve and build, Start the next step and Save and defer are examples, not an allowlist. Routine acknowledgements and choices that abandon work (for example, Abandon) need no read. Follow HANDOFF and the plans guide: reuse an existing successor for authorized work, save deferred work unstarted, and keep design-only and later gates."}',
    },
  ],
  "project-setup": [
    {
      name: "added with settings, a note and work",
      wake: {
        facts: {
          kind: "project-setup",
          outcome: "added",
          name: "infinitary",
          repoId: "b3483155",
          settings: "delivery direct-pr, care standard",
          work: "the large-file audit",
          reason: "Its care could not be saved.",
        },
      },
      words:
        "[fm-op] the captain added infinitary (repo_id b3483155) on its setup card: delivery direct-pr, care standard. Its care could not be saved. The card said you start this once it is added: the large-file audit. Start it now.",
    },
    {
      name: "added bare",
      wake: { facts: { kind: "project-setup", outcome: "added", name: "infinitary" } },
      words: "[fm-op] the captain added infinitary (repo_id unknown) on its setup card.",
    },
    {
      name: "already there, with work",
      wake: {
        facts: {
          kind: "project-setup",
          outcome: "already",
          name: "infinitary",
          repoId: "b3483155",
          work: "the large-file audit",
        },
      },
      words:
        "[fm-op] infinitary (repo_id b3483155) was already on the captain's list when they confirmed its setup card, so nothing changed. The card said you start this once it is added: the large-file audit. Start it now.",
    },
    {
      name: "already there, bare",
      wake: { facts: { kind: "project-setup", outcome: "already", name: "infinitary" } },
      words:
        "[fm-op] infinitary (repo_id unknown) was already on the captain's list when they confirmed its setup card, so nothing changed.",
    },
    {
      name: "not now",
      wake: { facts: { kind: "project-setup", outcome: "not-now", name: "infinitary" } },
      words:
        "[fm-op] the captain did not add infinitary: they chose Not now on its setup card, or closed it. Nothing was added, so do not start work that needs it; ask again only if they do.",
    },
    {
      name: "failed with a reason",
      wake: {
        facts: {
          kind: "project-setup",
          outcome: "failed",
          name: "infinitary",
          reason: "the clone was refused",
        },
      },
      words:
        "[fm-op] the captain confirmed the setup card for infinitary, and it could not be added: the clone was refused. Nothing was added.",
    },
    {
      name: "failed with none",
      wake: { facts: { kind: "project-setup", outcome: "failed", name: "infinitary" } },
      words:
        "[fm-op] the captain confirmed the setup card for infinitary, and it could not be added: no reason was given. Nothing was added.",
    },
    {
      name: "batch answered with mixed row outcomes and work",
      wake: {
        facts: {
          kind: "project-setup",
          outcome: "batch",
          rows: [
            {
              outcome: "added",
              name: "alpha",
              repoId: "r-alpha",
              settings: "changes go as pull requests (direct-pr)",
            },
            { outcome: "already", name: "beta", repoId: "r-beta" },
            { outcome: "not-ticked", name: "gamma" },
            { outcome: "failed", name: "delta", reason: "sign in to GitHub first" },
          ],
          work: "survey the backlog",
        },
      },
      words: [
        "[fm-op] the captain answered the batch setup card:",
        "- alpha: added (repo_id r-alpha): changes go as pull requests (direct-pr).",
        "- beta: already on the list (repo_id r-beta), so nothing changed.",
        "- gamma: not ticked, so not added.",
        "- delta: it could not be added: sign in to GitHub first. Nothing was added.",
        "The card said you start this once they are added: survey the backlog. Start it now.",
      ].join("\n"),
    },
    {
      name: "batch declined with Not now",
      wake: {
        facts: {
          kind: "project-setup",
          outcome: "not-now",
          name: "alpha",
          names: ["alpha", "beta"],
        },
      },
      words:
        "[fm-op] the captain did not add alpha, beta: they chose Not now on the batch setup card, or closed it. Nothing was added, so do not start work that needs them; ask again only if they do.",
    },
  ],
  "forge-sign-in": [
    {
      name: "card-initiated forge sign-in succeeded",
      wake: {
        facts: {
          kind: "forge-sign-in",
          host: "github.com",
          name: "GitHub",
          card: { id: "alori-sign-in", title: "Sign in to GitHub to clone alori" },
          actionLabel: "Sign in to GitHub",
        },
      },
      words:
        '[fm-op] the captain finished signing in to GitHub (github.com) after choosing Sign in to GitHub on card "Sign in to GitHub to clone alori" (alori-sign-in). Continue from where that card left off.',
    },
  ],
  "terminal-step": [
    {
      name: "the command exited non-zero, with the end of its output (docs/required-actions.md, outside issue #399)",
      wake: {
        facts: {
          kind: "terminal-step",
          task: { id: "t-rebuild", key: "INF-7" },
          card: { id: "card-rebuild", title: "Rebuild this Mac's system" },
          computer: "Studio",
          exit: 1,
          output: "error: attribute 'darwin-rebuild' missing\n```quoted```",
        },
      },
      words:
        "[fm-op] the captain pressed Run in Terminal on step \"Rebuild this Mac's system\" (INF-7, card card-rebuild) on Studio, and the command exited with status 1. The step is offered again, as It failed is. Answer on that card: find out why, and correct the step or offer the captain what to do next.\nThe end of its output:\n````\nerror: attribute 'darwin-rebuild' missing\n```quoted```\n````",
    },
    {
      name: "the folder was off the step's version, so nothing ran",
      wake: {
        facts: {
          kind: "terminal-step",
          task: { id: "t-rebuild", key: "INF-7" },
          card: { id: "card-rebuild", title: "Rebuild this Mac's system" },
          computer: "Studio",
          refused: "folder-version",
          head: "0123456789abcdef0123456789abcdef01234567",
        },
      },
      words:
        "[fm-op] the captain pressed Run in Terminal on step \"Rebuild this Mac's system\" (INF-7, card card-rebuild) on Studio, and nothing ran: its folder is at 0123456789abcdef0123456789abcdef01234567, not the step's version. The step is offered again, as It failed is. Answer on that card: find out why, and correct the step or offer the captain what to do next.",
    },
  ],
  "device-add": [
    {
      name: "added, with the line that finished it",
      wake: {
        facts: {
          kind: "device-add",
          address: "sam@100.94.48.29",
          outcome: "added",
          name: "vps",
          deviceId: "d-7f3a",
          lines: ["vps starts running work the next time sam logs in."],
        },
      },
      words:
        '[fm-op] the captain chose on your card to add the computer at sam@100.94.48.29, and it is on the list now as vps (device id d-7f3a). The app finished with: "vps starts running work the next time sam logs in." Tell the captain it was added, with anything those words say is still to do, and offer the next step toward what they asked it for, such as moving you there when they want you to live on it.',
    },
    {
      name: "refused, with its two lines",
      wake: {
        facts: {
          kind: "device-add",
          address: "100.94.48.29",
          outcome: "refused",
          lines: [
            "Could not reach 100.94.48.29.",
            "Check its address and that it is awake, then ask again.",
          ],
        },
      },
      words:
        '[fm-op] the captain chose on your card to add the computer at 100.94.48.29, and it was not added. The app said: "Could not reach 100.94.48.29." "Check its address and that it is awake, then ask again." Tell the captain in full what happened and what it says to do, and offer the next step on one card: what those words say to try, or another way to add it.',
    },
  ],
  "project-change": [
    {
      name: "applied with a reason",
      wake: {
        facts: {
          kind: "project-change",
          outcome: "applied",
          title: "Run infinitary on Builder",
          reason: "Builder now runs its tasks.",
        },
      },
      words:
        "The captain answered the app’s project change card “Run infinitary on Builder”: applied. Builder now runs its tasks. Read the current project values before starting work. This is an outcome, not permission for another change.",
    },
    {
      name: "not now",
      wake: {
        facts: { kind: "project-change", outcome: "not-now", title: "Run infinitary on Builder" },
      },
      words:
        "The captain answered the app’s project change card “Run infinitary on Builder”: not-now. Read the current project values before starting work. This is an outcome, not permission for another change.",
    },
  ],
  "answer-missing": [
    {
      name: "a reply under a card the crewmate owns",
      wake: {
        facts: {
          kind: "answer-missing",
          askId: "ask-9",
          excerpt: "Is the wakes split done?",
          aboutCard: { id: "card-f", title: "Restructure status" },
          refusal: "crewmate-owns",
          ownedBy: "card-a",
        },
      },
      words:
        '[fm-op] Nothing took effect after the captain\'s message, so they have no answer yet. Their words, verbatim: "Is the wakes split done?". It was a reply under your card "Restructure status" (card-f). Your card was refused because the crewmate\'s card card-a is already on screen for that work: write on it with emit_card and its id. Show them the answer now with emit_card and answering true, or answer in the card\'s thread; a reaction may stand in only when the message asks for nothing. Starting, steering, stopping or closing work and changing settings are refused this turn.',
    },
    {
      name: "a reply under the first mate's own card names its thread alone (INF-5202)",
      wake: {
        facts: {
          kind: "answer-missing",
          askId: "ask-11",
          excerpt: "Is that cosmetic or legal?",
          aboutCard: { id: "card-fm-11", title: "Google sign-in ownership", messageId: 5897 },
        },
      },
      words:
        '[fm-op] Nothing took effect after the captain\'s message, so they have no answer yet. Their words, verbatim: "Is that cosmetic or legal?". It was the captain\'s message 5897, a reply under your card "Google sign-in ownership" (card-fm-11). Answer it once, in that card\'s thread: emit_card with id card-fm-11, reply and answers_message 5897. Change the card itself only when the answer changes what it says. A reaction may stand in only when the message asks for nothing. Starting, steering, stopping or closing work and changing settings are refused this turn.',
    },
    {
      name: "filed on a task, owner unnamed",
      wake: {
        facts: {
          kind: "answer-missing",
          askId: "ask-10",
          excerpt: "Is the wakes split done?",
          filedOn: TASK,
          refusal: "crewmate-owns",
        },
      },
      words:
        '[fm-op] Nothing took effect after the captain\'s message, so they have no answer yet. Their words, verbatim: "Is the wakes split done?". It was filed on task 479823ee "Restructure the wakes file". Your card was refused because the crewmate\'s card is already on screen for that work: write on it with emit_card and its id. Show them the answer now with emit_card and answering true, or answer in the card\'s thread; a reaction may stand in only when the message asks for nothing. Starting, steering, stopping or closing work and changing settings are refused this turn.',
    },
    {
      name: "a refused card",
      wake: {
        facts: {
          kind: "answer-missing",
          askId: "ask-11",
          excerpt: "Is the wakes split done?",
          refusal: "card-refused",
        },
      },
      words:
        "[fm-op] Nothing took effect after the captain's message, so they have no answer yet. Their words, verbatim: \"Is the wakes split done?\". Your card was refused. Show them the answer now with emit_card and answering true, or answer in the card's thread; a reaction may stand in only when the message asks for nothing. Starting, steering, stopping or closing work and changing settings are refused this turn.",
    },
    {
      name: "work that ended unanswered",
      wake: {
        facts: {
          kind: "answer-missing",
          askId: "ask-12",
          excerpt: "Is the wakes split done?",
          filedOn: TASK,
          workEnded: [TASK, REVIEW],
        },
      },
      words:
        '[fm-op] The work for the captain\'s message ended with no card that answers it: 479823ee "Restructure the wakes file", b9299a73 "Review: Restructure the wakes file", so they have no answer yet. Their words, verbatim: "Is the wakes split done?". It was filed on task 479823ee "Restructure the wakes file". Show them the answer the work found now with emit_card and answering true, from its record. If another task took the work over, link it as the replacement with link_tasks instead. Starting, steering, stopping or closing work and changing settings are refused this turn.',
    },
  ],
  "taken-back": [
    {
      name: "told to the turn still holding the message",
      wake: {
        facts: {
          kind: "taken-back",
          stage: "held",
          askId: "ask-21",
          excerpt: "Start a task to delete the old logs",
          sentAt: "2026-11-05T18:32:08.000Z",
          caused: [],
        },
      },
      words:
        '[fm-op] The captain took back their message ask-21, sent 2026-11-05T18:32:08.000Z. Their words, verbatim: "Start a task to delete the old logs". Do not carry out what it asked, and finish this turn without it: every call for it is refused from now on, including one that names no message. Work for another message names that message\'s ask_id. Once this turn ends, the app lists what it already caused for you to undo.',
    },
    {
      name: "after the turn, what it caused by task key and the replacement",
      wake: {
        facts: {
          kind: "taken-back",
          stage: "ended",
          askId: "ask-22",
          excerpt: "Start a task to delete the old logs",
          sentAt: "2026-11-05T18:32:08.000Z",
          caused: [
            {
              tool: "create_task",
              task: { id: "5c1e9a07", key: "INF-12", title: "Delete the old logs" },
            },
            { tool: "emit_card", ref: "card-logs" },
          ],
          replacement: "Start a task to archive the old logs",
        },
      },
      words:
        '[fm-op] The captain took back their message ask-22, sent 2026-11-05T18:32:08.000Z. Their words, verbatim: "Start a task to delete the old logs". Do not carry out what it asked. What it already caused: create_task on task 5c1e9a07 (INF-12) "Delete the old logs"; emit_card (card-logs). Undo each that came only from this message: drop a task it filed, stop a crewmate it started and keep its work, close a card it raised, tell a crewmate it steered to ignore those words, cancel a schedule it made, and retire knowledge or a direction it recorded. Set ask_id to "" on each of these calls. They replaced it with a new message: "Start a task to archive the old logs". That message is their request now: keep what it still asks for. Close with one line for the captain saying what you undid and what you cannot undo, such as a message already sent elsewhere or a merge already made.',
    },
    {
      name: "after the turn, nothing recorded",
      wake: {
        facts: {
          kind: "taken-back",
          stage: "ended",
          askId: "ask-23",
          excerpt: "Start a task to delete the old logs",
          sentAt: "2026-11-05T18:32:08.000Z",
          caused: [],
        },
      },
      words:
        '[fm-op] The captain took back their message ask-23, sent 2026-11-05T18:32:08.000Z. Their words, verbatim: "Start a task to delete the old logs". Do not carry out what it asked. The app recorded nothing it caused. Close with one line for the captain saying what you undid and what you cannot undo, such as a message already sent elsewhere or a merge already made.',
    },
  ],
};

pinWakeWords("the first mate's wakes of the captain's moves, byte for byte", CASES);

// #454: on an unsafe data reader's card, the crewmate's line in a settled
// close is the reader's words, so it reaches the first mate marked, as the
// card's title and label are (docs/agents-reach.md); a reader-data mark
// carries a fresh fence and read time, so the case reads the marks, not bytes.
describe("an unsafe data reader's card the captain's reply settled", () => {
  it("marks the crewmate's line in the answer-closed wake and leaves the captain's words as typed", () => {
    const words = renderWake({
      facts: {
        kind: "answer-closed",
        readerCard: true,
        handoff: {
          version: 1,
          event: "answer_task_closed",
          task: { id: "bc46286c", key: "INF-2625", title: "Read the issue" },
          card: { id: "card-plan", title: "Which format?" },
          choice: { id: "settled-by-reply", label: "Settled by your reply", effect: null },
          close: { status: "done", reason: "answered", actor: "captain" },
          settled: { captain: "go with JSON", crewmate: "The report exports JSON." },
        },
      },
    });
    const settled = JSON.parse(words.slice("[fm-op] ".length, words.indexOf("}\n") + 1)).settled;
    expect(settled.captain).toBe("go with JSON");
    expect(settled.crewmate).toMatch(
      /^\[\[reader-data fence=(\w+) read=[^\]]+\]\]The report exports JSON\.\[\[\/reader-data fence=\1\]\]$/,
    );
  });
});
