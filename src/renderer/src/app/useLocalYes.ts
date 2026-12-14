import type { LocalYesState, LocalYesWorkState } from "@shared/localYes";
import { useEffect, useState } from "react";

/**
 * The yes at this computer as its window reads it (docs/managed-policy.md,
 * "A yes on this computer"): its own first mate's, and the work's it runs
 * for another. A window that shows another first mate is refused its yes,
 * so `home` stays null there.
 */
export function useLocalYes(): {
  home: LocalYesState | null;
  work: LocalYesWorkState | null;
  setHome: (state: LocalYesState) => void;
  setWork: (state: LocalYesWorkState) => void;
} {
  const [home, setHome] = useState<LocalYesState | null>(null);
  const [work, setWork] = useState<LocalYesWorkState | null>(null);
  useEffect(() => {
    const api = window.infinitary.localYes;
    let live = true;
    void api
      .get()
      .then((state) => live && setHome(state))
      .catch(() => undefined);
    void api.work
      .get()
      .then((state) => live && setWork(state))
      .catch(() => undefined);
    const stopHome = api.onChange(setHome);
    const stopWork = api.work.onChange(setWork);
    return () => {
      live = false;
      stopHome();
      stopWork();
    };
  }, []);
  return { home, work, setHome, setWork };
}
