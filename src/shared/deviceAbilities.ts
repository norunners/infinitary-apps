import { z } from "zod";
import { type RemoteKind, remoteKindForAbility } from "./remoteAccess.ts";

/**
 * What the captain allows each computer on the list (docs/devices.md, "What
 * a computer can do"): two switches, Can control your first mate and Can take
 * work, beside its kind, which stays what the computer has installed. A
 * computer does a thing only when it has the part and its switch is on.
 * This file imports nothing of the device shapes, so `devices.ts` can build
 * its row from it.
 */

/** The kinds, as `deviceKindSchema` names them (`src/shared/devices.ts`). */
type Kind = "mac" | "work" | "view";

/** The two switches: Can control your first mate, and Can take work. */
export const deviceAbilitySchema = z.enum(["control", "work"]);
export type DeviceAbility = z.infer<typeof deviceAbilitySchema>;

/**
 * Why a switch cannot turn, a closed list, each the one thing the device
 * lacks (no switch waits on another):
 *
 * - `phone`: a phone only controls, so it never takes work.
 * - `another-user`: another user on the first mate's computer; Infinitary
 *   opened as that user is its own, so it never controls.
 * - `own-first-mate`: it runs a first mate of its own, or takes work for
 *   another, so it joined to control this one only; the join does not say
 *   which.
 * - `same-computer`: a second app on the first mate's own computer, whose
 *   work is the first mate's own, so it only controls.
 * - `joined-before`: it joined before a computer could both control and take
 *   work, so it lacks the other part until it is added again.
 * - `runs-first-mate`: the first mate's own computer always controls it.
 * - `runner-work`: the first mate's own computer always takes work.
 * - `policy`: the organization's policy does not allow this kind of remote
 *   connection (`allowRemoteAccess`, docs/managed-policy.md), so the switch
 *   reads off until it does; only a view that lists `remote-allow-list`
 *   reads this reason.
 */
export const abilityFixedSchema = z.enum([
  "phone",
  "another-user",
  "own-first-mate",
  "same-computer",
  "joined-before",
  "runs-first-mate",
  "runner-work",
  "policy",
]);
export type AbilityFixed = z.infer<typeof abilityFixedSchema>;

/** One switch as a row shows it: on or off, and why it cannot turn when it cannot. */
export const abilitySwitchSchema = z.strictObject({
  on: z.boolean(),
  fixed: abilityFixedSchema.optional(),
});
export type AbilitySwitch = z.infer<typeof abilitySwitchSchema>;

/**
 * Both switches of one device, on its row (`DeviceView.abilities`). A view
 * that does not list `device-abilities` is sent the row without it, with
 * the narrower kind (`narrowedKind`).
 */
export const deviceAbilitiesSchema = z.strictObject({
  control: abilitySwitchSchema,
  work: abilitySwitchSchema,
});
export type DeviceAbilities = z.infer<typeof deviceAbilitiesSchema>;

/** The two switches chosen for one device: each on for a part it has until it is turned off. */
export type AbilityChoice = { control: boolean; work: boolean };

/** Every switch on: what a link grants when its form turned none off. */
export const GRANT_BOTH: AbilityChoice = { control: true, work: true };

/**
 * What the add form allowed a computer it adds (docs/devices.md, "Choosing
 * what it can do"): both switches, at least one on, since an added computer
 * does at least one thing.
 */
export const abilityGrantSchema = z
  .strictObject({ control: z.boolean(), work: z.boolean() })
  .refine((grant) => grant.control || grant.work);

/**
 * The add form's two switches after the captain turns one: turning off the
 * only switch that is on turns the other on.
 */
export function turnInForm(
  grant: AbilityChoice,
  ability: DeviceAbility,
  on: boolean,
): AbilityChoice {
  const next = { ...grant, [ability]: on };
  if (next.control || next.work) return next;
  return ability === "control" ? { control: false, work: true } : { control: true, work: false };
}

/**
 * The one switch a link grants alone, its `can` part, or undefined when it
 * grants both, so a link that grants both reads as before.
 */
export function grantOnly(grant: AbilityChoice): DeviceAbility | undefined {
  if (grant.control && grant.work) return undefined;
  return grant.control ? "control" : "work";
}

/** What a link grants, from its `can` part. */
export function grantOf(only: DeviceAbility | undefined): AbilityChoice {
  if (only === undefined) return GRANT_BOTH;
  return { control: only === "control", work: only === "work" };
}

/**
 * The switches a join keeps (docs/devices.md, "Choosing what it can do"):
 * each part the kind it joins as has, and only where the link's grant has it
 * on, so a join never grants more than its link's form allowed. Null when
 * every part the kind has is one the grant turned off, such as a computer
 * that joins to control only with a link that grants work only: that join
 * is refused.
 */
export function joinedChoice(kind: Kind, grant: AbilityChoice): AbilityChoice | null {
  const choice = {
    control: kindHasControl(kind) && grant.control,
    work: kindHasWork(kind) && grant.work,
  };
  return choice.control || choice.work ? choice : null;
}

/** Whether a device of this kind has the window part, which controls. */
export function kindHasControl(kind: Kind): boolean {
  return kind !== "work";
}

/** Whether a device of this kind has the background part, which takes work. */
export function kindHasWork(kind: Kind): boolean {
  return kind !== "view";
}

/**
 * The kind the saved list keeps for a device whose switches are narrower
 * than its kind (docs/devices.md, "The saved list"): control off keeps
 * `work`, and control on with take work off keeps `view`. An older app reads
 * that kind, so it never admits a controller the switches refuse; the true
 * kind lives in `abilities.json` beside the list. Both off keeps `work`,
 * the kind that never controls.
 */
