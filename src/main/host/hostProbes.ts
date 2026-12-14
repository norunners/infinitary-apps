import type { HostCapabilities } from "@core/host";
import { app } from "electron";
import { createMediaProbe, createTypefaceProbe } from "../mediaProbe";
import { memoryPressureStandIn, readResourceMemory } from "./resourceMemory";

/**
 * What this computer reads for its crew in hidden windows and from the
 * system, the same in the app's window and in `<app> work`: a card's demo
 * recording and a preview's project font, each in a hidden window of its own
 * (../mediaProbe.ts), and its memory for the work it takes on.
 */
export function hostProbes(): Pick<
  HostCapabilities,
  "mediaProbe" | "typefaceProbe" | "resourceMemory"
> {
  return {
    mediaProbe: createMediaProbe(),
    typefaceProbe: createTypefaceProbe(),
    resourceMemory: (gate) =>
      readResourceMemory(memoryPressureStandIn(process.env, app.isPackaged), gate),
  };
}
