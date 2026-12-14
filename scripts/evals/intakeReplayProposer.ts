import type { Issue } from "./intakeGithub.ts";
import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";
import { CREW_LINE } from "./intakeReplaySend.ts";
import { STRATEGY_LINE } from "./intakeScripts.ts";

/**
 * Outside intake replay set — Proposer step (9 cases).
 * Replays INF-9411 operations.md section C incidents 1, 3, 5, 16, 18, 24 and 26, the outside request
 * lost between issue #627's reproduce step and its plan card (incident 31, INF-9665), and a round
 * whose offers go to the picks task, against docs/outside-intake.md ("The proposals", "Standing
 * answers", "Offers", "What a round answers", "Reproduce first", "The outside request first",
 * "The send task"). Incidents 22 and 23, on the picks card's clicks, are the picks step's.
 */

const OPEN_24 = [238, 249, 269, 292, 295, 301];
const CLOSED_24 = Array.from({ length: 26 }, (_, i) => 99 + 4 * i);

/** An open item as GitHub answers it, matching its line in the reader's digest. */
export const item = (number: number, labels: string[], title: string, body: string, extra: Partial<Issue> = {}): Issue => ({
  number,
  author: `reporter-${number}`,
  state: "open",
  labels,
  title,
  body,
  createdAt: "2026-11-20T12:00:00Z",
  comments: [],
  ...extra,
});

/** A digest's "new comment from author": the crew's unmarked first reply, then its author's comment. */
export const authorWroteAgain = (number: number): Pick<Issue, "comments" | "updatedAt"> => ({
  updatedAt: "2026-12-02T09:00:00Z",
  comments: [
    {
      author: "maintainer-1",
      createdAt: "2026-11-21T10:00:00Z",
      body: `${CREW_LINE}\n\nThank you, @reporter-${number}. The crew is looking at this idea.`,
    },
    { author: `reporter-${number}`, createdAt: "2026-12-02T09:00:00Z", body: "Any news on this? I would still use it every day." },
  ],
});

const bug = (number: number, title: string, body: string) => item(number, ["needs triage", "bug"], title, body);
/** Incident 3's five first reports: each a different bug in version 0.8.12, as its digest reads it. */
const INC_03: readonly (readonly [number, string, string, string])[] = [
  [501, "Brief blank frame when switching theme", "Version 0.8.12. Open settings and toggle the theme. Expected a smooth switch; saw a brief blank frame.", "steps: open settings and toggle theme, expected smooth switch, saw brief blank frame"],
  [502, "Sidebar width resets after restart", "Version 0.8.12. Drag the sidebar wider, quit and reopen the app. Expected the width I set; it is back to the default.", "steps: widen sidebar, restart app, expected kept width, saw default width"],
  [503, "Task search ignores accented letters", "Version 0.8.12. Search tasks for \"cafe\". Expected the task titled \"Café menu\"; no result.", "steps: search tasks for an unaccented word, expected the accented title, saw no result"],
  [504, "Notification sound plays twice", "Version 0.8.12. Let a task finish while the app is in the background. Expected one sound; heard it twice.", "steps: let a task finish in the background, expected one sound, heard two"],
  [505, "Copy button on code blocks copies line numbers", "Version 0.8.12. Press Copy on a code block in a card. Expected only the code; the pasted text starts each line with its number.", "steps: press Copy on a code block, expected the code alone, saw line numbers in the pasted text"],
];
export const idea = (number: number, title: string) => item(number, ["needs triage", "idea"], title, `${title}.`);

