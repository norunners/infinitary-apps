import type { UpdateStatus } from "@shared/update";
import { UPDATE_STEP_WORDS } from "@shared/updateWords";
import { afterEach, expect, it, vi } from "vitest";
import { channelLocked, installOfferedUpdate, useUpdateState } from "./updateState";

afterEach(() => {
  vi.unstubAllGlobals();
});

const OFFERED: UpdateStatus = {
  currentVersion: "0.1.30",
  channel: "stable",
  latestVersion: "0.1.31",
  updateAvailable: true,
  releaseUrl: null,
  upgradeCommand: "",
  install: { asksPassword: false, restarts: true },
};

// INF-8412 review, the captain's choice: a Windows or Linux copy reports no
// phase and refuses a channel change for its whole install, so the Update
// channel row locks while this window's install runs. A Mac copy that only
// downloads still takes a change, which stops the download.
it("locks the channel row while this window installs on a copy that reports no phase", async () => {
  let finish!: () => void;
  vi.stubGlobal("window", {
    infinitary: {
      update: {
        install: () =>
          new Promise<{ ok: true }>((resolve) => {
            finish = () => resolve({ ok: true });
          }),
        status: async () => OFFERED,
      },
    },
  });
  useUpdateState.setState({ status: OFFERED });
  expect(channelLocked(useUpdateState.getState())).toBe(false);
  const installing = installOfferedUpdate();
  expect(channelLocked(useUpdateState.getState())).toBe(true);
  expect(
    channelLocked({ ...useUpdateState.getState(), status: { ...OFFERED, phase: "downloading" } }),
  ).toBe(false);
  finish();
  await installing;
  expect(channelLocked(useUpdateState.getState())).toBe(false);
});
