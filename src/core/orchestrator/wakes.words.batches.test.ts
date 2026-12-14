/**
 * The words of the wakes batches of your own queue, byte for byte
 * (`tests/helpers/wakeWords.ts` says why): the hold, the stuck batch and the batch no
 * check started on that the first mate hears, the send-back a change's own crewmate hears
 * (docs/forge.md, "Batches of your own"),
 * the one steer telling a crewmate its approved change waits in a line, and the
 * one telling it to rebuild on the open batch's version (docs/forge.md, "A change
 * rebuilt on an open batch"), and the notices that an ended approval took a change
 * out of the line (docs/forge.md, "An approval that ends while its change waits").
 */
import {
  type OwnBatchWakeKind,
  pinWakeWords,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";

const CASES: WordsCases<OwnBatchWakeKind> = {
  "batch-held": [
    {
      // INF-3759 piece 1: a failed batch of several is told once, and one repair task answers it.
      name: "a batch of two failed one check",
      wake: {
        facts: {
          kind: "batch-held",
          project: { id: "p-7a21", name: "meter" },
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          checks: ["unit-tests"],
          members: [
            { task: "MTR-12", title: "fix(meter): read the reset date" },
            { task: "MTR-14", title: "feat(meter): show the weekly window" },
          ],
        },
      },
      words:
        '[fm-op] a batch of the captain\'s approved changes is held in project "meter" (repo_id p-7a21): #31 (https://github.com/acme/meter/pull/31) at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 failed unit-tests. It carries, in order: MTR-12 "fix(meter): read the reset date", MTR-14 "feat(meter): show the weekly window". Changes approved meanwhile wait in line behind it. Start one task in that project now, with no card first and repairs_batch true in its shape, whose brief names the batch-repair skill, that pull request and that version: it accounts for every failed test against every change in the batch, then sends back the change or changes at fault, each with its reason, or fixes forward with a change it declares the batch\'s fix, or does both in one declaration, or runs the failed checks again when it judges a flake, which still gets an owner. If a task is already repairing this batch, start nothing. Put up no card about the hold: the Batches panel and Settings show who is repairing it, and Settings keeps Try again and Send back with a reason.',
    },
    {
      // INF-5097 piece 1: a held batch's repair hears each member's earlier send-backs.
      name: "a held batch whose member was sent back before",
      wake: {
        facts: {
          kind: "batch-held",
          project: { id: "p-7a21", name: "meter" },
          change: "#33",
          url: "https://github.com/acme/meter/pull/33",
          head: "9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e",
          checks: ["unit-tests"],
          members: [
            {
              task: "MTR-12",
              title: "fix(meter): read the reset date",
              sentBack: [
                {
                  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
                  reason: "Its new parser fails the date tests the batch ran.",
                  change: "#31",
                  failed: ["unit-tests"],
                  notRun: ["journeys"],
                },
                {
                  head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
                  reason: "Its repair still fails the leap-year date test.",
                  change: "#32",
                  failed: ["unit-tests"],
                  notRun: [],
                },
              ],
            },
            { task: "MTR-14", title: "feat(meter): show the weekly window" },
          ],
        },
      },
      words:
        '[fm-op] a batch of the captain\'s approved changes is held in project "meter" (repo_id p-7a21): #33 (https://github.com/acme/meter/pull/33) at 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e failed unit-tests. It carries, in order: MTR-12 "fix(meter): read the reset date", MTR-14 "feat(meter): show the weekly window". Earlier send-backs from batches: MTR-12 was sent back twice: at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 in #31: "Its new parser fails the date tests the batch ran" (never ran there: journeys); at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c in #32: "Its repair still fails the leap-year date test". Put them in the repair\'s brief, with the checks that never ran there. Changes approved meanwhile wait in line behind it. Start one task in that project now, with no card first and repairs_batch true in its shape, whose brief names the batch-repair skill, that pull request and that version: it accounts for every failed test against every change in the batch, then sends back the change or changes at fault, each with its reason, or fixes forward with a change it declares the batch\'s fix, or does both in one declaration, or runs the failed checks again when it judges a flake, which still gets an owner. If a task is already repairing this batch, start nothing. Put up no card about the hold: the Batches panel and Settings show who is repairing it, and Settings keeps Try again and Send back with a reason.',
    },
    {
      // The captain's ask that a held batch show who repairs it: a batch whose repair is
      // recorded tells the first mate to steer that task rather than start another.
      name: "a held batch whose repair is recorded",
      wake: {
        facts: {
          kind: "batch-held",
          project: { id: "p-7a21", name: "meter" },
          change: "#34",
          url: "https://github.com/acme/meter/pull/34",
          head: "3b8f6d2c05f0c2a9e41b7d3c8a6e2f9b0d4c1a7e",
          checks: ["unit-tests"],
          members: [
            { task: "MTR-12", title: "fix(meter): read the reset date" },
            { task: "MTR-14", title: "feat(meter): show the weekly window" },
          ],
          repair: "MTR-19",
        },
      },
      words:
        '[fm-op] a batch of the captain\'s approved changes is held in project "meter" (repo_id p-7a21): #34 (https://github.com/acme/meter/pull/34) at 3b8f6d2c05f0c2a9e41b7d3c8a6e2f9b0d4c1a7e failed unit-tests. It carries, in order: MTR-12 "fix(meter): read the reset date", MTR-14 "feat(meter): show the weekly window". Changes approved meanwhile wait in line behind it. MTR-19 is recorded as this batch\'s repair and is still open: steer it with this pull request and version, and start no other task. Put up no card about the hold: the Batches panel and Settings show who is repairing it, and Settings keeps Try again and Send back with a reason.',
    },
  ],
  "batch-stalled": [
    {
      // INF-9564's plan, part stuck-batch-wakes-first-mate, with the captain's stuck_wake answer
      // "Show it in red and tell your first mate once": a held batch nothing moves is told once
      // per version, naming its checks and its repair's key and state.
      name: "a held batch whose repair went idle with a check still failed",
      wake: {
        facts: {
          kind: "batch-stalled",
          project: { id: "p-7a21", name: "meter" },
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          checks: ["unit-tests", "journeys (Mac; group 2/2)"],
          repair: { task: "MTR-20", status: "active", activity: "idle" },
        },
      },
      words:
        "[fm-op] nothing moves a held batch of the captain's approved changes in project \"meter\" (repo_id p-7a21): #31 (https://github.com/acme/meter/pull/31) at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 is held for unit-tests, journeys (Mac; group 2/2), its repair MTR-20 is idle, no check of it runs and no fix joins it. The Batches panel and Settings show it as stuck, with Try again first. Read MTR-20's latest report. If it has work left on this hold, steer it with this pull request and version. If you judge that running every check again answers the hold, such as a flake or a rerun that passed only some of those checks, try the batch again with app_change's project-batch-answer, giving your reason. Otherwise tell the captain on one card what stops it. You hear this once for this version.",
    },
    {
      name: "a held batch whose repair never started",
      wake: {
        facts: {
          kind: "batch-stalled",
          project: { id: "p-7a21", name: "meter" },
          change: "its pull request",
          head: "9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e",
          checks: [],
          repair: { task: "MTR-21", status: "open", activity: null },
        },
      },
      words:
        "[fm-op] nothing moves a held batch of the captain's approved changes in project \"meter\" (repo_id p-7a21): its pull request at 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e is held for its checks, its repair MTR-21 is open and not started, no check of it runs and no fix joins it. The Batches panel and Settings show it as stuck, with Try again first. Read MTR-21's latest report. If it has work left on this hold, steer it with this pull request and version. If you judge that running every check again answers the hold, such as a flake or a rerun that passed only some of those checks, try the batch again with app_change's project-batch-answer, giving your reason. Otherwise tell the captain on one card what stops it. You hear this once for this version.",
    },
  ],
  "batch-no-checks": [
    {
      // INF-10303's plan for outside issue #355, part batch-checks-wait, spec 3: a batch version
      // with no check started two hours after its push wakes the first mate once, naming the
      // ways out: the Require pull request checks switch, a crewmate's project declaration from
      // evidence, or closing a pull request the host never started runs for.
      name: "a batch whose pull request no check started on for two hours",
      wake: {
        facts: {
          kind: "batch-no-checks",
          project: { id: "p-7a21", name: "meter" },
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          waitedMs: 2 * 60 * 60_000,
          members: ["MTR-12", "MTR-14"],
        },
      },
      words:
        "[fm-op] no check has started on a batch of the captain's approved changes in project \"meter\" (repo_id p-7a21): #31 (https://github.com/acme/meter/pull/31) at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, carrying MTR-12, MTR-14, has waited 2h since the app pushed it, and nothing counts its empty reading as no checks, so it never merges as it stands. A change's absentChecks declaration covers only its own pushed branch: the batch pull request runs the project's pull request checks. Offer the captain on one card the way that fits what you can find out: 1. if the project's pull requests run no checks, the captain turns off Require pull request checks for it (app_change's project-settings requireChecks false, on their words), and the batch merges at the app's next look; 2. if a change's crewmate holds evidence that the project's pull requests run none, steer it to declare that with check_change absentChecks project true; 3. if the project's pull request checks exist and the host never started them, as in a host outage, stop the batch with app_change's project-batch-control stop once the host runs again, which closes this pull request and puts its changes back in line, then start-now. You hear this once for this version.",
    },
  ],
  "batch-sent-back": [
    {
      // INF-3759 piece 1: a change sent back with no kept approval needs a new merge card. With no
      // batch checks carried, as for a change whose approval belongs to the project's former
      // address, there is nothing of the batch's to re-prove.
      name: "a change sent back with a reason and no batch checks",
      wake: {
        facts: {
          kind: "batch-sent-back",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          reason:
            "its approval belongs to the project's former address; confirm the change at the approved address and request fresh approval",
        },
      },
      words:
        "Your change at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 was sent back from its batch of approved changes with this reason: its approval belongs to the project's former address; confirm the change at the approved address and request fresh approval. The other changes of that batch go on without it. Repair it on your branch, push and confirm its story, then put up a new merge card for the new version: once approved it joins the project's next batch.",
    },
    {
      // INF-5097 piece 1: a second send-back names the earlier one, the never-run checks, and the kept approval.
      name: "a change sent back a second time under a kept approval",
      wake: {
        facts: {
          kind: "batch-sent-back",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          reason: "Its repair still fails the leap-year date test",
          change: "#32",
          failed: ["unit-tests"],
          notRun: ["journeys", "browser-tests"],
          earlier: [
            {
              head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
              reason: "Its new parser fails the date tests the batch ran.",
              change: "#31",
              failed: ["unit-tests"],
              notRun: ["journeys"],
            },
          ],
          approval:
            "The captain's merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c. Put up no merge card: this version's batch failed with it alone, sent it back or left it out, as the batch check's words say, and no checks override passes a batch, so there is no Merge anyway. Fix the cause in a new version and declare it with check_change conflictRepair: with impact none the approval goes ahead without a new card and the new version joins the project's next batch once its checks pass; with changed-work the approval ends and you put up a new merge card.",
        },
      },
      words:
        "Your change at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c was sent back from its batch of approved changes, #32, with this reason: Its repair still fails the leap-year date test. This is send-back 2 of this change; before this: at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 in #31: \"Its new parser fails the date tests the batch ran\" (never ran there: journeys). The batch's failed checks: unit-tests. The batch's checks that never ran to an end on it, cancelled, skipped or unfinished: journeys, browser-tests. The other changes of that batch go on without it. Run at the repaired version the checks your project's rules name for a change sent back from its batch, and the checks that never ran on it, and let them finish before you declare the repair with check_change conflictRepair or put up a new merge card for it: a repair declared with impact none rejoins the next batch with no card, and a batch can be the first place many of a project's tests run, so a repair that re-proves only the failure named can be sent back again. Repair it on your branch and push. The captain's merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c. Put up no merge card: this version's batch failed with it alone, sent it back or left it out, as the batch check's words say, and no checks override passes a batch, so there is no Merge anyway. Fix the cause in a new version and declare it with check_change conflictRepair: with impact none the approval goes ahead without a new card and the new version joins the project's next batch once its checks pass; with changed-work the approval ends and you put up a new merge card.",
    },
    {
      // INF-5097 piece 1's review: a send-back whose hold kept no never-run list says it is not known,
      // and a first send-back says "once", the captain's answer to the review.
      name: "a change sent back the first time where which checks never ran is not known",
      wake: {
        facts: {
          kind: "batch-sent-back",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          reason: "Its new parser fails the date tests the batch ran.",
          change: "#31",
          failed: ["unit-tests"],
          earlier: [],
        },
      },
      words:
        "Your change at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 was sent back from its batch of approved changes, #31, with this reason: Its new parser fails the date tests the batch ran. This change has been sent back once, this time: no earlier send-back is on its record. The batch's failed checks: unit-tests. Which of the batch's checks never ran to an end on it is not known. The other changes of that batch go on without it. Run at the repaired version the checks your project's rules name for a change sent back from its batch, and the checks that never ran on it, and let them finish before you declare the repair with check_change conflictRepair or put up a new merge card for it: a repair declared with impact none rejoins the next batch with no card, and a batch can be the first place many of a project's tests run, so a repair that re-proves only the failure named can be sent back again. Repair it on your branch, push and confirm its story, then put up a new merge card for the new version: once approved it joins the project's next batch.",
    },
  ],
  "batch-rebuild": [
    {
      // INF-6147 piece 1: a change that clashes with the open batch is rebuilt on its version at once.
      name: "a change left out for a clash with a change ahead in the open batch",
      wake: {
        facts: {
          kind: "batch-rebuild",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          reason:
            'it combines with the default branch but clashes with "feat(meter): show the weekly window", an approved change ahead of it in the batch that is not merged yet',
          change: "#34",
          url: "https://github.com/acme/meter/pull/34",
          branch: "infinitary-batch/3f9a0c1d",
          on: "9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e",
          members: [
            { task: "MTR-12", title: "fix(meter): read the reset date" },
            { task: "MTR-14", title: "feat(meter): show the weekly window" },
          ],
          approval:
            "The captain's merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c: impact none keeps it, with no new card.",
        },
      },
      words:
        'Your change at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c clashes with this project\'s open batch of approved changes, #34 (https://github.com/acme/meter/pull/34): it combines with the default branch but clashes with "feat(meter): show the weekly window", an approved change ahead of it in the batch that is not merged yet. Rebuild it on that batch\'s version now rather than waiting for the batch to merge: git fetch origin infinitary-batch/3f9a0c1d, then bring only your own commits onto 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e, resolve the clash, run your validation again and push. That version carries, in order: MTR-12 "fix(meter): read the reset date", MTR-14 "feat(meter): show the weekly window". Declare that push with check_change conflictRepair, giving 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e as newBase. The captain\'s merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c: impact none keeps it, with no new card. Once its own checks pass, the rebuilt version waits right behind that batch\'s changes, joins it if the batch is combined again before it ever holds, and goes first in the next batch as one commit of its own difference from 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e. If the batch merges first with those changes, this instruction still stands: a version rebuilt on 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e goes first in the next batch as one commit of its own difference from 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e, and you are told again only if that difference clashes. If the batch changes before it merges, follow the next instruction: it can replace the target or stop an obsolete rebuild.',
    },
    {
      // The exclusion handoff withdraws the earlier instruction when the exact approved difference fits.
      name: "the approved version fits and the rebuild in progress must stop",
      wake: {
        facts: {
          kind: "batch-rebuild",
          cancelled: true,
          head: "3fea81d337dbf8ce349ded15bf661e6502f12d0e",
          on: "58ae6ea206b56c8c1b7a4b364d5f560d4312e171",
          branch: "infinitary-batch/meter",
          members: [],
          reason: "its earlier target is obsolete",
          approval: "The approval is kept.",
        },
      },
      words:
        "Stop the rebuild on 58ae6ea206b56c8c1b7a4b364d5f560d4312e171: your approved version 3fea81d337dbf8ce349ded15bf661e6502f12d0e now fits the changed batch. Do not push or declare that rebuild. The kept merge will check its ordinary holds before returning the approved version to the line.",
    },
    {
      // INF-7484: a practice combine of the waiting line finds a clash with a change ahead in line.
      name: "a waiting change that clashes with a change ahead of it in line",
      wake: {
        facts: {
          kind: "batch-rebuild",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          reason:
            'it clashes with "feat(meter): show the weekly window", an approved change ahead of it in line for the next batch',
          waiting: "line",
          branch: "refs/infinitary/practice/3f9a0c1d",
          on: "9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e",
          members: [
            { task: "MTR-12", title: "fix(meter): read the reset date" },
            { task: "MTR-14", title: "feat(meter): show the weekly window" },
          ],
          approval:
            "The captain's merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c: impact none keeps it, with no new card.",
        },
      },
      words:
        'Your change at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c waits in line for this project\'s next batch of approved changes, and a practice combine of that batch found it clashes with the changes ahead of it: it clashes with "feat(meter): show the weekly window", an approved change ahead of it in line for the next batch. Rebuild it now rather than waiting to be left out of that batch: git fetch origin refs/infinitary/practice/3f9a0c1d, then bring only your own commits onto 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e, a practice version of the next batch, resolve the clash, run your validation again and push. That version carries, in order: MTR-12 "fix(meter): read the reset date", MTR-14 "feat(meter): show the weekly window". Declare that push with check_change conflictRepair, giving 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e as newBase. The captain\'s merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c: impact none keeps it, with no new card. Once its own checks pass, the rebuilt version goes in line right behind those changes and joins the batch that carries them as one commit of its own difference from 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e; if that batch forms before then, it goes in the next one. If one of those changes leaves the line or changes before then, you are told once to rebuild again; one of them merging is no such change, so keep rebuilding on 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e.',
    },
    {
      // INF-7484: a practice combine finds a waiting change no longer combines with the default branch.
      name: "a waiting change that no longer combines with the default branch",
      wake: {
        facts: {
          kind: "batch-rebuild",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          reason: "it no longer combines with the default branch as it is now",
          waiting: "main",
          branch: "main",
          on: "2b8d4f6a0c1e3a5c7e9b1d3f5a7c9e1b3d5f7a9c",
          members: [],
          approval:
            "The captain's merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c: impact none keeps it, with no new card.",
        },
      },
      words:
        "Your change at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c waits in line for this project's next batch of approved changes, but it no longer combines with the default branch as it is now. Bring it up to date with the branch work goes into now rather than waiting to be left out of that batch: git fetch origin main, then bring only your own commits onto 2b8d4f6a0c1e3a5c7e9b1d3f5a7c9e1b3d5f7a9c, resolve the clash, run your validation again and push. Declare that push with check_change conflictRepair, giving 2b8d4f6a0c1e3a5c7e9b1d3f5a7c9e1b3d5f7a9c as newBase. The captain's merge approval is kept and covers 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c: impact none keeps it, with no new card. Once its own checks pass, the new version takes this one's place in line.",
    },
    {
      // INF-6854: a merged batch's rebuild left the change at its version with no approval
      // covering it, so no repair can be declared and a new merge card follows.
      name: "a change still at its version when the batch it was told to rebuild on merged, unapproved",
      wake: {
        facts: {
          kind: "batch-rebuild",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          reason:
            "it clashed with a batch that has since merged, before a version of it rebuilt on that batch's version 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e arrived",
          waiting: "main",
          branch: "main",
          on: "2b8d4f6a0c1e3a5c7e9b1d3f5a7c9e1b3d5f7a9c",
          members: [],
          unapproved: true,
          approval:
            "No merge approval of the captain's covers this version any more: once the new version's own checks pass, show a new merge card.",
        },
      },
      words:
        "Your change at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c is in no batch and not in line, because no merge approval of the captain's covers it, and it clashed with a batch that has since merged, before a version of it rebuilt on that batch's version 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e arrived. Bring it up to date with the branch work goes into now: git fetch origin main, then bring only your own commits onto 2b8d4f6a0c1e3a5c7e9b1d3f5a7c9e1b3d5f7a9c, resolve the clash, run your validation again and push. No merge approval of the captain's covers this version any more: once the new version's own checks pass, show a new merge card.",
    },
  ],
  "batch-trial-failed": [
    {
      // INF-6950: a declared fix whose early run with its held batch failed hears it before approval.
      name: "the fix's own crewmate hears its run failed",
      wake: {
        facts: {
          kind: "batch-trial-failed",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          held: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          trial: "9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e",
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          checks: ["unit-tests"],
        },
      },
      words:
        "Your declared fix at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c ran in its held batch #31 (https://github.com/acme/meter/pull/31) before approval, and the batch's checks at 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e, its held version 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 plus the fix, failed: unit-tests. The batch stays held at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, and nothing merged. Read those checks on that pull request at 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e, repair the fix on your branch, still built on 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, push and confirm its story with open_change again: the batch runs its checks with the new version. An approval of 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c leaves the batch held.",
    },
    {
      // INF-6950: the held batch's repair, another task, hears the same failure.
      name: "the batch's repair hears the fix's run failed",
      wake: {
        facts: {
          kind: "batch-trial-failed",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          held: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          trial: "9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e",
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          checks: ["unit-tests"],
          fix: "MTR-14",
        },
      },
      words:
        "MTR-14's declared fix at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c ran in its held batch #31 (https://github.com/acme/meter/pull/31) before approval, and the batch's checks at 9a1e4c7b2d8f0a3e6c5b1d9f7a2e4c8b0d6f3a1e, its held version 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 plus the fix, failed: unit-tests. The batch stays held at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, and nothing merged. MTR-14's crewmate repairs the fix in a new version on 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0; account for these failures as the batch-repair skill says if they change your answer to the hold. An approval of 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c leaves the batch held.",
    },
  ],
  "batch-trial-not-started": [
    {
      // A confirmed fix whose combine left nothing out yet could not be the early run hears why.
      name: "the fix's own crewmate hears its fix does not build on the held version",
      wake: {
        facts: {
          kind: "batch-trial-not-started",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          held: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          reason:
            "the fix does not build on 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, the version the batch holds, so an early run cannot carry it as its own difference from that version; build the fix on 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 and confirm its story again for the batch's checks to run with it before approval",
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
        },
      },
      words:
        "Your declared fix at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c started no early run in its held batch #31 (https://github.com/acme/meter/pull/31): the fix does not build on 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, the version the batch holds, so an early run cannot carry it as its own difference from that version; build the fix on 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 and confirm its story again for the batch's checks to run with it before approval. Nothing was pushed, and the batch stays held at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, so no checks run with the fix before approval. An approval of 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c combines the fix with the held changes, as without an early run.",
    },
    {
      // The held batch's repair, another task, hears the same.
      name: "the batch's repair hears a held change would wait",
      wake: {
        facts: {
          kind: "batch-trial-not-started",
          head: "7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          held: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          reason:
            '"fix(chart): keep the legend inside the chart" would wait for the change it was built on, which is neither merged nor ahead of it in the batch, so the run would not carry every held change with the fix',
          change: "#31",
          url: "https://github.com/acme/meter/pull/31",
          fix: "MTR-14",
        },
      },
      words:
        'MTR-14\'s declared fix at 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c started no early run in its held batch #31 (https://github.com/acme/meter/pull/31): "fix(chart): keep the legend inside the chart" would wait for the change it was built on, which is neither merged nor ahead of it in the batch, so the run would not carry every held change with the fix. Nothing was pushed, and the batch stays held at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0, so no checks run with the fix before approval. An approval of 7c3e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c combines the fix with the held changes, as without an early run.',
    },
  ],
  "approval-left-line": [
    {
      // INF-7706 piece B: a stop ended the approval of a change left out of its batch (INF-7453).
      name: "the crewmate of a left-out change the first mate stopped",
      wake: {
        facts: {
          kind: "approval-left-line",
          lane: "crewmate",
          task: { id: "t-4f2a", key: "MTR-14", title: "fix(meter): read the reset date" },
          head: "3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          place: "left-out",
          why: "the first mate interrupted the crewmate",
          ended: "ma-7c1e:2",
        },
      },
      words:
        "The captain's merge approval of your change ended: the first mate interrupted the crewmate. Your change at 3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c was left out of its batch, and it left the line: no batch carries it, and nothing puts it back on its own. The ended approval does not carry on, even once your checks pass, and a repair declared with check_change conflictRepair keeps nothing. Finish your work, drive the checks green and put up a new merge card with show_merge_card: the captain's click puts the version it approves back in line for the next batch.",
    },
    {
      // INF-7706 piece B: the first mate hears the same end, and never to say it carries on.
      name: "the first mate, for the same stop",
      wake: {
        facts: {
          kind: "approval-left-line",
          lane: "firstmate",
          task: { id: "t-4f2a", key: "MTR-14", title: "fix(meter): read the reset date" },
          head: "3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          place: "left-out",
          why: "the first mate interrupted the crewmate",
          ended: "ma-7c1e:2",
        },
      },
      words:
        '[fm-op] The captain\'s kept merge approval of task MTR-14 "fix(meter): read the reset date" ended: the first mate interrupted the crewmate. Its change at 3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c was left out of its batch, and it left the line: no batch carries it, and nothing puts it back on its own. The ended approval does not carry on, whatever its checks read next: never tell its crewmate that it does, or that its change still waits for a batch. Its crewmate heard this too; only a new merge card the captain clicks puts the change back in line.',
    },
    {
      // INF-7706 piece B: the app's own approval under autonomy ends the same way for a change in line.
      name: "the crewmate of a change in line whose task stopped merging on its own",
      wake: {
        facts: {
          kind: "approval-left-line",
          lane: "crewmate",
          task: { id: "t-4f2a", key: "MTR-14", title: "fix(meter): read the reset date" },
          head: "3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          place: "line",
          why: "this task no longer merges on its own",
          app: true,
          ended: "ma-7c1e:3",
        },
      },
      words:
        "The app's merge approval of your change ended: this task no longer merges on its own. Your change at 3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c was in line for the next batch, and it left the line: no batch carries it, and nothing puts it back on its own. The ended approval does not carry on, even once your checks pass, and a repair declared with check_change conflictRepair keeps nothing. Finish your work, drive the checks green and put up a new merge card with show_merge_card: the captain's click puts the version it approves back in line for the next batch.",
    },
    {
      // Review finding on INF-7706 piece B: an outside pull request's review crewmate reads it
      // again and names the review; the branch is its author's, not the crew's.
      name: "the review crewmate of a left-out outside pull request the first mate stopped",
      wake: {
        facts: {
          kind: "approval-left-line",
          lane: "crewmate",
          task: { id: "t-4f2a", key: "MTR-14", title: "feat(report): add a total row" },
          head: "3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          place: "left-out",
          why: "the first mate interrupted the crewmate",
          ended: "ma-7c1e:2",
          outside: true,
        },
      },
      words:
        "The captain's merge approval of the outside pull request you review ended: the first mate interrupted the crewmate. Its version at 3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c was left out of its batch, and it left the line: no batch carries it, and nothing puts it back on its own. The ended approval does not carry on, even once its checks pass, and an update declared with check_change conflictRepair keeps nothing. Read the pull request again with check_change pull and put up a new merge card naming that review: the captain's click puts the version it approves back in line for the next batch.",
    },
  ],
  "batch-clash-merged": [
    {
      // INF-7706 piece B: the change ahead merged while no approval covered the left-out change.
      name: "a left-out change with no approval whose clash merged",
      wake: {
        facts: {
          kind: "batch-clash-merged",
          head: "3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          ahead: { task: "MTR-12", title: "feat(meter): show the weekly window" },
        },
      },
      words:
        'MTR-12 "feat(meter): show the weekly window", the approved change your change at 3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c clashed with in its batch, merged into the branch work goes into, so your change can be brought up to date now. No merge approval covers your change, so nothing puts it back in line on its own: bring only your own commits onto the branch work goes into, resolve the clash, run your validation again, push and confirm its story, then put up a new merge card with show_merge_card. The captain\'s click puts it in line for the next batch.',
    },
    {
      // Review finding on INF-7706 piece B: the outside pull request is brought up to date on its
      // author's branch, never with the crew's own commits.
      name: "a left-out outside pull request with no approval whose clash merged",
      wake: {
        facts: {
          kind: "batch-clash-merged",
          head: "3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c",
          ahead: { task: "MTR-12", title: "feat(meter): show the weekly window" },
          outside: true,
        },
      },
      words:
        "MTR-12 \"feat(meter): show the weekly window\", the approved change the outside pull request you review clashed with at 3c7e9a1f5b2d8c4a0e6f1b9d3a7c5e2f8b4d0a6c in its batch, merged into the branch work goes into, so that pull request can be brought up to date now. No merge approval covers it, so nothing puts it back in line on its own: bring it up to date on its author's branch where they allow edits, or ask its author to, then read it again with check_change pull and put up a new merge card naming that review. The captain's click puts it in line for the next batch.",
    },
  ],
  "merge-line": [
    {
      // INF-4497 finding 2: the quiet while a change waits in the batch line is told once, never flagged.
      name: "an approved change in line for the next batch",
      wake: {
        facts: {
          kind: "merge-line",
          line: "queue",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
        },
      },
      words:
        "Your change at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 is approved and waits in line for this project's next batch of approved changes. The app merges it with that batch once the batch's checks pass, so this wait is not a stall and nothing is needed from you for it: do not put up another merge card or ask the captain to merge again. If the batch leaves your change out, sends it back, or fails its checks with your change alone in it, you are woken with what to do. Finish any other remaining work, then end your turn.",
    },
    {
      // The Dec 11 stall's approved plan, part 2: a change in line behind a task out of the
      // line hears which task it waits behind, and still owes nothing.
      name: "an approved change in line behind a task out of the line",
      wake: {
        facts: {
          kind: "merge-line",
          line: "queue",
          head: "9d32fba526065ae89db7a4c0af2f768d93f68e73",
          behind: { taskId: "INF-11625", via: ["INF-11628"], wait: "checks" },
        },
      },
      words:
        "Your change at 9d32fba526065ae89db7a4c0af2f768d93f68e73 is approved and waits in line for this project's next batch of approved changes. Right now it waits for INF-11628, which waits for INF-11625, which is not in line: its checks have not all passed, so the line holds your change until that task's change is back in line or that task closes. The app merges it with that batch once the batch's checks pass, so this wait is not a stall and nothing is needed from you for it: do not put up another merge card or ask the captain to merge again. If the batch leaves your change out, sends it back, or fails its checks with your change alone in it, you are woken with what to do. Finish any other remaining work, then end your turn.",
    },
    {
      // INF-4497 finding 2: the host's own merge queue is the same kind of line.
      name: "an approved change in the host's merge queue",
      wake: {
        facts: {
          kind: "merge-line",
          line: "host-queue",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
        },
      },
      words:
        "The project's host took your change at 5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0 into the merge queue of its branch. It merges it once the queue's checks pass, and the task closes then, so this wait is not a stall and nothing is needed from you for it: do not put up another merge card or ask the captain to merge again. If the host removes it from the queue without merging it, you are woken with what to do. Finish any other remaining work, then end your turn.",
    },
  ],
};

pinWakeWords("the wakes of batches of your own, byte for byte", CASES);
