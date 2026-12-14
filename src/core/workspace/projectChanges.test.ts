import type { Card } from "@shared/cards";
import type { DeviceView } from "@shared/devices";
import { said, saidMark } from "@shared/i18n/said";
import { AUTOMATIC_COMPUTER } from "@shared/placement";
import type { RepoView } from "@shared/repos";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CoreDispatch } from "../dispatcher";
import { ProjectChanges } from "./projectChanges";
import type { RepoRegistry } from "./repoRegistry";
import { moveImpact, type RepositoryMove } from "./repositoryMove";

const WEBSITE: RepoView = {
  id: "repo-website",
  name: "website",
  path: "/Users/someone/code/website",
  setupKind: "adopt",
  kind: "project",
  origin: "https://github.com/someone/website.git",
  host: { kind: "github", name: "github.com" },
  delivery: "direct-pr",
  autonomy: false,
  rigor: null,
  runsOn: null,
};

// The design skill's ChangeCard: "The primary Apply change and ghost Not now
// are the only buttons" (INF-407).
describe("the app's exact-change card", () => {
  it("INF-1117: scopes use exact captain words or the existing Before/After change card", async () => {
    let current = { ...WEBSITE, scope: "Our public website." };
    const raised: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const changes = new ProjectChanges({
      repos: { get: () => current, checkDetails: async () => {} } as unknown as RepoRegistry,
      devices: () => [],
      raiseCard: (card) => raised.push(card),
      tell: () => {},
    });
    changes.bindDispatch((async (channel: string, args: unknown[]) => {
      if (channel === "inf:repos:list") return [current];
      if (channel === "inf:repos:configure") {
        current = { ...current, ...(args[1] as object) };
        return current;
      }
      throw new Error(`No ${channel} here.`);
    }) as CoreDispatch);
    const scope = "Public website and member announcements.";
    await changes.request(
      "project-settings",
      { repoId: WEBSITE.id, changes: { scope } },
      {
        kind: "firstmate",
        wake: "captain",
        projectWords: true,
        evidence: `Set website's scope to ${scope}`,
      },
    );
    expect(current.scope).toBe(scope);
    expect(raised).toHaveLength(0);
    await changes.request(
      "project-settings",
      { repoId: WEBSITE.id, changes: { scope: null } },
      { kind: "firstmate", wake: "other" },
    );
    expect(current.scope).toBe(scope);
    expect(raised[0]?.body).toContain(scope);
    expect(raised[0]?.body).toContain("Not set");
    await changes.apply(
      raised[0]?.actions[0]?.effect?.kind === "host" ? raised[0].actions[0].effect.arg : undefined,
    );
    expect(current.scope).toBeNull();
  });

  // INF-2114: the plan's "the first mate also on your word" reaches Require
  // pull request checks through this card wherever the captain's exact words
  // do not apply, and the project keeps the setting as its no-checks record.
  it("words Require pull request checks from the project's record and the change", async () => {
    const row = async (project: RepoView, requireChecks: boolean) => {
      const raised: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
      const changes = new ProjectChanges({
        repos: { get: () => project, checkDetails: async () => {} } as unknown as RepoRegistry,
        devices: () => [],
        raiseCard: (card) => raised.push(card),
        tell: () => {},
      });
      changes.bindDispatch((async (channel: string) => {
        if (channel === "inf:repos:list") return [project];
        throw new Error(`No ${channel} here.`);
      }) as CoreDispatch);
      await changes.request(
        "project-settings",
        { repoId: project.id, changes: { requireChecks } },
        { kind: "firstmate", wake: "other" },
      );
      const cells = raised[0]?.body.match(
        /<tr><th>Require pull request checks<\/th><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td><\/tr>/,
      );
      return cells?.slice(1);
    };
    expect(await row(WEBSITE, false)).toEqual(["On", "Off"]);
    expect(await row({ ...WEBSITE, noChecks: { at: 1, task: "INF-7" } }, true)).toEqual([
      "Off",
      "On",
    ]);
  });

  // INF-8759 piece 2: the first mate can turn a project's "merges need a
  // review" fact on or off, and its card words it from the project's record.
  it("words Merges need a review from the project's record and the change", async () => {
    const row = async (project: RepoView, reviewGate: boolean) => {
      const raised: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
      const changes = new ProjectChanges({
        repos: { get: () => project, checkDetails: async () => {} } as unknown as RepoRegistry,
        devices: () => [],
        raiseCard: (card) => raised.push(card),
        tell: () => {},
      });
      changes.bindDispatch((async (channel: string) => {
        if (channel === "inf:repos:list") return [project];
        throw new Error(`No ${channel} here.`);
      }) as CoreDispatch);
      await changes.request(
        "project-settings",
        { repoId: project.id, changes: { reviewGate } },
        { kind: "firstmate", wake: "other" },
      );
      const cells = raised[0]?.body.match(
        /<tr><th>Merges need a review<\/th><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td><\/tr>/,
      );
      return cells?.slice(1);
    };
    expect(await row(WEBSITE, true)).toEqual(["Off", "On"]);
    expect(
      await row({ ...WEBSITE, reviewGate: { state: "on", at: 1, from: "rules" } }, false),
    ).toEqual(["On", "Off"]);
  });

  it("offers a primary Apply change as the default and a ghost Not now", async () => {
    const raised: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const changes = new ProjectChanges({
      repos: { get: (id: string) => (id === WEBSITE.id ? WEBSITE : undefined) } as RepoRegistry,
      devices: () => [],
      raiseCard: (card) => raised.push(card),
      tell: () => {},
    });
    changes.bindDispatch((async (channel: string) => {
      if (channel === "inf:repos:list") return [WEBSITE];
      throw new Error(`No ${channel} here.`);
    }) as CoreDispatch);
    // The first mate asks, with no captain words behind it, to run website
    // on whichever computer has room.
    const { cardId } = await changes.request(
      "project-runs-on",
      { repoId: WEBSITE.id, deviceId: AUTOMATIC_COMPUTER },
      { kind: "firstmate", wake: "other" },
    );
    expect(cardId).toBe(raised[0]?.id);
    expect(
      raised[0]?.actions.map(({ label, variant, default: isDefault }) => ({
        label,
        variant,
        default: isDefault === true,
      })),
    ).toEqual([
      { label: "Apply change", variant: "primary", default: true },
      { label: "Not now", variant: "ghost", default: false },
    ]);
  });
});

