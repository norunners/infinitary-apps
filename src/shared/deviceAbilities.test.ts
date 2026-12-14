import { describe, expect, it } from "vitest";
import { type AbilityChoice, type DeviceAbility, turnInForm } from "./deviceAbilities";

/**
 * + A computer's switches (INF-9920's spec, part 2: "turning off the only on
 * switch turns the other on"; docs/devices.md, "Choosing what it can do").
 */
describe("the switches in + A computer's form", () => {
  it("turns the other switch on when the only one on goes off, and otherwise turns only the one pressed", () => {
    const choices: AbilityChoice[] = [
      { control: true, work: true },
      { control: true, work: false },
      { control: false, work: true },
    ];
    expect(turnInForm({ control: true, work: false }, "control", false)).toEqual({
      control: false,
      work: true,
    });
    expect(turnInForm({ control: false, work: true }, "work", false)).toEqual({
      control: true,
      work: false,
    });
    expect(turnInForm({ control: true, work: true }, "work", false)).toEqual({
      control: true,
      work: false,
    });
    expect(turnInForm({ control: true, work: false }, "work", true)).toEqual({
      control: true,
      work: true,
    });
    // Every press from every choice the form can hold leaves at least one on.
    for (const choice of choices)
      for (const ability of ["control", "work"] as DeviceAbility[])
        for (const on of [true, false]) {
          const next = turnInForm(choice, ability, on);
          expect(next.control || next.work).toBe(true);
        }
  });
});