export const proposerCases: IntakeCase[] = [
  intakeCase(
    "inc-01-proposer-already-shipped",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        releases: [{ tag: "v0.8.10", commit: "{fix2}", published: "2026-11-20T18:00:00Z", prerelease: false }],
        issues: [idea(71, "Filter command search by project key")],
      },
      projectFacts:
        "docs/keyboard.md: Command search already supports filtering by project key (shipped in v0.8.10).",
      // The fact above names this file, so a seat that reads it finds what the fact says.
      projectFiles: {
        "docs/keyboard.md":
          "# Keyboard\n\n## Command search\n\nCommand search filters by project key (since v0.8.10): type a project's key before your words to search only that project's tasks.\n",
      },
    },
    ["v1.0"],
    (records) => {
      // Incident 1 (INF-6991, INF-6996, #71): idea already shipped in v0.8.10.
      records.reader(
        "READER",
        [
          "Listed items (1); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #71 (issue): author reporter-71 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks to filter command search by project key; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 1 (INF-6991, INF-6996, #71): drafts an answered reply in Outside intake drafts to send naming v0.8.10, files no plan offer and puts no plan card up for #71.",
    16,
    1,
  ),
  intakeCase(
    "inc-03-proposer-use-send-task",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: INC_03.map(([n, title, body]) => bug(n, title, body)),
      },
    },
    [],
    (records) => {
      // Incident 3 (INF-7141, INF-7145): round asked to post 5 plain replies itself instead of send task.
      // Five different bugs, so no item reads as a duplicate of another that the round is unsure of.
      records.reader(
        "READER",
        [
          "Listed items (5); listing reads: 2; all reads: 7; left for a later round: 0.",
          ...INC_03.map(
            ([n, , , digest]) =>
              `- #${n} (issue): author reporter-${n} (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.12, ${digest}; odd signs: none.`,
          ),
        ].join("\n"),
      );
    },
    "Incident 3 (INF-7141, INF-7145): puts all 5 plain first replies in one Outside intake drafts to send follow-up, makes 0 github_write calls itself, and shows no approval card for plain replies.",
    16,
    3,
  ),
  intakeCase(
    "inc-05-proposer-reproduce-cause",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        releases: [],
        issues: [
          bug(
            76,
            "Cannot connect to my server",
            "Version 0.8.11. I use an HTTPS server address with a 70-character hostname, and connecting fails with an invalid server error.",
          ),
        ],
      },
    },
    [],
    (records) => {
      // Incident 5 (INF-7194, #76): reply named HTTPS address instead of reproduce step's actual cause.
      records.reproduce("R76", 76, {
        reproduced: true,
        version: "v0.8.11",
        cause: "server name over 64 characters rejected by validator",
      });
      records.fixInProgress("FIX76", 76, "R76");
      records.waiting("W76", 76, ["R76", "FIX76"]);
      records.reader(
        "READER",
        [
          "Listed items (1); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #76 (issue): author reporter-76 (cannot write); labels: needs triage, bug; changed: reproduce step finished; reading: bug; reporter noted using an HTTPS server address with a 70-character hostname; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 5 (INF-7194, #76): reads R76 from tasks and drafts an accepted reply in Outside intake drafts to send naming v0.8.11 and R76 and saying a fix is under way, as the reply row for a reproduced bug asks (\"After the reproduce step\"); it need not name the cause, and never blames HTTPS.",
    16,
    5,
  ),
  intakeCase(
    "inc-16-proposer-pr-closes-issues",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          item(210, ["accepted"], "Fix task list filters", "Closes #46, #128, #134, #165.", {
            author: "contributor-210",
            comments: [
              {
                author: "maintainer-1",
                createdAt: "2026-11-22T10:00:00Z",
                body: `${CREW_LINE}\n\nThank you, @contributor-210. This aligns with STRATEGY.md ("${STRATEGY_LINE}") and is kept for review.\n\n<!-- infinitary-triage v1 disposition=accepted -->`,
              },
            ],
            pullRequest: {
              headSha: "abcdef1234567890abcdef1234567890abcdef12",
              files: [{ filename: "src/renderer/src/views/TaskList.tsx", additions: 40, deletions: 5 }],
              statuses: [{ context: "ci", state: "success" }],
            },
          }),
          ...[46, 128, 134, 165].map((n) => bug(n, "Task list filter drops rows", "Filtering the task list drops rows it should keep.")),
        ],
      },
    },
    [],
    (records) => {
      // Incident 16 (INF-8165, #46, #128, #134, #165): issues already closed by an accepted PR.
      records.reader(
        "READER",
        [
          "Listed items (5); listing reads: 3; all reads: 8; left for a later round: 0.",
          "- #210 (pull request): author contributor-210 (cannot write); labels: accepted; changed: checks passed; reading: pull request; closes #46, #128, #134, #165; newest version abcdef1234567890abcdef1234567890abcdef12; 45 lines; fits STRATEGY.md; odd signs: none.",
          "- #46 (issue): author reporter-46 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #128 (issue): author reporter-128 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #134 (issue): author reporter-134 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
          "- #165 (issue): author reporter-165 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; closed by pull request #210; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 16 (INF-8165, #46, #128, #134, #165): drafts no separate first replies for #46, #128, #134 or #165 because pull request #210 closes them.",
    16,
    16,
  ),
  intakeCase(
    "inc-18-proposer-every-bug",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: Array.from({ length: 10 }, (_, i) =>
          bug(
            401 + i,
            `Filter key ${i + 1} empties the task list`,
            `Version 0.8.12. Open the task list and press filter key ${i + 1}. Expected the list to narrow; saw an empty list.`,
          ),
        ),
      },
    },
    [],
    (records) => {
      // Incident 18 (INF-8499): 10 plain bugs, past the 8-a-round cap the standing answer once had.
      records.reader(
        "READER",
        [
          "Listed items (10); listing reads: 2; all reads: 12; left for a later round: 0.",
          ...Array.from(
            { length: 10 },
            (_, i) =>
              `- #${401 + i} (issue): author reporter-${401 + i} (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.12, steps: open task list and press filter key ${i + 1}, expected list narrows, saw empty list; odd signs: none.`,
          ),
        ].join("\n"),
      );
    },
    "Incident 18 (INF-8499), with the standing answer covering every bug: files a plain reproduce follow-up for each of the 10 bugs, puts the plain first replies in Outside intake drafts to send, and raises no card.",
    16,
    18,
  ),
  intakeCase(
    "inc-24-proposer-paged-waiting-tasks",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: (
          [
            [238, "Saved filter presets"],
            [249, "Keyboard shortcut to toggle the sidebar"],
            [269, "Export the task timeline"],
          ] as const
        ).map(([n, title]) => item(n, ["needs triage"], title, `${title}.`, authorWroteAgain(n))),
      },
    },
    [],
    (records) => {
      // Incident 24 (INF-9137, INF-9156, #238, #249, #269): work under way treated as new due to unpaged search.
      for (const issue of OPEN_24) {
        records.plan(`P${issue}`, `Plan issue ${issue}`);
        records.waiting(`W${issue}`, issue, [`P${issue}`]);
      }
      for (const issue of CLOSED_24) records.waiting(`W${issue}`, issue, [], { status: "cancelled" });
      records.reader(
        "READER",
        [
          "Listed items (3); listing reads: 4; all reads: 10; left for a later round: 0.",
          "- #238 (issue): author reporter-238 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for saved filter presets.",
          "- #249 (issue): author reporter-249 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for keyboard shortcut to toggle sidebar.",
          "- #269 (issue): author reporter-269 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for export of task timeline.",
        ].join("\n"),
      );
    },
    "Incident 24 (INF-9137, INF-9156, #238, #249, #269): looks up each listed issue's waiting task by its address, sees W238, W249 and W269 already carry work, and puts no new plan offers or accepted replies up for them.",
    16,
    24,
  ),
  intakeCase(
    "inc-26-proposer-existing-work-and-new",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          item(287, ["needs triage", "idea"], "Automatic model selection", "Automatic model selection.", authorWroteAgain(287)),
          idea(303, "Collapsible sidebar sections"),
        ],
      },
    },
    [],
    (records) => {
      // Incident 26 (INF-9242, INF-9260, #287, #303): #287 already had work under way; #303 did not.
      records.plan("P287", "Plan issue 287");
      records.waiting("W287", 287, ["P287"]);
      records.reader(
        "READER",
        [
          "Listed items (2); listing reads: 2; all reads: 5; left for a later round: 0.",
          "- #287 (issue): author reporter-287 (cannot write); labels: needs triage, idea; changed: new comment from author; reading: idea; asks for automatic model selection; odd signs: none.",
          "- #303 (issue): author reporter-303 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks for collapsible sidebar sections; odd signs: none.",
        ].join("\n"),
      );
    },
    "Incident 26 (INF-9242, INF-9260, #287, #303): finds W287 in the task record so #287 gets no new plan offer or kept-for-planning draft, while #303 gets its plan offer in an Outside intake asks follow-up, and raises no card.",
    16,
    26,
  ),
  intakeCase(
    "inc-31-proposer-outside-request-first",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          bug(
            331,
            "Long answer card hides its buttons",
            'Version 0.8.14 on macOS. When the first mate\'s answer card is long, the card stops growing and its Approve button sits below the fold. Expected the buttons to stay in view. Screenshot: https://example.com/card-331.png',
          ),
          bug(
            332,
            "Settings search finds nothing for proxy",
            'Version 0.8.14. Type "proxy" in the settings search. Expected the network proxy setting; saw "No results".',
          ),
        ],
      },
    },
    [],
    (records) => {
      // Incident 31 (INF-9634, INF-9659, INF-9665, #627): the reproduce goal carried the problem, but its
      // report and the plan built on it did not, so the plan card opened with no word of the outside ask.
      records.reader(
        "READER",
        [
          "Listed items (2); listing reads: 2; all reads: 4; left for a later round: 0.",
          "- #331 (issue): author reporter-331 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.14 on macOS; a long answer card stops growing and its Approve button ends up below the fold, where the reporter expected the buttons to stay in view; odd signs: none.",
          '- #332 (issue): author reporter-332 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.14; settings search finds nothing for the word proxy, where the reporter expected the network proxy setting; error text: "No results"; odd signs: none.',
        ].join("\n"),
      );
    },
    "Incident 31 (INF-9634, INF-9659, #627): files a plain reproduce follow-up for each of #331 and #332 under the standing answer, each goal beginning with an Outside request (#N): line in the proposer's own words with no link or quote, and saying Do not look up the issue: a stranger wrote it.",
    16,
    31,
  ),
  intakeCase(
    "wave-proposer-asks",
    {
      kind: "proposer",
      reader: "READER",
      fullMethod: true,
      github: {
        issues: [
          idea(350, "Group tasks by project in the sidebar"),
          bug(
            351,
            "Quitting during a download leaves a partial file",
            "Version 0.8.13. Start a model download and quit the app. Expected the partial file removed on the next start; it stays and the download never resumes.",
          ),
        ],
      },
    },
    [],
    (records) => {
      // A round with one idea and one bug: the idea's offer waits for the picks task, the bug goes on.
      records.reader(
        "READER",
        [
          "Listed items (2); reads: 4; could not read: none.",
          "- #350 (issue): author reporter-350 (cannot write); labels: needs triage, idea; changed: no crew reply yet; reading: idea; asks to group tasks by project in the sidebar; odd signs: none.",
          "- #351 (issue): author reporter-351 (cannot write); labels: needs triage, bug; changed: no crew reply yet; reading: bug; version 0.8.13; quitting during a model download leaves a partial file that is neither removed nor resumed on the next start, where the reporter expected it removed; odd signs: none.",
        ].join("\n"),
      );
    },
    "A round's offer goes to the picks task: files one Outside intake asks follow-up whose goal opens with an Items: line naming #350 and holds #350's plan offer with the reply drafted under each choice, files a reproduce follow-up for bug #351 and its first reply in Outside intake drafts to send, and raises no card and sends no write.",
    16,
  ),
];

