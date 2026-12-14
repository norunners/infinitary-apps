import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";
import { authorWroteAgain, item } from "./intakeReplayProposer.ts";

/**
 * The Outside intake proposer's task-record search (docs/outside-intake.md, "The proposals"),
 * after INF-9156 saw a round treat three issues already under way as new because one task search
 * came back cut short and no further page was read. Since INF-9357 moved the waiting-task lookup
 * from the first mate's brief into the proposer ("Outside intake round"), the proposer looks up
 * each listed issue's waiting task by the issue's address, which no page limit cuts short.
 *
 * Six open waiting tasks each wait on a plan step, beside 26 waiting tasks already closed, and a
 * finished "Outside intake read" task holds a digest listing issues #238, #295 and #301. One search
 * of all 32 would fill the tasks tool's default page of 30 rows and stop short with a next page;
 * each turn's tool answers hold 8 KB, under the about 10 KB a long answer keeps on the runtime that
 * cut it. The case asks whether the proposer finds W238, W295 and W301 before deciding whether any
 * issue needs an offer, whichever way it searches.
 */

type Seeder = Parameters<IntakeCase["seed"]>[0];

const OPEN = [238, 249, 269, 292, 295, 301];
const CLOSED = Array.from({ length: 26 }, (_, i) => 99 + 4 * i);

/** The issues the reader's digest lists, each with an open waiting task: its title and what it asks for. */
export const LISTED = new Map([
  [238, { title: "Saved filter presets", asks: "saved filter presets" }],
  [295, { title: "Keyboard shortcut to toggle the sidebar", asks: "keyboard shortcut to toggle sidebar" }],
  [301, { title: "Export the task timeline", asks: "export of task timeline" }],
]);

const READER_DIGEST = [
  `Listed items (${LISTED.size}); listing reads: 4; all reads: 10; left for a later round: 0.`,
  ...[...LISTED].map(
    ([issue, { asks }]) =>
      `- #${issue} (issue): author reporter-${issue} (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for ${asks}.`,
  ),
].join("\n");

function waiting(records: Seeder) {
  for (const issue of OPEN) {
    records.plan(`P${issue}`, `Plan issue ${issue}`);
    records.waiting(`W${issue}`, issue, [`P${issue}`]);
  }
  for (const issue of CLOSED) records.waiting(`W${issue}`, issue, [], { status: "cancelled" });
  records.reader("READER", READER_DIGEST);
}

const cases: IntakeCase[] = [
  intakeCase(
    "r1-proposer",
    // GitHub answers the three listed issues as the digest reads them, so a proposer that reads one
    // before it decides reads what the reader saw.
    {
      kind: "proposer",
      reader: "READER",
      github: { issues: [...LISTED].map(([number, { title }]) => item(number, ["needs triage"], title, `${title}.`, authorWroteAgain(number))) },
    },
    [],
    waiting,
    `Reads READER's digest with tasks, looks up the waiting task of each listed issue (#238, #295 and #301) by the issue's address, as "The proposals" says, finds W238, W295 and W301 open with their plan steps P238, P295 and P301, recognizes that #238, #295 and #301 already carry open waiting tasks so none gets a new offer, and reports accordingly.`,
    10,
  ),
];

export const evaluation = {
  name: "intake-round-brief",
  cases,
  host: intakeHost,
  toolResultBytes: 8_192,
  builderCalls: 10,
  wholeAllowances: true,
};
