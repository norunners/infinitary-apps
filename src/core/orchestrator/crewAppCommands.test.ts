import { expect, it } from "vitest";
import { type AppToolRuntime, appToolCommandsOn } from "../axi/appToolSwitch";
import { appToolWordsChosen } from "../axi/appToolWords";
import { contractChange } from "../connection/contractChanges";
import { LOCAL_MACHINE_ID } from "../session/session";
import { openInWords, servesAppCommands } from "./crewAppCommands";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";

// Intent: INF-9584's approved plan, part 6 (`switch`), and its review. A
// bounded check over every case below, run on the real switch and the real
// open, of three rules:
// 1. With every setting off, no crewmate is served commands: it opens with the
//    spec it had and in tools words.
// 2. An unsafe data reader, which has no shell, is never served commands.
// 3. A computer that runs work is never asked for commands unless it lists the
//    app-tool-commands contract change and supports task commands, whether or
//    not it supports a task browser (INF-10427, policy-browser-off).
// Bound: 3 runtimes x 2 reader states x 2 builds x 4 environment settings x
// 10 places (2 local grant states and 8 combinations of the remote facts).

const RUNTIMES: AppToolRuntime[] = ["claude", "pi", "antigravity"];
const BUILDS = ["0.8.16-alpha.131", "0.8.16"];
const SETTINGS: (string | undefined)[] = [undefined, "all", "pi", "claude,antigravity"];
type Place =
  | { local: true; grant: boolean }
  | { local: false; lists: boolean; commands: boolean; browsers: boolean };
const PLACES: Place[] = [
  { local: true, grant: true },
  { local: true, grant: false },
  ...[true, false].flatMap((lists) =>
    [true, false].flatMap((commands) =>
      [true, false].map((browsers) => ({ local: false as const, lists, commands, browsers })),
    ),
  ),
];
const CHANGE = contractChange("app-tool-commands");
const REMOTE = "mac-studio";

function reachAt(place: Place, version: string, setting: string | undefined) {
  const env = setting === undefined ? {} : { INFINITARY_APP_TOOL_COMMANDS: setting };
  return {
    appToolCommands: (backend: string) => appToolCommandsOn(backend, { version, env }),
    ...(place.local && place.grant ? { taskCommands: { grantAppTools: () => undefined } } : {}),
    machines: {
      keepsBrowsers: (id: string) => id === REMOTE && !place.local && place.browsers,
      keepsTaskCommands: (id: string) => id === REMOTE && !place.local && place.commands,
      listsChange: (id: string, change: string) =>
        id === REMOTE && change === CHANGE && !place.local && place.lists,
    },
  } as unknown as Parameters<typeof servesAppCommands>[0];
}

it("serves commands only where every rule allows, across every bounded case", async () => {
  let cases = 0;
  for (const runtime of RUNTIMES)
    for (const fenced of [false, true])
      for (const version of BUILDS)
        for (const setting of SETTINGS)
          for (const place of PLACES) {
            cases++;
            const crewmate = {
              taskId: "t1",
              cwd: "/work/t1",
              machineId: place.local ? LOCAL_MACHINE_ID : REMOTE,
              fenced,
            } as CrewmateSpec;
            const reach = reachAt(place, version, setting);
            const named = setting?.split(",") ?? [];
            const settingOn = named.includes("all") || named.includes(runtime);
            const shellHolds = place.local ? place.grant : place.lists && place.commands;
            const expected = settingOn && !fenced && shellHolds;
            const at = `${runtime} fenced=${fenced} ${version} ${setting} ${JSON.stringify(place)}`;
            expect(servesAppCommands(reach, runtime, crewmate), at).toBe(expected);
            const task = {} as TaskRuntime;
            let opened: CrewmateSpec | undefined;
            let words: string | undefined;
            await openInWords(reach, task, runtime, crewmate, async (served) => {
              opened = served;
              words = appToolWordsChosen();
            });
            if (expected) {
              expect(opened, at).toEqual({ ...crewmate, appCommands: true });
              expect([task.appToolWords, words], at).toEqual(["commands", "commands"]);
            } else {
              // Rule 1: the open receives the very spec it had, in tools words.
              expect(opened, at).toBe(crewmate);
              expect([task.appToolWords, words], at).toEqual(["tools", "tools"]);
            }
            if (setting === undefined) expect(expected, at).toBe(false);
            if (fenced) expect(expected, at).toBe(false);
          }
  expect(cases).toBe(480);
});