// The captain read "Change infra-2?" after a move as the first mate's ask,
// though nobody asked: the app's own look found the folder's address differs.
describe("the card the app's own address look raises", () => {
  it("says the app found a different address in the folder, not that the first mate asks", async () => {
    const saved = {
      ...WEBSITE,
      path: scratchDir("infinitary-address-look-"),
      origin: "git@github.com:someone/website.git",
    };
    const raised: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const changes = new ProjectChanges({
      repos: {
        get: () => saved,
        checkDetails: async () => {},
        detectedOrigin: async () => "https://github.com/someone/website.git",
      } as unknown as RepoRegistry,
      devices: () => [],
      raiseCard: (card) => raised.push(card),
      tell: () => {},
    });
    changes.bindDispatch((async (channel: string) => {
      if (channel === "inf:repos:list") return [saved];
      throw new Error(`No ${channel} here.`);
    }) as CoreDispatch);

    await changes.inspect(saved.id);

    expect(raised).toHaveLength(1);
    const body = raised[0]?.body ?? "";
    expect(body.startsWith(saidMark(said("projectsAddressDiffers"), "p"))).toBe(true);
    expect(body.endsWith(saidMark(said("projectsAddressKept"), "p"))).toBe(true);
    expect(body).not.toContain("Your first mate asks");
  });
});

