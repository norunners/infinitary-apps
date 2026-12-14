/**
 * The words of the first mate's wakes that `startWakes.ts` words, byte for
 * byte (INF-2625's plan, the wakes row; `tests/helpers/wakeWords.ts` says
 * why): starting work: a queued task starting or not, the captain's Start, a
 * wait that can never end or waits on a model or a computer, and a program's
 * bound and end.
 */
import {
  WAKE_AT as AT,
  type FirstmateStartWakeKind,
  pinWakeWords,
  WAKE_TASK as TASK,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";

const CASES: WordsCases<FirstmateStartWakeKind> = {
  "program-bound": [
    {
      name: "its one wording",
      wake: { facts: { kind: "program-bound", task: TASK, key: "INF-2604", bound: 29, calls: 29 } },
      words:
        "[fm-op] the program on task INF-2604 \"Restructure the wakes file\" filed 29 parts and reached its bound of 29 task() calls: its next call is held and nothing more is filed. Ask the captain on a card whether it may go on, saying what has run and the new bound you propose; on the captain's words raise it with update_task program_bound, or drop the program. Soft hold program-bound: it passes when on the captain's words the crewmate that started it raises it with start_program, or the first mate with update_task program_bound.",
    },
    {
      // INF-3022, the captain's answer "crewmate-then-first-mate": its starter hears it first.
      name: "told to the crewmate that started it, whose task is open",
      wake: {
        facts: {
          kind: "program-bound",
          task: TASK,
          key: "INF-2604",
          bound: 29,
          calls: 29,
          to: "crewmate",
        },
      },
      words:
        'Your program INF-2604 "Restructure the wakes file" filed 29 parts and reached its bound of 29 task() calls: its next call is held and nothing more is filed. Ask the captain on a card whether it may go on, saying what has run and the new bound you propose; on their words raise it with start_program program and bound, or stop it with start_program program and stop.',
    },
  ],
  "program-ended": [
    {
      name: "stopped by an error",
      wake: {
        facts: {
          kind: "program-ended",
          task: TASK,
          key: "INF-2604",
          parts: 6,
          error: "task() was refused: the project is not set up",
        },
      },
      words:
        '[fm-op] the program on task INF-2604 "Restructure the wakes file" stopped after 6 parts: task() was refused: the project is not set up. Nothing more of it runs; tell the captain what stopped it.',
    },
    {
      name: "finished with a result and a branch",
      wake: {
        facts: {
          kind: "program-ended",
          task: TASK,
          key: "INF-2604",
          parts: 29,
          result: { files: 39, over: 0 },
          branch: "INF-2760",
        },
      },
      words:
        '[fm-op] the program on task INF-2604 "Restructure the wakes file" finished after 29 parts. Its result, as declared: {"files":39,"over":0} Its branch is INF-2760\'s last commit: work that ships it names INF-2760 in branch_from.',
    },
    {
      name: "finished with nothing returned",
      wake: { facts: { kind: "program-ended", task: TASK, key: "INF-2604", parts: 2 } },
      words:
        '[fm-op] the program on task INF-2604 "Restructure the wakes file" finished after 2 parts. Its script returned no branch, so there is nothing to ship.',
    },
  ],
  // A start the first mate asked for ended in a wait its tile does not name (INF-3060).
  "asked-start-waits": [
    {
      name: "its computer is out of reach",
      wake: {
        facts: {
          kind: "asked-start-waits",
          task: TASK,
          words: "It waits for Builder, which is out of reach. It never runs on this Mac instead.",
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file", which you started, has not started yet. It waits for Builder, which is out of reach. It never runs on this Mac instead.',
    },
  ],
  // INF-8950 finding 2: one wake per computer and level a spent allowance stopped starts on.
  "spent-start": [
    {
      name: "a model signed in there has room",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "Mac mini",
          providers: "Claude",
          level: "hard",
          resetsAt: AT + 7_200_000,
          room: ["Claude Haiku 5.5", "GPT-5.5"],
          tasks: [
            { ...TASK, key: "INF-2604" },
            { id: "5e1f0a2c", key: "INF-2605", title: "Port the settings screen" },
          ],
        },
      },
      words:
        '[fm-op] Mac mini\'s Claude allowance for hard tasks is spent until Thu, Nov 5, 12:32 PM PST, so these tasks could not start and are open with nothing running: INF-2604 "Restructure the wakes file", INF-2605 "Port the settings screen". The app put up its own card asking the captain whether to run them on Claude Haiku 5.5 or GPT-5.5 until the reset, or to wait for Claude; the captain\'s choice there also covers later work it stops. Raise no card of your own about it, and start none of them again unless the captain asks you to. The card goes by itself once they start or the allowance is back. When the captain answers it in words, pass their answer with app_change spent-start.',
    },
    {
      // INF-9185 F2, the captain's pick b, as INF-10774's review answer keeps it for Run on: with no reset reading, a model chosen runs only the listed tasks, while Wait also holds later stops until room returns.
      name: "a model has room and no reading says when it resets",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "Mac mini",
          providers: "Claude",
          level: "hard",
          room: ["Claude Haiku 5.5"],
          tasks: [{ ...TASK, key: "INF-2604" }],
        },
      },
      words:
        '[fm-op] Mac mini\'s Claude allowance for hard tasks is spent, so these tasks could not start and are open with nothing running: INF-2604 "Restructure the wakes file". The app put up its own card asking the captain whether to run them on Claude Haiku 5.5, or to wait for Claude; no reading says when it resets, so a model the captain chooses there runs only these tasks, while Wait also holds later work it stops until a reading shows the allowance back. Raise no card of your own about it, and start none of them again unless the captain asks you to. The card goes by itself once they start or the allowance is back. When the captain answers it in words, pass their answer with app_change spent-start.',
    },
    {
      name: "nothing signed in there has room",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "This computer",
          providers: "Claude",
          level: "hard",
          room: [],
          tasks: [{ ...TASK, key: "INF-2604" }],
        },
      },
      words:
        "[fm-op] This computer's Claude allowance for hard tasks is spent, so these tasks could not start and are open with nothing running: INF-2604 \"Restructure the wakes file\". No other model signed in there has room, and the app's own note says so; raise no card of your own about it. No reading says when it resets; update_task start_now tries one again.",
    },
    {
      name: "the allowance reset before the captain answered",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "Mac mini",
          providers: "Claude",
          level: "hard",
          resetsAt: AT + 7_200_000,
          room: ["Claude Haiku 5.5"],
          tasks: [{ ...TASK, key: "INF-2604" }],
          reset: true,
        },
      },
      words:
        '[fm-op] Mac mini\'s Claude allowance for hard tasks reset. These tasks it stopped are still open with nothing running: INF-2604 "Restructure the wakes file". update_task start_now starts each one you still want.',
    },
    {
      // INF-10769, every approach (2): a reading shows the allowance back before its predicted reset.
      name: "a reading showed room before the reset",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "Mac mini",
          providers: "Claude",
          level: "hard",
          resetsAt: AT + 7_200_000,
          room: ["Claude Haiku 5.5"],
          tasks: [{ ...TASK, key: "INF-2604" }],
          reset: true,
          back: true,
        },
      },
      words:
        '[fm-op] Mac mini\'s Claude allowance for hard tasks has room again before its reset. These tasks it stopped are still open with nothing running: INF-2604 "Restructure the wakes file". update_task start_now starts each one you still want.',
    },
    {
      // INF-10769, the captain's decline answer: "Wait for Claude: your first mate starts them at the reset".
      name: "the allowance reset after the captain chose Wait",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "Mac mini",
          providers: "Claude",
          level: "hard",
          resetsAt: AT + 7_200_000,
          room: ["Claude Haiku 5.5"],
          tasks: [{ ...TASK, key: "INF-2604" }],
          reset: true,
          waited: true,
        },
      },
      words:
        "[fm-op] Mac mini's Claude allowance for hard tasks reset. These tasks it stopped are still open with nothing running: INF-2604 \"Restructure the wakes file\". The captain chose Wait for Claude on the app's card, so start each of them now with update_task start_now.",
    },
    {
      // INF-9185 F4, INF-10769: a later start after Wait is told on its own, naming the captain's choice.
      name: "a later start after the captain chose Wait",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "Mac mini",
          providers: "Claude",
          level: "hard",
          resetsAt: AT + 7_200_000,
          room: ["Claude Haiku 5.5"],
          tasks: [{ ...TASK, key: "INF-2606" }],
          left: true,
        },
      },
      words:
        "[fm-op] Mac mini's Claude allowance for hard tasks is spent until Thu, Nov 5, 12:32 PM PST, so this task could not start and is open with nothing running: INF-2606 \"Restructure the wakes file\". The captain chose Wait for Claude on the app's card for the work it stops there, so raise no card of your own about it and leave it stopped: the app tells you when that allowance is back, then start it.",
    },
    {
      // INF-9362 F34, the captain's pick b: Run on starts only the listed tasks that may use the model.
      name: "listed tasks the captain's Run on model did not fit",
      wake: {
        facts: {
          kind: "spent-start",
          at: AT,
          who: "Mac mini",
          providers: "Claude",
          level: "hard",
          resetsAt: AT + 7_200_000,
          room: ["Claude Haiku 5.5"],
          tasks: [{ ...TASK, key: "INF-2607" }],
          notOn: "Claude Haiku 5.5",
        },
      },
      words:
        "[fm-op] The captain chose Run on Claude Haiku 5.5 on the app's card for Mac mini's Claude allowance for hard tasks, which is spent until Thu, Nov 5, 12:32 PM PST, but these tasks it stopped found no room on Claude Haiku 5.5 where they run, such as when their project does not use that model's account, so the app left them on their usual route, open with nothing running: INF-2607 \"Restructure the wakes file\". The app tells you once the allowance resets; raise no card of your own about them, and start none of them again before then unless the captain asks you to.",
    },
  ],
  "queued-started": [
    {
      // A start behind the first mate's answer (INF-3060).
      name: "one the first mate started, on the model named",
      wake: {
        facts: {
          kind: "queued-started",
          task: TASK,
          model: { named: "claude-opus-5-5", took: "claude-opus-5-5" },
          asked: true,
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file", which you started, is running now, on claude-opus-5-5.',
    },
    {
      name: "on the model named",
      wake: {
        facts: {
          kind: "queued-started",
          task: TASK,
          model: { named: "claude-opus-5-5", took: "claude-opus-5-5" },
        },
      },
      words:
        '[fm-op] queued task 479823ee "Restructure the wakes file" started - its wait ended. A crewmate is working on it now, on claude-opus-5-5.',
    },
    {
      name: "with no model",
      wake: { facts: { kind: "queued-started", task: TASK } },
      words:
        '[fm-op] queued task 479823ee "Restructure the wakes file" started - its wait ended. A crewmate is working on it now.',
    },
  ],
  "queued-start-failed": [
    {
      // A start behind the first mate's answer (INF-3060).
      name: "one the first mate started",
      wake: {
        facts: {
          kind: "queued-start-failed",
          task: TASK,
          error: "no account can run it",
          asked: true,
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file", which you started, could not start: no account can run it',
    },
    {
      // Still open, waiting for its go (the captain's answer on INF-3075's review).
      name: "one the first mate started, still open",
      wake: {
        facts: {
          kind: "queued-start-failed",
          task: TASK,
          error: "No eligible account can serve the selected model now.",
          asked: true,
          open: true,
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file", which you started, could not start: No eligible account can serve the selected model now. It is still open with nothing running, so spawn no replacement: update_task start_now tries it again, or update_task drop removes it.',
    },
    {
      name: "on the captain's Start",
      wake: {
        facts: {
          kind: "queued-start-failed",
          task: TASK,
          error: "no account can run it",
          by: "captain",
        },
      },
      words:
        '[fm-op] the captain pressed Start on task 479823ee "Restructure the wakes file", and it could not start: no account can run it',
    },
    {
      name: "on its own wait",
      wake: { facts: { kind: "queued-start-failed", task: TASK, error: "no account can run it" } },
      words:
        '[fm-op] queued task 479823ee "Restructure the wakes file" could not start: no account can run it',
    },
  ],
  "captain-start": [
    {
      name: "start",
      wake: {
        facts: {
          kind: "captain-start",
          task: { ...TASK, key: "INF-2696" },
          move: "start",
          at: AT,
          from: "task-card",
        },
      },
      words:
        '[fm-op] the captain pressed Start on task 479823ee INF-2696 "Restructure the wakes file". It shows Starting and waits for you. Apply every standing direction that bears on it with update_task (merging, delivery, care, model, runs_on), passing direction with each direction\'s id, then update_task start_now. Never decline their Start; if no direction applies, just start_now.',
    },
    {
      // The captain's choice on the plan chain's review: Start on a saved plan's build behaves as
      // Approve and build on the plan's card.
      name: "start on a saved plan's build",
      wake: {
        facts: {
          kind: "captain-start",
          task: { id: "5d1c0a42", key: "INF-7402", title: "Build the saved plan: sign-in" },
          move: "start",
          at: AT,
          savedPlan: { id: "8e2f6b10", key: "INF-7390", title: "Plan the sign-in" },
        },
      },
      words:
        '[fm-op] the captain pressed Start on task 5d1c0a42 INF-7402 "Build the saved plan: sign-in", the saved build of plan INF-7390 "Plan the sign-in", whose card declared parts. It shows Starting and waits for you. Their Start approves that plan as Approve and build would have: call update_task start_plan on INF-7390, with changes for any words the captain sent when saving, and no start_now; start_plan files the plan\'s parts in place of INF-7402.',
    },
    {
      name: "queue",
      wake: {
        facts: { kind: "captain-start", task: { ...TASK, key: "INF-2696" }, move: "queue", at: AT },
      },
      words:
        '[fm-op] the captain queued task 479823ee INF-2696 "Restructure the wakes file". Apply every standing direction that bears on it with update_task (merging, delivery, care, model, runs_on), passing direction with each direction\'s id. Do not start it: the host starts it when its wait ends.',
    },
  ],
  // The captain's "shouldn't queued starts still go through first mate?" (INF-9500's plan):
  // the ready sweep's first start asks for the first mate's go, which may hold it only on a
  // direction about when such work starts.
  "ready-start": [
    {
      name: "its one wording",
      wake: { facts: { kind: "ready-start", task: { ...TASK, key: "INF-2696" }, at: AT } },
      words:
        '[fm-op] queued task 479823ee INF-2696 "Restructure the wakes file" is ready to start for the first time. It shows Starting and waits for you. Apply every standing direction that bears on it with update_task (merging, delivery, care, model, runs_on), passing direction with each direction\'s id, then update_task start_now. Hold it only when a direction says when such work starts: update_task start_policy on-request with that reason, or link it to the task it waits on. If no direction applies, just start_now; a turn that does neither starts it as it is.',
    },
  ],
  // INF-8452, the captain's "assigned to first mate": a start the first mate
  // did not make hands it the task, with its goal and how it closes.
  "firstmate-task-handed": [
    {
      name: "the captain's Start",
      wake: {
        facts: {
          kind: "firstmate-task-handed",
          task: { id: "6a0c71d2", key: "INF-8460", title: "Delete the batch repair rule" },
          goal: "Automation no longer has the rule that started a repair when a merge batch failed.",
          by: "captain",
        },
      },
      words:
        '[fm-op] the captain pressed Start on task 6a0c71d2 INF-8460 "Delete the batch repair rule", which is assigned to you. It is yours now and no crewmate starts on it. Its goal: Automation no longer has the rule that started a repair when a merge batch failed. Do it with your own tools, then close it with settle_task done, why finished, with evidence of what you changed and what shows it, and a closing sentence naming it; drop it with update_task drop and a reason when other work covers it.',
    },
    {
      name: "the ready sweep, once its waits closed",
      wake: {
        facts: {
          kind: "firstmate-task-handed",
          task: { id: "6a0c71d2", key: "INF-8460", title: "Delete the batch repair rule" },
          goal: "Automation no longer has the rule that started a repair when a merge batch failed.",
          by: "host",
        },
      },
      words:
        '[fm-op] task 6a0c71d2 INF-8460 "Delete the batch repair rule", assigned to you, is ready: nothing it waits for is still open. It is yours now and no crewmate starts on it. Its goal: Automation no longer has the rule that started a repair when a merge batch failed. Do it with your own tools, then close it with settle_task done, why finished, with evidence of what you changed and what shows it, and a closing sentence naming it; drop it with update_task drop and a reason when other work covers it.',
    },
  ],
  "build-row-filed": [
    {
      name: "kept for later",
      wake: {
        facts: {
          kind: "build-row-filed",
          task: { id: "b9299a73", key: "INF-2697" },
          reader: { id: TASK.id, key: "INF-2696" },
          issue: 7,
          url: "https://github.com/octo/meter/issues/7",
          offer: "reproduce",
          choice: "later",
          start: false,
        },
      },
      words:
        "[fm-op] the captain filed an offer row from INF-2696's approval card as INF-2697, offer reproduce with choice later, kept for later: work on issue #7, https://github.com/octo/meter/issues/7, which the app read open where the project lives. That address is the app's own reading, never the reader's words; INF-2697's brief does not carry it.",
    },
    {
      name: "Start now",
      wake: {
        facts: {
          kind: "build-row-filed",
          task: { id: "b9299a73", key: "INF-2697" },
          reader: { id: TASK.id, key: "INF-2696" },
          issue: 7,
          url: "https://github.com/octo/meter/issues/7",
          offer: "plan",
          choice: "start",
          start: true,
        },
      },
      words:
        "[fm-op] the captain filed an offer row from INF-2696's approval card as INF-2697, offer plan with choice start, to start now: work on issue #7, https://github.com/octo/meter/issues/7, which the app read open where the project lives. That address is the app's own reading, never the reader's words; INF-2697's brief does not carry it.",
    },
    {
      // INF-8353's fix, part 1: the reader came from a rule's run, so the
      // filing names the rule whose prompt says how its tasks are filed.
      name: "from a reader an automation's run started",
      wake: {
        facts: {
          kind: "build-row-filed",
          task: { id: "b9299a73", key: "INF-2697" },
          reader: { id: TASK.id, key: "INF-2696" },
          issue: 7,
          url: "https://github.com/octo/meter/issues/7",
          offer: "reproduce",
          choice: "later",
          rule: { id: "5f1c2b7e-intake", name: "Outside intake" },
          start: false,
        },
      },
      words:
        "[fm-op] the captain filed an offer row from INF-2696's approval card as INF-2697, offer reproduce with choice later, kept for later: work on issue #7, https://github.com/octo/meter/issues/7, which the app read open where the project lives. That address is the app's own reading, never the reader's words; INF-2697's brief does not carry it. INF-2697's work came from a run of the automation \"Outside intake\" (rule 5f1c2b7e-intake). Follow that rule's prompt for it; if the prompt is not in your context whole, read it first with app_state read automation.rule, args {\"id\":\"5f1c2b7e-intake\"}.",
    },
  ],
  "event-watch-gone": [
    {
      // The captain's choice on the review of INF-7341's part 4: tell the first mate, who restores the rule or asks.
      name: "naming the event the gone rule watched",
      wake: {
        facts: {
          kind: "event-watch-gone",
          task: {
            id: "c41f0b2e",
            key: "INF-7352",
            title: "Add the provider's subscription sign-in",
          },
          waitsFor: "the runtime library's 1.8.0 release",
          watched: {
            integration: "github",
            event: "release_published",
            filter: { repository: "octo/runtime", at_least: "1.8.0" },
          },
        },
      },
      words:
        "[fm-op] unstarted part c41f0b2e INF-7352 \"Add the provider's subscription sign-in\" waits to start for the runtime library's 1.8.0 release, but the Automation rule watching for release_published from github (repository octo/runtime, at_least 1.8.0) is gone, so nothing will start it. If it should still wait, update_task hold with on_event naming that event watches for it again; if it should not, hold null lets it start once its other waits clear; if the captain removed the watch and their wish is unclear, ask them on a card.",
    },
    {
      name: "when no record keeps the event",
      wake: {
        facts: {
          kind: "event-watch-gone",
          task: {
            id: "c41f0b2e",
            key: "INF-7352",
            title: "Add the provider's subscription sign-in",
          },
          waitsFor: "the runtime library's 1.8.0 release",
        },
      },
      words:
        "[fm-op] unstarted part c41f0b2e INF-7352 \"Add the provider's subscription sign-in\" waits to start for the runtime library's 1.8.0 release, but the Automation rule watching for it is gone, so nothing will start it. If it should still wait, update_task hold with on_event naming the event watches for it again; if it should not, hold null lets it start once its other waits clear; if the captain removed the watch and their wish is unclear, ask them on a card.",
    },
  ],
  "dead-gate": [
    {
      name: "its one wording",
      wake: {
        facts: {
          kind: "dead-gate",
          task: { id: "b9299a73", key: "INF-2697", title: "Restructure the first mate files" },
          blocker: { ...TASK, key: "INF-2696" },
          edgeGeneration: "linked:42",
          closed: "dropped",
        },
      },
      words:
        '[fm-op] queued task b9299a73 INF-2697 "Restructure the first mate files" waits on INF-2696 "Restructure the wakes file", which was dropped, so its wait can never end; the dead edge is blocks INF-2696 -> INF-2697.',
    },
    {
      // INF-10098: with its guide read on demand, the first mate removed an outside item's dead
      // wait on this wake alone, before the captain said what the item should hear.
      name: "a side-effect task's wording names the outside work items guide",
      wake: {
        facts: {
          kind: "dead-gate",
          task: { id: "b9299a73", key: "INF-2697", title: "Tell issue #78 how it ended" },
          blocker: { ...TASK, key: "INF-2696" },
          edgeGeneration: "linked:42",
          closed: "dropped",
          sideEffect: true,
        },
      },
      words:
        '[fm-op] queued task b9299a73 INF-2697 "Tell issue #78 how it ended" waits on INF-2696 "Restructure the wakes file", which was dropped, so its wait can never end; the dead edge is blocks INF-2696 -> INF-2697. INF-2697 is a side-effect task: read the outside work items guide before you change its waits.',
    },
  ],
  "nothing-merged": [
    {
      // INF-7198's plan, part 3: a side-effect task whose every wait closed with nothing merged.
      name: "its one wording",
      wake: {
        facts: {
          kind: "nothing-merged",
          task: { id: "b9299a73", key: "INF-2697", title: "Tell issue #78 how it ended" },
          waits: [
            { id: "c1d2e3f4", key: "INF-2695", title: "Reproduce issue #78", closed: "answered" },
            { ...TASK, key: "INF-2696", closed: "done" },
          ],
        },
      },
      words:
        '[fm-op] queued side-effect task b9299a73 INF-2697 "Tell issue #78 how it ended" stays unstarted: every task it waits on closed with nothing merged (INF-2695 "Reproduce issue #78" (answered), INF-2696 "Restructure the wakes file" (done)), so nothing has shipped for its outside action to tell. Read its goal before asking the captain: it may already record their word on what the outside item hears.',
    },
  ],
  "plan-unfiled": [
    {
      // The approved plan's chain: a missed start_plan call after a default-choice approval wakes the first mate once.
      name: "its one wording",
      wake: {
        facts: {
          kind: "plan-unfiled",
          task: { id: "b9299a73", key: "INF-2697", title: "Plan the phone checks" },
          parts: ["Fix the shared test helper", "Run the checks on both projects"],
          steps: [],
        },
      },
      words:
        "[fm-op] the captain approved plan INF-2697 \"Plan the phone checks\" with its card's default choice, and its declared parts (Fix the shared test helper, Run the checks on both projects) were never filed. Call update_task start_plan on INF-2697 now, with changes for any words the captain sent with the approval. If you already filed that work by hand, file nothing more and say so in your next turn's report.",
    },
    {
      // The reminder names only what the plan card declared: a plan of steps alone names no parts.
      name: "a plan of steps alone",
      wake: {
        facts: {
          kind: "plan-unfiled",
          task: { id: "c41a0e52", key: "INF-2698", title: "Plan the provider sign-in" },
          parts: [],
          steps: ["Ask the provider to approve the app's sign-in client"],
        },
      },
      words:
        "[fm-op] the captain approved plan INF-2698 \"Plan the provider sign-in\" with its card's default choice, and its declared steps for the captain (Ask the provider to approve the app's sign-in client) were never filed. Call update_task start_plan on INF-2698 now, with changes for any words the captain sent with the approval. If you already filed that work by hand, file nothing more and say so in your next turn's report.",
    },
    {
      // The captain's choice on the plan chain's review: a saved plan's Start that start_plan never
      // answered starts nothing whole, as a missed call after Approve and build files nothing else.
      name: "a saved build's Start",
      wake: {
        facts: {
          kind: "plan-unfiled",
          task: { id: "8e2f6b10", key: "INF-7390", title: "Plan the sign-in" },
          parts: ["Add the sign-in guard"],
          steps: [],
          savedBuild: { id: "5d1c0a42", key: "INF-7402", title: "Build the saved plan: sign-in" },
        },
      },
      words:
        '[fm-op] the captain pressed Start on INF-7402 "Build the saved plan: sign-in", the saved build of plan INF-7390 "Plan the sign-in", which approves that plan; INF-7402 was not started, and the plan\'s declared parts (Add the sign-in guard) were never filed. Call update_task start_plan on INF-7390 now, with changes for any words the captain sent when saving, then drop INF-7402. If you already filed that work by hand, file nothing more and say so in your next turn\'s report.',
    },
  ],
  "plan-parts-wait": [
    {
      // INF-7341's plan, part 2: work waiting on an answered plan whose declared parts were never filed.
      name: "a plan never filed",
      wake: {
        facts: {
          kind: "plan-parts-wait",
          task: { id: "b9299a73", key: "INF-2697", title: "Announce the Gemini sign-in" },
          plans: [
            {
              id: "c1d2e3f4",
              key: "INF-2695",
              title: "Plan the Gemini sign-in",
              filed: false,
              parts: ["Add the sign-in guard", "Add the Gemini sign-in"],
            },
          ],
        },
      },
      words:
        '[fm-op] queued task b9299a73 INF-2697 "Announce the Gemini sign-in" stays unstarted: it waits on plan INF-2695 "Plan the Gemini sign-in", whose declared parts (Add the sign-in guard, Add the Gemini sign-in) were never filed. A plan\'s answer is not the work its parts do, so the wait moves to the parts when start_plan files them. Call update_task start_plan on an unfiled plan the captain approved; a plan saved for later files its parts when the captain starts its saved build, so leave the task waiting. Otherwise link the work that builds the plan, drop the task, or start it with update_task start_now on the captain\'s word.',
    },
    {
      // The same part: an approval whose words dropped every part filed nothing for the wait to move to.
      name: "an approval that filed no part",
      wake: {
        facts: {
          kind: "plan-parts-wait",
          task: { id: "b9299a73", key: "INF-2697", title: "Announce the Gemini sign-in" },
          plans: [
            {
              id: "c1d2e3f4",
              key: "INF-2695",
              title: "Plan the Gemini sign-in",
              filed: true,
              parts: [],
            },
          ],
        },
      },
      words:
        '[fm-op] queued task b9299a73 INF-2697 "Announce the Gemini sign-in" stays unstarted: it waits on plan INF-2695 "Plan the Gemini sign-in", whose approval filed none of its declared parts. A plan\'s answer is not the work its parts do, and no filed part takes this wait, so link the work that builds the plan, drop the task, or start it with update_task start_now on the captain\'s word.',
    },
    {
      // The same part: a filed part that needs the waiter cannot take its wait.
      name: "filed parts that need the waiter",
      wake: {
        facts: {
          kind: "plan-parts-wait",
          task: { id: "b9299a73", key: "INF-2697", title: "Announce the Gemini sign-in" },
          plans: [
            {
              id: "c1d2e3f4",
              key: "INF-2695",
              title: "Plan the Gemini sign-in",
              filed: true,
              parts: ["INF-2701"],
            },
          ],
        },
      },
      words:
        '[fm-op] queued task b9299a73 INF-2697 "Announce the Gemini sign-in" stays unstarted: it waits on plan INF-2695 "Plan the Gemini sign-in", whose filed parts (INF-2701) cannot take its wait without closing a cycle. A plan\'s answer is not the work its parts do, and no filed part takes this wait, so link the work that builds the plan, drop the task, or start it with update_task start_now on the captain\'s word.',
    },
  ],
  "reasoning-wait": [
    {
      name: "a class no model sits in",
      wake: {
        facts: {
          kind: "reasoning-wait",
          task: TASK,
          requested: "premium",
          served: "high",
          empty: true,
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file" needs a premium model and no model is placed at premium, so no quota reset will start it; it waits until one is placed at premium in Settings → Intelligence → Models unless you say otherwise, and a high model could serve it now.',
    },
    {
      name: "a class whose models read text only, for a task with pictures",
      wake: {
        facts: {
          kind: "reasoning-wait",
          task: TASK,
          requested: "premium",
          served: "high",
          pictures: true,
        },
      },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file" needs a premium model and none there reads the pictures it carries, so no quota reset will start it; it waits until a model that reads pictures is placed at premium in Settings → Intelligence → Models unless you say otherwise, and a high model could serve it now.',
    },
    {
      name: "a class out of quota",
      wake: { facts: { kind: "reasoning-wait", task: TASK, requested: "high" } },
      words:
        '[fm-op] task 479823ee "Restructure the wakes file" needs a high model and none has quota right now; it waits on the high quota reset unless you say otherwise, and the default model could serve it now.',
    },
  ],
  "system-wait": [
    {
      name: "its one wording",
      wake: {
        facts: {
          kind: "system-wait",
          task: { ...TASK, key: "INF-2696" },
          required: ["linux"],
          computers: [
            { name: "This Mac", system: "macos" },
            { name: "Studio", system: "macos" },
          ],
        },
      },
      words:
        '[fm-op] queued task 479823ee INF-2696 "Restructure the wakes file" requires Linux, and no computer runs it: This Mac runs macOS, Studio runs macOS. No room or reading ends this wait: it starts once a computer that runs Linux is paired and in reach, or once what it requires changes (update_task placement_requirements).',
    },
  ],
  "named-model-wait": [
    {
      name: "its one wording",
      wake: {
        facts: {
          kind: "named-model-wait",
          task: { ...TASK, key: "INF-2696" },
          model: "claude-fable-5-2",
        },
      },
      words: `[fm-op] queued task 479823ee INF-2696 "Restructure the wakes file" was asked to run on claude-fable-5-2, and no computer it may run on serves it now, as far as their models could be read, so it waits instead of starting on another model. When claude-fable-5-2 is no model's key but an everyday name that fits one placed model in models_by_intelligence_bucket better than any other, or, when no placed model fits, one off model in app_state read models.offered better than any other, set that key with update_task override_model_id and start_now without asking. Otherwise, as when claude-fable-5-2 is itself a model's key, two models fit it equally or none does, ask the captain on a card whether to keep waiting for claude-fable-5-2, such as until they sign in to it on a computer, or to run it on another model: on their words, update_task override_model_id names the model they choose, or clears it with an empty value so the app picks, with start_now.`,
    },
  ],
  "computer-left-out": [
    {
      name: "a widened chip and system, waiting",
      wake: {
        facts: {
          kind: "computer-left-out",
          task: { ...TASK, key: "INF-2696" },
          project: { id: "b3483155", name: "infinitary" },
          computer: { name: "Builder", system: "linux", chip: "x64" },
          reasons: [
            { kind: "system", runs: "linux", heldTo: ["macos"] },
            { kind: "chip", runs: "x64", heldTo: ["arm64"], heldOn: "macos" },
          ],
          widened: { systems: ["macos", "linux"], chips: ["arm64", "x64"] },
        },
      },
      words:
        '[fm-op] Automatic left Builder out of project "infinitary" when it compared computers for task 479823ee INF-2696 "Restructure the wakes file": Builder runs Linux, and neither the project nor the task declares a system, so the task was held to this computer\'s macOS; Builder runs on Intel or AMD (x64), and neither the project nor the task declares a chip, so the task was held to this computer\'s Apple silicon (arm64). The task waits. No room or reading changes this. Ask the captain once whether Builder may run this project\'s tasks: propose app_change project-settings for b3483155 with changes {"placementRequirements":{"systems":["macos","linux"],"chips":["arm64","x64"]}}, without on_words and with this wake as evidence, so the app\'s exact-change card asks them with Apply change as its default. Never apply it on your own judgment. Runs on stays Automatic, a started task stays where it is, and the project\'s next tasks compare Builder equally. You hear this once for this project, computer and reason.',
    },
    {
      name: "missing programs and no access, taken elsewhere",
      wake: {
        facts: {
          kind: "computer-left-out",
          task: { ...TASK, key: "INF-2696" },
          project: { id: "b3483155", name: "infinitary" },
          computer: { name: "Builder" },
          took: "This Mac",
          reasons: [{ kind: "programs", missing: ["pnpm", "xcodebuild"] }, { kind: "project" }],
        },
      },
      words:
        '[fm-op] Automatic left Builder out of project "infinitary" when it compared computers for task 479823ee INF-2696 "Restructure the wakes file": Builder does not have pnpm, xcodebuild, which this project\'s tasks require; Builder cannot reach where the project lives. This Mac took the task. No room or reading changes this. Builder takes them once pnpm, xcodebuild is installed there. Builder takes them once it can reach the project, such as by signing in there to where the project lives. You hear this once for this project, computer and reason.',
    },
  ],
};

pinWakeWords("the first mate's start wakes, byte for byte", CASES, "America/Los_Angeles");
