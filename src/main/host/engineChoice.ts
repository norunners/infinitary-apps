import {
  type HostBrowserOpen,
  type HostBrowserPage,
  type HostChromeFallback,
  HostEngineRefused,
  type InstalledBrowser,
} from "@core/host";

/** Internal launch override: ordinary journeys pin built-in; Chrome trials pin Chrome. */
export const ENGINE_SWITCH = "INFINITARY_TASK_BROWSER_ENGINE";

export function installedEngineOrder(env: NodeJS.ProcessEnv): readonly InstalledBrowser[] {
  switch (env[ENGINE_SWITCH]) {
    case "built-in":
      return [];
    case "chrome":
      return ["chrome"];
    default:
      return ["chrome", "edge"];
  }
}

type Open = (input: HostBrowserOpen) => Promise<HostBrowserPage>;

/**
 * Open a task browser in the first installed browser that can, else in the
 * built-in engine with the last reason one declined. With `installedOnly`
 * the built-in engine is never asked: the open fails with that reason
 * instead, `not-installed` when this computer tries no installed browser.
 * Under it an installed browser missing an extension its policy forces
 * also ends the choice, so no later browser opens the page without that
 * extension (the captain's answer to INF-10824's review).
 */
export async function openInEngine(
  input: HostBrowserOpen,
  engines: {
    installed: readonly { kind: InstalledBrowser; open: Open }[];
    builtIn: Open;
    declined: (
      error: unknown,
    ) => { reason: HostChromeFallback; extension?: string | undefined } | undefined;
    log: (line: string) => void;
  },
): Promise<HostBrowserPage> {
  let declined:
    | { kind: InstalledBrowser; reason: HostChromeFallback; extension?: string }
    | undefined;
  for (const { kind, open } of engines.installed) {
    try {
      return await open(input);
    } catch (error) {
      const why = engines.declined(error);
      if (!why) throw error;
      declined = {
        kind,
        reason: why.reason,
        ...(why.extension ? { extension: why.extension } : {}),
      };
      engines.log(`[task-browser] ${kind} declined (${why.reason}): ${String(error)}`);
      if (input.installedOnly && why.reason === "extension-missing") break;
    }
  }
  if (input.installedOnly) {
    throw new HostEngineRefused(
      declined?.reason ?? "not-installed",
      declined?.kind,
      declined?.extension,
    );
  }
  const page = await engines.builtIn(input);
  page.engine = { kind: "built-in", ...(declined ? { fallback: declined.reason } : {}) };
  return page;
}