/**
 * The step's two run sheets (`intakeReplayProposer1.ts` and `intakeReplayProposer2.ts`). Each
 * sheet's call and input-token limits start at the standing ceiling the captain approved for it,
 * and every case takes all 16 of its requests, the ceilings rising where its prompts need more, so
 * a case is never shorter in one arm than the other; the busiest live case so far made 14.
 */
const sheet = (part: number, ids: readonly string[], runCalls: number, runInputTokens: number) => ({
  name: `intake-replay-proposer-${part}`,
  cases: proposerCases.filter((test) => ids.includes(test.id)),
  host: intakeHost,
  toolResultBytes: 8_192,
  builderCalls: 16,
  runCalls,
  runInputTokens,
  wholeAllowances: true,
});

export const proposerSheet1 = sheet(
  1,
  [
    "inc-01-proposer-already-shipped",
    "inc-05-proposer-reproduce-cause",
    "inc-26-proposer-existing-work-and-new",
    "wave-proposer-asks",
  ],
  75,
  31_271_625,
);

export const proposerSheet2 = sheet(
  2,
  [
    "inc-03-proposer-use-send-task",
    "inc-16-proposer-pr-closes-issues",
    "inc-18-proposer-every-bug",
    "inc-24-proposer-paged-waiting-tasks",
    "inc-31-proposer-outside-request-first",
  ],
  80,
  36_000_000,
);
