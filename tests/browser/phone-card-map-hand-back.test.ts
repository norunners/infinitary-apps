import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import part from "../../resources/runbooks/architecture/skills/advanced-architecture/parts/map.html?raw";
import { fillMapPart, MAP_DATA } from "../helpers/architectureMap";

/**
 * Done on a part's cover hands the last place back to the card's map, which goes there (docs/android.md). Android
 * draws the card's body under the cover again after a turn or a change to dark, so Done can reach that body before
 * its frame is ready; the place was dropped and the card's map stayed at its top (INF-13199). The phone's own card
 * page (`cardHost.ts`) mounts the runbook's map part in this page, as the phone's web view holds it, beside a stand-in
 * for the phone's native code.
 */

const TOP = MAP_DATA.maps[""].name;
const GROUP = MAP_DATA.maps[""].groups[0]?.name ?? "";
/** A place in the map's own keys (`keyOf` in map.input.js): the top level, then one group's box in it. */
const place = (...keys: string[]) =>
  JSON.stringify({ place: keys, changes: -1, chosen: null, step: -1 });

/** The phone's answer to the page's ask for its scripts' hashes, as CardBody.kt and CardWebView.swift give it. */
async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

/** The map's place now: the name on its last crumb, the box it stands in. */
const standsIn = () =>
  commands.evaluateInFrame(
    { title: "Card body" },
    (() =>
      document.querySelector("#map [data-crumbs] [aria-current]")?.textContent ?? "").toString(),
  );

test("a place handed back before the card's body is ready still takes the card's map there", async () => {
  window.webkit = {
    messageHandlers: {
      cardHost: {
        postMessage: async (message) => {
          const asked = message as { type: string; scripts?: string[] };
          return asked.type === "hash" ? Promise.all((asked.scripts ?? []).map(scriptHash)) : null;
        },
      },
    },
  };
  await import("../../ios/Infinitary/CardRuntime/cardHost");
  void window.phoneCard.mount({
    body: `<p>The map of the project, at its top.</p>${fillMapPart(part, JSON.stringify(MAP_DATA))}`,
    theme: "dark",
    fill: [],
    readOnly: false,
    actions: [],
    width: "wide",
  });
  // The mount is still waiting on the native hashes, so the body has no frame yet when Done hands the place back.
  expect(document.querySelector("iframe")).toBeNull();
  window.phoneCard.expanded(0, place("L:", `G:/${GROUP}`));
  await expect.poll(standsIn).toBe(GROUP);

  // Once the body drew, a place handed back goes there at once.
  window.phoneCard.expanded(0, place("L:"));
  await expect.poll(standsIn).toBe(TOP);
});