// INF-1582: the project-change owner resolves names before applying or offering a change.
describe("named project placement", () => {
  it("keeps IDs for exact words and proposals, including an offline computer later renamed", async () => {
    let current = { ...WEBSITE };
    let devices: DeviceView[] = [
      { id: "mini-1", name: "Kun's Mac mini", kind: "work", pairedAt: 1, inReach: false },
    ];
    const raised: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const sent: unknown[][] = [];
    const changes = new ProjectChanges({
      repos: { get: () => current } as unknown as RepoRegistry,
      devices: () => devices,
      raiseCard: (card) => raised.push(card),
      tell: () => {},
    });
    changes.bindDispatch((async (channel: string, args: unknown[]) => {
      if (channel === "inf:repos:list") return [current];
      if (channel === "inf:devices:runs-on") {
        sent.push(args);
        current = { ...current, runsOn: args[1] as string | null };
        return current;
      }
      throw new Error(`No ${channel} here.`);
    }) as CoreDispatch);
    await changes.request(
      "project-runs-on",
      { repoId: WEBSITE.id, deviceId: "Kun's Mac mini" },
      {
        kind: "firstmate",
        wake: "captain",
        projectWords: true,
        evidence: "Run website on Kun's Mac mini.",
      },
    );
    expect(sent).toEqual([[WEBSITE.id, "mini-1"]]);
    expect(raised).toHaveLength(0);
    current = { ...current, runsOn: null };
    await changes.request(
      "project-runs-on",
      { repoId: WEBSITE.id, deviceId: "Kun's Mac mini" },
      { kind: "firstmate", wake: "other" },
    );
    expect(sent).toHaveLength(1);
    const effect = raised[0]?.actions[0]?.effect;
    if (effect?.kind !== "host") throw new Error("Missing exact-change host effect");
    devices = [
      {
        ...devices[0],
        id: "mini-1",
        name: "Renamed mini",
        kind: "work",
        pairedAt: 1,
        inReach: false,
      },
    ];
    await changes.apply(effect.arg);
    expect(sent).toEqual([
      [WEBSITE.id, "mini-1"],
      [WEBSITE.id, "mini-1"],
    ]);

    devices.push({
      ...devices[0],
      id: "mini-2",
      name: "Renamed mini",
      kind: "work",
      pairedAt: 1,
      inReach: false,
    });
    await expect(
      changes.request(
        "project-runs-on",
        { repoId: WEBSITE.id, deviceId: "Renamed mini" },
        { kind: "firstmate", wake: "captain", projectWords: true, evidence: "Run on Renamed mini" },
      ),
    ).rejects.toThrow(/More than one/);
    devices = [{ id: "view-1", name: "Phone", kind: "view", pairedAt: 1, inReach: false }];
    await expect(
      changes.request(
        "project-runs-on",
        { repoId: WEBSITE.id, deviceId: "Phone" },
        { kind: "firstmate", wake: "other" },
      ),
    ).rejects.toThrow(/No computer/);
    expect(sent).toHaveLength(2);
    expect(raised).toHaveLength(1);
  });
});

// INF-8221's approved plan, the project-file-rules part: a repository joining
// a project by a move brings its rules turned off, and the move card counts
// them, so the captain's Apply move never turns running automations off unsaid.
describe("the move card's words for rules in a repository's files", () => {
  it("says the moving repository's file rules move turned off, and nothing leaves the list", async () => {
    const move: RepositoryMove = {
      repos: [{ id: "repo-website", name: "website", from: "project-web" }],
      sources: [{ id: "project-web", key: "WEB", name: "Web", empties: false }],
      target: { kind: "existing", id: "project-sea", key: "SEA", name: "Sea" },
    };
    const raised: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
    const changes = new ProjectChanges({
      repos: { planMove: () => move } as unknown as RepoRegistry,
      devices: () => [],
      joining: (plan) =>
        moveImpact(plan, {
          tasksJoining: () => [],
          automationsAbout: () => 4,
          fileRulesOf: (repoId) => (repoId === "repo-website" ? 2 : 0),
        }),
      raiseCard: (card) => raised.push(card),
      tell: () => {},
    });
    changes.bindDispatch((async (channel: string) => {
      throw new Error(`No ${channel} here.`);
    }) as CoreDispatch);
    await changes.request(
      "project-move",
      { repoIds: ["repo-website"], project: "project-sea" },
      { kind: "firstmate", wake: "other" },
    );
    const body = (raised[0]?.body ?? "").replaceAll("&#39;", "'");
    expect(body).toContain(
      ">2 automations from the moving repositories' files move to Sea turned off; turn each on again there.<",
    );
    expect(body).not.toContain("leave the list");
  });
});
