import { softHoldWords } from "@shared/holds";
import type { LoadDemand } from "@shared/load";
import { type LoadLarge, PASSING_WINDOW_MS } from "./loadLine";

const MIB = 1024 ** 2;

export function loadWaitWords(): string {
  return softHoldWords("load-line", "crewmate");
}

/** The warning a waiting wrapper prints for a run whose ask only a nearly empty computer gives. */
export function loadLargeWords(hold: string, demand: LoadDemand, large: LoadLarge): string {
  // i18n-exempt: a command answer served to a model in English
  const asks = [
    ...(large.cpu === undefined ? [] : [`${demand.cpu} of the ${large.cpu} processors`]),
    ...(large.memoryBytes === undefined
      ? []
      : [
          `${Math.ceil(demand.memoryBytes / MIB)} of the ${Math.floor(large.memoryBytes / MIB)} MiB of memory`,
        ]),
  ].join(" and ");
  // i18n-exempt: a command answer served to a model in English
  return `This run asks for ${asks} this computer gives one run with nothing else running. That is more than half, so it starts only when the line is nearly empty, and once it has been first in line for ${PASSING_WINDOW_MS / 60_000} minutes no run behind it starts. If the program can do its work with less, cancel it with infinitary-load-axi cancel ${hold} and run it again asking for less; it joins the end of the line.`;
}