export function narrowedKind(kind: Kind, choice: AbilityChoice): Kind {
  if (kind !== "mac") return kind;
  if (!choice.control) return "work";
  if (!choice.work) return "view";
  return kind;
}

/**
 * Whether the saved list's kind may stand for the true kind a sibling file
 * keeps: the same kind, or one with fewer parts. Anything else, such as a
 * list an older app wrote over, keeps the list's kind and drops the record.
 */
export function kindWithin(saved: Kind, kind: Kind): boolean {
  return saved === kind || kind === "mac";
}

/**
 * The switches read back from the saved list's kind and the sibling file's
 * record: what the record chose, never more than the saved kind's parts, so
 * a list narrower than the record (a write cut short) reads narrower too.
 */
export function readChoice(saved: Kind, choice: AbilityChoice | undefined): AbilityChoice {
  return {
    control: kindHasControl(saved) && (choice?.control ?? true),
    work: kindHasWork(saved) && (choice?.work ?? true),
  };
}

/** What a device has left: the switches still on among the parts it has. */
export function abilitiesLeft(kind: Kind, choice: AbilityChoice): DeviceAbility[] {
  return [
    ...(kindHasControl(kind) && choice.control ? (["control"] as const) : []),
    ...(kindHasWork(kind) && choice.work ? (["work"] as const) : []),
  ];
}

/**
 * Why one switch of a device cannot turn, or undefined when it turns
 * (docs/devices.md, "What a computer can do"): only a part the device lacks
 * fixes a switch.
 */
export function fixedFor(
  ability: DeviceAbility,
  device: { kind: Kind; phone: boolean; onThisMac?: boolean | undefined; ownFirstMate?: boolean },
  allows?: (kind: RemoteKind) => boolean,
): AbilityFixed | undefined {
  const lacks = partFixed(ability, device);
  if (lacks) return lacks;
  // A part the device has, which the organization's policy keeps closed.
  if (allows && !allows(remoteKindForAbility(device, ability))) return "policy";
  return undefined;
}

function partFixed(
  ability: DeviceAbility,
  device: { kind: Kind; phone: boolean; onThisMac?: boolean | undefined; ownFirstMate?: boolean },
): AbilityFixed | undefined {
  if (ability === "work") {
    if (kindHasWork(device.kind)) return undefined;
    if (device.phone) return "phone";
    if (device.ownFirstMate) return "own-first-mate";
    // Adding it again changes nothing there: that computer's work is the first mate's own.
    return device.onThisMac ? "same-computer" : "joined-before";
  }
  if (kindHasControl(device.kind)) return undefined;
  return device.onThisMac ? "another-user" : "joined-before";
}

/** Both switches as a row shows them. */
export function abilitiesOf(
  device: { kind: Kind; phone: boolean; onThisMac?: boolean | undefined; ownFirstMate?: boolean },
  choice: AbilityChoice,
  allows?: (kind: RemoteKind) => boolean,
): DeviceAbilities {
  const one = (ability: DeviceAbility): AbilitySwitch => {
    const fixed = fixedFor(ability, device, allows);
    const has = ability === "control" ? kindHasControl(device.kind) : kindHasWork(device.kind);
    return { on: has && choice[ability] && fixed !== "policy", ...(fixed ? { fixed } : {}) };
  };
  return { control: one("control"), work: one("work") };
}

/**
 * Turning one switch, as the first mate's computer answers it
 * (`inf:devices:set-ability`): `last` when it would leave the device with
 * nothing to do, which Settings asks to remove it instead; `fixed` when the
 * device lacks the part; `unknown` for a device not on the list; `unreadable`
 * while the list or its sibling file cannot be read, which nothing writes
 * over.
 */
export const abilityRefusalSchema = z.enum(["last", "fixed", "unknown", "unreadable"]);
export type AbilityRefusal = z.infer<typeof abilityRefusalSchema>;

export const abilityAnswerSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(false), refused: abilityRefusalSchema }),
]);
export type AbilityAnswer = z.infer<typeof abilityAnswerSchema>;

/**
 * Whether turning `ability` to `on` is allowed for a device of `kind` whose
 * switches are `choice` now, and why not: the one rule both the first mate's
 * computer and the row read. `keepsCopy`: its Can run your first mate is on,
 * which also keeps it on the list (docs/devices.md, "Can run and Runs your
 * first mate").
 */
export function abilityChange(
  kind: Kind,
  choice: AbilityChoice,
  ability: DeviceAbility,
  on: boolean,
  keepsCopy = false,
): AbilityRefusal | null {
  const has = ability === "control" ? kindHasControl(kind) : kindHasWork(kind);
  if (!has) return on ? "fixed" : null;
  if (on) return null;
  const left = abilitiesLeft(kind, { ...choice, [ability]: false });
  return left.length === 0 && !keepsCopy ? "last" : null;
}

/**
 * The one switch a device joined with alone, as its `device_joined` event
 * says it: only for a device with both parts whose link's form turned the
 * other off, never for one that lacks a part.
 */
export function joinedWithOnly(device: { abilities?: DeviceAbilities | undefined }): {
  can?: DeviceAbility;
} {
  const shown = device.abilities;
  if (!shown || shown.control.fixed || shown.work.fixed) return {};
  if (shown.control.on && !shown.work.on) return { can: "control" };
  if (shown.work.on && !shown.control.on) return { can: "work" };
  return {};
}
