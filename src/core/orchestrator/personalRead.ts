import { COMPUTER, HERE } from "@shared/deviceNames";
import { PERSONAL_READ_FIELD, type PersonalRead, personalReadOf } from "@shared/personalSet";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { CrewCore } from "./crewCore";

/**
 * Names on the timeline the version of the home's personal instructions
 * and skills a conversation read as it opened, and where, once each time
 * it moves: the record's Info tab shows the newest (docs/personal-resources.md).
 * `withPlugins` is false when the task's policy keeps Claude Code plugin
 * skills out, so the version named is of the set the session read.
 */
export async function notePersonalRead(
  core: Pick<CrewCore, "options">,
  taskId: string,
  machine: string,
  withPlugins: boolean,
): Promise<void> {
  const local = machine === LOCAL_MACHINE_ID;
  const version = local
    ? await core.options.personalVersion?.(withPlugins)
    : core.options.machines?.personalOf?.(taskId);
  if (!version) return;
  const computer = local
    ? undefined
    : (core.options.machines?.nameOf(machine) ?? `another ${COMPUTER.one}`);
  const last = personalReadOf(core.options.tasks.timeline(taskId));
  const where = last && ("home" in last ? undefined : last.computer);
  if (last?.version === version.version && where === computer) return;
  const read: PersonalRead = computer ? { ...version, computer } : { ...version, home: true };
  core.options.tasks.note(
    taskId,
    `Read the personal instructions and skills, version ${version.version.slice(0, 12)}, on ${computer ?? HERE.this}.`,
    { news: false, data: { [PERSONAL_READ_FIELD]: read } },
  );
}
