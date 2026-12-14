import type { FirstMatesView } from "@shared/firstMates";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { firstMateSearchRows } from "./firstMateSearchRows";

// The approved plan for outside request #341: a kept first mate that turned off this computer's
// Can control your first mate is listed "with no way to switch to it" (docs/view.md, "Whether each answers").
describe("command search's first mates", () => {
  it("refuses showing a first mate that cannot be controlled from here, and says why", () => {
    const view: FirstMatesView = {
      shown: "own",
      rows: [
        {
          id: "own",
          name: "Mac mini",
          own: true,
          reach: "shown",
          runsWork: false,
          listedAsWork: false,
        },
        {
          id: "pro",
          name: "MacBook Pro",
          own: false,
          reach: "cannot-control",
          runsWork: true,
          listedAsWork: false,
        },
      ],
      joinsByAddress: true,
      keeps: true,
    };
    expect(firstMateSearchRows(view, "MacBook Pro")).toEqual([
      {
        firstMateId: "pro",
        label: m.commandFirstMatesShow({ name: "MacBook Pro" }),
        context: m.devicesFirstMatesCannotControl(),
        refusal: m.refuseFirstMateCannotControl(),
      },
    ]);
  });
});
