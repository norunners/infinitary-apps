import type { CardDraft } from "@shared/cardDrafts";
import { DEFAULT_CARD_OVERLAY } from "@shared/cardOverlay";
import { DEFAULT_SAVED_KEYMAP } from "@shared/keymap";
import { DEFAULT_KEY_REMINDERS } from "@shared/keyReminders";
import { frameMountUrl } from "@shared/plugins/frameDocument";
import { inject } from "vitest";
import { commands } from "vitest/browser";
import "../helpers/browserProvided";
import { InstalledKeymap } from "../../src/main/keyboard";
import { builtinManifest } from "../../src/renderer/src/plugins/builtin/manifest";
import type { FreshHomeAnswers } from "../helpers/browserProvided";
import { draftStandIn } from "../helpers/cardDraftStandIn";
import { type Answers, NoAnswer } from "./bridge";

export { draftStandIn };

/**
 * The answers a fresh home gives the window (docs/testing.md, "The browser
 * layer"): the core's own, read from a real core booted once per run
 * (tests/helpers/browserFreshHome.ts), and the desktop shell's, given by the shell's own
 * code where it has a part that runs in a page. A test passes them to
 * `fakeBridge` and replaces only the answers its story changes.
 */
export function freshHome(): Answers {
  return homeAnswers(inject("freshHome"));
}

/**
 * The answers a seeded home gives the window: the core's own, read from a
 * real core booted on a data folder the test's seed wrote first
 * (tests/helpers/browserHomes/, named as the test file is) from `input`,
 * and the desktop shell's, as `freshHome` gives them.
 */
export async function seededHome(input?: unknown): Promise<Answers> {
  return homeAnswers(await commands.seededHome(input));
}

/**
 * The Settings sections the app declares that `home` offers: Secrets only
 * where the home keeps protected storage, as its own answer says
 * (docs/secrets.md), which a fresh home does not.
 */
export function offeredSettingsSections(home: Answers) {
  const secrets = home["inf:secrets:shown"];
  const secretsShown = typeof secrets === "object" && secrets.shown;
  return builtinManifest.contributes.settingsSections.filter(
    (section) => section.id !== "secrets" || secretsShown,
  );
}

/**
 * `home` once its person has connected a subscription: the first-run gate is
 * closed and the message box is open.
 */
export function subscribed(home: Answers): Answers {
  const firstRun = home["inf:app:first-run"];
  if (!firstRun || typeof firstRun === "function") throw new Error("The home answers no first run");
  return { ...home, "inf:app:first-run": { ...firstRun, gateOpen: false } };
}

function homeAnswers({ plain, asked }: FreshHomeAnswers): Answers {
  // The shell's installed keys, as main holds them for a home that changed none.
  const keymap = new InstalledKeymap({
    keymap: () => ({ saved: DEFAULT_SAVED_KEYMAP, unreadable: false }),
    setKeymap: () => {},
    subscribe: () => () => {},
  });
  let mounts = 0;
  const drafts = draftStandIn(
    ((plain as Answers)["inf:cards:drafts"] as CardDraft[] | undefined) ?? [],
  );
  const askedAnswers = Object.fromEntries(
    Object.entries(asked).map(([channel, byRequest]) => [
      channel,
      (...request: unknown[]) => {
        const key = JSON.stringify(request);
        if (!(key in byRequest))
          throw new NoAnswer(
            `The home read ${channel} only for ${Object.keys(byRequest).join(", ")}, not ${key}; add it to ASKED in tests/helpers/browserFreshHome.ts, to the seed's asked, or answer it in the test`,
          );
        return byRequest[key];
      },
    ]),
  );
  return {
    ...(plain as Answers),
    ...(askedAnswers as Answers),
    "inf:keyboard:keymap": () => keymap.current(),
    "inf:keyboard:panels": (panels) => keymap.setPanels(panels),
    // A new profile's key reminders (src/main/keyReminders.ts reads its missing file as this).
    "inf:keyboard:reminders": DEFAULT_KEY_REMINDERS,
    // A Mac that never turned the card overlay on (src/main/cardOverlay.ts): the switch off,
    // the default key, and nothing wrong with it.
    "inf:overlay:settings": { ...DEFAULT_CARD_OVERLAY, problem: null },
    // No card overlay went with words no window took (src/main/overlayDraft.ts): none kept.
    "inf:composer:take-kept": null,
    "inf:devices:this-mac": { role: "home", left: null },
    // A Mac's first launch reads itself for Set up from your first mate's computer
    // (src/core/devices/setUpHere.ts): a Mac on a private network with Remote Login on.
    "inf:devices:set-up-here": {
      offered: true,
      user: "sam",
      privateAddress: "100.86.12.40",
      localName: "sams-mac-mini.local",
      remoteLogin: "on",
      line: "ED25519 SHA256:3Ld3ZbyQh4Gq0n8yY0xV1m2kq3c9tRrJ6Hc5wqv0aXk",
      lineAt: "100.86.12.40",
      opensSharing: true,
    },
    // Nobody added this computer meanwhile, so the first launch stays as it is; its own first
    // mate would follow along once added, and both other ways join from here.
    "inf:devices:follow-added": {
      followed: false,
      follows: true,
      joins: true,
      pastes: true,
      outside: false,
    },
    // A home keeps only its own first mate (src/main/shell.ts, firstMatesView), so the
    // window draws no switcher; at a first launch a join replaces it, as joining always has.
    "inf:devices:first-mates": {
      shown: "own",
      rows: [
        {
          id: "own",
          name: "Sam's Mac mini",
          own: true,
          reach: "shown",
          runsWork: false,
          listedAsWork: false,
        },
      ],
      joinsByAddress: true,
      keeps: false,
    },
    // A Mac opens its Sharing settings (src/main/ipc/index.ts).
    "inf:devices:open-sharing": { ok: true },
    "inf:voice:recognizer": { where: "window" },
    // Someone is at this computer, which cannot tell, as main answers on a
    // Linux desktop (src/main/presence.ts).
    "inf:window:presence": { away: false, watched: false },
    // The card a notification's click asked the window to open: none, as nothing was clicked.
    "inf:cards:take-notified": { cardId: null },
    // A frame's document is served over the shell's own scheme, which a page
    // cannot load: the frame mounts and stays empty, as a frame that is still loading.
    "inf:frames:mount": () => {
      mounts += 1;
      const mountId = `browser-${mounts}`;
      return { mountId, url: frameMountUrl(mountId) };
    },
    "inf:frames:unmount": { ok: true },
    // What the window tells the core at startup, accepted as the core accepts it.
    "inf:plugins:personal:mounts": { ok: true },
    // A card's unsent draft (docs/card-authoring.md, "Unsent picks follow
    // you"), kept as the core keeps it (`draftStandIn`).
    "inf:cards:draft": drafts.change,
  };
}
