import { describe, expect, it } from "vitest";
import { appFollowLine } from "./appFollow";

// The captain's rule: the home updates first on a click, and the other computers then
// catch up. A copy whose package manager offers a newer version than the home's would
// install past the home if updated there, so its row never says to.
describe("the Devices row of an app that waits for the home's update first", () => {
  it("says to update this computer first, not to run the package manager there", () => {
    const line = appFollowLine({ version: "0.8.4", step: "cannot", reason: "home-first" });
    expect(line).toContain("update this computer first");
    expect(line).not.toContain("update it there with that package manager");
  });
});
