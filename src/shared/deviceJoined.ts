import type { DeviceAbility } from "./deviceAbilities";
import { HERE, PLACE_SAID } from "./deviceNames";
// devices.ts re-exports deviceJoinedLine, so these are read only at call time.
import { type DeviceKind, deviceLabel, type FoundTools, userDisplayName } from "./devices";
import { englishOf, type Said, said, wordSaid } from "./i18n/said.ts";

/**
 * The feed's line for a computer that joined with one switch alone, its
 * link's add form having turned the other off (docs/devices.md, "Choosing
 * what it can do"), in the catalog's words.
 */
export function deviceJoinedOnlySaid(joined: {
  name: string;
  can: DeviceAbility;
  reachedOn?: "local" | "private" | undefined;
}): Said {
  // Whole sentences per way, since a computer that controls this one renames only a
  // top-level place blank (`placesAs`).
  const { name } = joined;
  const computer = PLACE_SAID.this;
  if (joined.can === "work")
    return joined.reachedOn === "private"
      ? said("feedComputerJoinedWorkOnlyPrivate", { name, computer })
      : joined.reachedOn === "local"
        ? said("feedComputerJoinedWorkOnlyLocal", { name, computer })
        : said("feedComputerJoinedWorkOnly", { name });
  return joined.reachedOn === "private"
    ? said("feedComputerJoinedControlOnlyPrivate", { name, computer })
    : joined.reachedOn === "local"
      ? said("feedComputerJoinedControlOnlyLocal", { name, computer })
      : said("feedComputerJoinedControlOnly", { name, computer });
}

/** What a computer that runs work has, after it joined (design skill `components/devices/DevicesTab`). */
function foundWords(found: FoundTools): string {
  if (found.git && found.claudeCode) return "It has git and Claude Code, and no sign-ins yet.";
  if (found.git) return "It has git, and no Claude Code or sign-ins yet.";
  if (found.claudeCode) return "It has Claude Code, and no git or sign-ins yet.";
  return "It has no git, Claude Code or sign-ins yet.";
}

/**
 * What the home says once a device joined: the feed line, and the words
 * Settings -> Devices' panel turns to. A Mac that joined at Firstmate's
 * first launch there says what it can do; one a command or its address set
 * up what it has there; another user on this Mac that it is set up to run
 * work only. One already on the list that used the link to find this Mac
 * again says only that.
 */
export function deviceJoinedLine(joined: {
  name: string;
  kind: DeviceKind;
  user?: string | undefined;
  onThisMac?: boolean | undefined;
  found?: FoundTools | undefined;
  again?: boolean | undefined;
  reachedOn?: "local" | "private" | undefined;
  can?: DeviceAbility | undefined;
}): string {
  if (joined.can && !joined.again) {
    const fact = deviceJoinedOnlySaid({ ...joined, can: joined.can });
    return wordSaid(fact) ?? englishOf(fact);
  }
  const way =
    joined.reachedOn === "private"
      ? ` It reached ${HERE.this} on your private network.`
      : joined.reachedOn === "local"
        ? ` It reached ${HERE.this} on this network.`
        : "";
  // A view finds this computer again as a view: it never runs work.
  if (joined.again && joined.kind === "view")
    return `${deviceLabel(joined)} found ${HERE.this} again. It can control your first mate.${way}`;
  if (joined.again)
    return `${deviceLabel(joined)} found ${HERE.this} again. It runs work as before.${way}`;
  if (joined.kind === "view")
    return `${joined.name} joined. It can control your first mate. Your first mate's tasks and conversation stay on ${HERE.this}.${way}`;
  if (joined.kind === "mac" && !joined.found)
    return `${joined.name} joined. It can control your first mate and run its work. Your first mate's tasks and conversation stay on ${HERE.this}.${way}`;
  if (joined.onThisMac && joined.user)
    return `Running as ${userDisplayName(joined.user)} is set up. It runs work only, and has no sign-ins yet.`;
  return joined.found
    ? `${joined.name} joined your devices. ${foundWords(joined.found)}${way}`
    : `${joined.name} joined your devices.${way}`;
}
