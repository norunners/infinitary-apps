import { homedir } from "node:os";
import { join } from "node:path";
import type { SavedHooks } from "@shared/hooks";
import type { ManagedPolicy } from "@shared/managedPolicy";
import { hostEnv } from "../hostEnv";
import { type HomePersonalSet, homePersonalSetOver } from "../session/homePersonalSet";
import { HomeHooks } from "./homeHooks";

/**
 * The home's hooks beside `services.ts`, so that file stays under the size
 * line: the kept copies, and the personal set that sends them to computers
 * that run work (docs/hooks.md).
 */
export function openHomeHooks(
  settings: {
    getHooks(): SavedHooks;
    setHooks(hooks: SavedHooks): void;
    getPersonalResourcesEnabled(): boolean;
    getPersonalVersion(): { version: string; since: number } | undefined;
    setPersonalVersion(seen: { version: string; since: number }): void;
  },
  userData: string,
  repos: { list(): readonly { id: string; name: string; path: string }[] },
  now: () => number,
  policy: { current(): ManagedPolicy },
): { homeHooks: HomeHooks; homePersonalSet: HomePersonalSet } {
  const homeHooks = new HomeHooks({
    saved: { get: () => settings.getHooks(), set: (hooks) => settings.setHooks(hooks) },
    copies: join(userData, "hooks", "files"),
    home: hostEnv().HOME ?? homedir(),
    projects: () => repos.list().map((repo) => ({ id: repo.id, name: repo.name, path: repo.path })),
    now,
    policy: () => policy.current(),
  });
  const homePersonalSet = homePersonalSetOver(settings, {
    now,
    hooks: { enabled: () => homeHooks.enabled(), files: () => homeHooks.setFiles() },
  });
  // A hook turned on or off is a new set: computers that run work are sent its copies.
  homeHooks.onChange(() => void homePersonalSet.current().catch(() => {}));
  return { homeHooks, homePersonalSet };
}
