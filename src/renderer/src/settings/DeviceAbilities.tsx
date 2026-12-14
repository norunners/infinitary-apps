import type {
  DeviceAbilities as Abilities,
  AbilityFixed,
  DeviceAbility,
} from "@shared/deviceAbilities";
import {
  approvesSecretUses,
  type DeviceView,
  deviceLabel,
  namesInWords,
  userDisplayName,
} from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { Button, Switch } from "../design";
import { useFirstMateName } from "../devices/useFirstMatePlace";

const ORDER: readonly DeviceAbility[] = ["control", "work"];

/** The row's switches for the first mate's own computer: both on, each fixed by what it is. */
export const HOME_ABILITIES: Abilities = {
  control: { on: true, fixed: "runs-first-mate" },
  work: { on: true, fixed: "runner-work" },
};

/** `user` names another user on this computer by its macOS user, as its row's summary does. */
function fixedLine(fixed: AbilityFixed, label: string, user: string | undefined): string {
  switch (fixed) {
    case "phone":
      return m.settingsDevicesAbilityFixedPhone();
    case "another-user":
      return m.settingsDevicesAbilityFixedAnotherUser({
        device: user ? userDisplayName(user) : label,
      });
    case "own-first-mate":
      return m.settingsDevicesAbilityFixedOwnFirstMate();
    case "same-computer":
      return m.settingsDevicesAbilityFixedSameComputer();
    case "joined-before":
      return m.settingsDevicesAbilityFixedJoinedBefore();
    case "runs-first-mate":
      return m.settingsDevicesAbilityFixedRunsFirstMate();
    case "runner-work":
      return m.settingsDevicesAbilityFixedRunnerWork();
  }
}

/**
 * What the row leads its summary with when one switch is turned off and the
 * other stays on (docs/devices.md, "What a computer can do"); nothing while
 * both are on or a switch is off only because the device lacks the part.
 */
export function abilitiesLead(abilities: Abilities | undefined): string | null {
  if (!abilities) return null;
  const { control, work } = abilities;
  if (control.on && !work.on && !work.fixed) return m.settingsDevicesControlsOnly();
  if (work.on && !control.on && !control.fixed) return m.settingsDevicesTakesWorkOnly();
  return null;
}

type Asking = { ability: DeviceAbility; last: boolean };

/**
 * A device's two switches in view on its row, under its facts (docs/devices.md,
 * "What a computer can do"): Can control your first mate and Can take work,
 * each with one line. A switch the device lacks the part for is fixed, says
 * why, and stays a Tab stop. Turning one on asks nothing; turning one off
 * asks in place first, and turning off the last one asks to remove the
 * device instead. Escape closes a question and gives focus back to its switch.
 */
