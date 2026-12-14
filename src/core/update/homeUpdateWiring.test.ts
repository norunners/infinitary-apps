import { describe, expect, it } from "vitest";
import { wiredHomeUpdates } from "../../../tests/helpers/homeUpdateWired";

// INF-7992's approved plan: a paired view's Update reaches the window beside
// this Mac's first mate as an install, the same one Update there asks.
describe("a paired view's update of this Mac", () => {
  it("asks the window to install as before on a plain Update", async () => {
    const { handlers, installs } = wiredHomeUpdates();
    await handlers["inf:home-update:install"]();
    expect(installs()).toEqual([{ kind: "update", step: "install" }]);
  });
});
