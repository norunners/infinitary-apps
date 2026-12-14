import { z } from "zod";
import type { ActionLine } from "./actions";
import type { DeviceAbility } from "./deviceAbilities";
import { HERE } from "./deviceNames";
import { type DeviceView, deviceWords } from "./devices";
import * as m from "./i18n/messages.generated";

function slug(id: string): string {
  return id
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const deviceAbilityLines = {
  // A computer's two switches (docs/devices.md, "What a computer can do"):
  // the first mate only offers the captain's card, whose button opens that
  // row in Settings -> Devices; turning one off asks there, and only the
  // captain's click there turns it.
  "device-ability": {
    area: "general",
    tier: "hands",
    handover: "devices",
    change: "inf:devices:set-ability",
    current: "inf:devices:list",
    value: z.strictObject({
      deviceId: z.string().min(1).max(64),
      ability: z.enum(["control", "work"]),
      on: z.boolean(),
    }),
    // i18n-exempt: served to the first mate, a model, never shown
    line: `Offer to turn one of a computer's switches when the captain asks: ability control is Can control your first mate (Infinitary open there shows you and your cards, and approves secret uses), work is Can take work (new tasks may start there). app_change offers one card whose button opens that computer's row in Settings -> Devices; turning one off asks there first, and only the captain's click there changes it. A computer with control off keeps running its tasks; one with take work off finishes the tasks already there, and its projects run on ${HERE.this} after. A switch the computer lacks the part for, and its last switch on, cannot be turned off this way: removing it is device-remove. Name it by its id from app_state.`,
    toRequest: (v) => [v.deviceId, v.ability, v.on],
    readValue: (c) => ({
      devices: (c as DeviceView[]).map(({ id, kind, name, abilities }) => ({
        id,
        kind,
        name,
        ...(abilities ? { control: abilities.control.on, work: abilities.work.on } : {}),
      })),
    }),
    // i18n-exempt: served to the first mate, a model, never shown
    done: (v) =>
      `turned ${v.on ? "on" : "off"} ${v.ability === "control" ? "Can control your first mate" : "Can take work"}`,
    offer: (v, c) => {
      const device = (c as DeviceView[]).find((candidate) => candidate.id === v.deviceId);
      // i18n-exempt: tool answer served to the first mate, never shown to a person
      if (!device) throw new Error("No device with that id is on the list. Look with app_state.");
      const ability = v.ability as DeviceAbility;
      const on = v.on === true;
      const one = device.abilities?.[ability];
      // i18n-exempt: tool answer served to the first mate, never shown to a person
      if (!one) throw new Error("That computer's switches cannot be read. Look with app_state.");
      if (one.fixed)
        throw new Error(
          // i18n-exempt: tool answer served to the first mate, never shown to a person
          `That switch does not turn on ${deviceWords.label(device)}: it lacks the part.`,
        );
      // i18n-exempt: tool answer served to the first mate, never shown to a person
      if (one.on === on) throw new Error(`That switch is already ${on ? "on" : "off"}.`);
      const other = device.abilities?.[ability === "control" ? "work" : "control"];
      if (!on && !other?.on)
        throw new Error(
          // i18n-exempt: tool answer served to the first mate, never shown to a person
          "That is its last switch on. To stop it doing anything, offer device-remove.",
        );
      const label = deviceWords.label(device);
      const title =
        ability === "control"
          ? on
            ? m.devicesAbilityCardControlOnTitle({ device: label })
            : m.devicesAbilityCardControlOffTitle({ device: label })
          : on
            ? m.devicesAbilityCardWorkOnTitle({ device: label })
            : m.devicesAbilityCardWorkOffTitle({ device: label });
      const says =
        ability === "control"
          ? on
            ? m.devicesAbilityCardControlOn()
            : m.devicesAbilityCardControlOff()
          : on
            ? m.devicesAbilityCardWorkOn()
            : m.devicesAbilityCardWorkOff();
      return {
        cardId: `app-device-ability-${slug(device.id)}`,
        title,
        paragraphs: [says, on ? m.devicesAbilityCardOnlyYou() : m.devicesAbilityCardOffThere()],
        label: on ? m.devicesAbilityCardTurnOn() : m.devicesAbilityCardOpen(),
        decline: m.devicesAppCardNotNow(),
        arrival: { ability: { deviceId: device.id, ability, on } },
      };
    },
  },
} as const satisfies Record<string, ActionLine>;