export function DeviceAbilities({
  device,
  abilities,
  askFirst,
  onAskedFirst,
  onAskRemove,
  homeLabel,
}: {
  /** Absent for the first mate's own computer, whose switches never turn. */
  device?: DeviceView;
  abilities: Abilities;
  /** A card's button arrived to turn this switch off: its question opens at once. */
  askFirst?: DeviceAbility | undefined;
  /** Its question opened: the arrival is spent, so going back to Devices asks nothing. */
  onAskedFirst?: (() => void) | undefined;
  onAskRemove?: (deviceId: string) => void;
  /** How the first mate's own computer's row names it, for that row. */
  homeLabel?: string;
}) {
  const firstMateName = useFirstMateName();
  // Only asked in that computer's own window is it the one in use now.
  const ownEntry = useShellStore((s) =>
    s.thisMac?.role === "view" ? s.thisMac.deviceId : undefined,
  );
  const place = firstMateName ?? m.placeThisComputer();
  const label = device ? deviceLabel(device) : (homeLabel ?? place);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<DeviceAbility | null>(null);
  const switches = useRef<Partial<Record<DeviceAbility, HTMLDivElement | null>>>({});
  const refocus = useRef<DeviceAbility | null>(null);

  const lastIf = (ability: DeviceAbility): boolean => {
    const other = ability === "control" ? abilities.work : abilities.control;
    return !other.on;
  };

  // Opened once per arrival, which is then spent; a later list read keeps the question as it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the arrival alone opens it.
  useEffect(() => {
    if (!askFirst) return;
    onAskedFirst?.();
    if (!device || !abilities[askFirst].on || abilities[askFirst].fixed) return;
    setAsking({ ability: askFirst, last: lastIf(askFirst) });
  }, [askFirst]);

  useEffect(() => {
    if (asking || !refocus.current) return;
    const ability = refocus.current;
    refocus.current = null;
    switches.current[ability]?.querySelector<HTMLElement>('[role="switch"]')?.focus();
  }, [asking]);

  const close = (ability: DeviceAbility) => {
    refocus.current = ability;
    setAsking(null);
  };

  const turn = (ability: DeviceAbility, on: boolean) => {
    if (!device) return;
    setProblem(null);
    setPending(ability);
    void window.infinitary.devices
      .setAbility(device.id, ability, on)
      .then((answer) => {
        if (answer.ok) return;
        if (answer.refused === "last") setAsking({ ability, last: true });
        else if (answer.refused === "unreadable") setProblem(m.settingsDevicesAbilityUnreadable());
      })
      // A window turning off its own control is cut as the first mate keeps
      // it, before the answer can come back: that lost answer is the change.
      .catch(() => {
        if (!(ability === "control" && !on && device.id === ownEntry))
          setProblem(m.settingsSaveFailed());
      })
      .finally(() => setPending(null));
  };

  const question = (ability: DeviceAbility, last: boolean): string[] => {
    if (last) return [m.settingsDevicesLastAbilityAsk({ device: label })];
    if (ability === "work") {
      const runs = device?.runs ?? [];
      return [
        m.settingsDevicesWorkOffAsk({ device: label }),
        ...(runs.length > 0
          ? [m.settingsDevicesWorkOffProjects({ projects: namesInWords(runs), home: place })]
          : []),
      ];
    }
    return [
      m.settingsDevicesControlOffAsk({ device: label }),
      ...(device && approvesSecretUses(device) ? [m.settingsDevicesControlOffSecrets()] : []),
      ...(device && device.id === ownEntry ? [m.settingsDevicesControlOffHere()] : []),
    ];
  };

  return (
    <fieldset className="fm-device-abilities" data-device-abilities={device?.id ?? "this"}>
      <legend className="fm-device-abilities-label">{m.settingsDevicesAbilities()}</legend>
      {ORDER.map((ability) => {
        const one = abilities[ability];
        const title =
          ability === "control"
            ? m.settingsDevicesAbilityControl()
            : m.settingsDevicesAbilityWork();
        const named =
          ability === "control"
            ? m.settingsDevicesAbilityControlNamed({ device: label })
            : m.settingsDevicesAbilityWorkNamed({ device: label });
        const line = one.fixed
          ? fixedLine(one.fixed, label, device?.user)
          : ability === "control"
            ? m.settingsDevicesAbilityControlLine()
            : m.settingsDevicesAbilityWorkLine();
        const open = asking?.ability === ability ? asking : null;
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: Escape bubbles from the question's buttons.
          <div
            key={ability}
            className="fm-device-ability"
            data-ability={ability}
            data-on={one.on ? "" : undefined}
            data-fixed={one.fixed}
            ref={(node) => {
              switches.current[ability] = node;
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !open) return;
              event.stopPropagation();
              close(ability);
            }}
          >
            <span className="fm-device-ability-text">
              <span className="fm-device-ability-title">{title}</span>
              {!open && (
                <span className="fm-device-ability-line" data-ability-line="">
                  {line}
                </span>
              )}
            </span>
            <Switch
              checked={one.on}
              aria-label={named}
              off={one.fixed !== undefined || !device}
              note={one.fixed ? line : undefined}
              disabled={pending !== null}
              onChange={(on) => {
                if (on) turn(ability, true);
                else setAsking({ ability, last: lastIf(ability) });
              }}
            />
            {open && device && (
              <div className="fm-device-ability-question" data-ability-question={ability}>
                {question(ability, open.last).map((text) => (
                  <span key={text} className="fm-devices-question">
                    {text}
                  </span>
                ))}
                <span className="fm-device-ability-acts">
                  <Button variant="ghost" size="sm" autoFocus onClick={() => close(ability)}>
                    {open.last ? m.settingsDevicesKeepIt() : m.settingsDevicesAbilityKeepOn()}
                  </Button>
                  {open.last ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        setAsking(null);
                        onAskRemove?.(device.id);
                      }}
                    >
                      {m.settingsDevicesRemoveButton()}
                    </Button>
                  ) : (
                    <Button
                      variant="danger"
                      size="sm"
                      data-ability-turn-off={ability}
                      onClick={() => {
                        close(ability);
                        turn(ability, false);
                      }}
                    >
                      {m.settingsDevicesAbilityTurnOff()}
                    </Button>
                  )}
                </span>
              </div>
            )}
          </div>
        );
      })}
      {problem && (
        <span className="fm-device-ability-problem" role="alert">
          {problem}
        </span>
      )}
    </fieldset>
  );
}
