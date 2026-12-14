import { join } from "node:path";
import {
  browserRuleValues,
  type ManagedPolicy,
  type PolicySource,
  policyOf,
} from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedRequests } from "../placed/placedRequests";
import { watchHomeBrowserPolicy } from "./homeBrowsers";
import { createHomeBrowserStores } from "./homeTaskBrowsers";

// The captain's answer to this change's review, "also apply the home's rules
// on computers that run its work" (docs/managed-policy.md, "The crew's
// browser"): the home answers its own browser keys to a computer that runs
// its work, and tells it each time they change.

/** A home policy as an administrator's file gives it. */
function homePolicy(values: PolicySource["values"]): ManagedPolicy {
  return policyOf([
    {
      kind: "file",
      location: "/etc/infinitary/managed-policy.json",
      state: "read",
      values,
      unknownKeys: [],
      unknownValues: [],
    },
  ]);
}

const RULES = {
  browserBlockedUrls: ["example.com/billing"],
  browserAllowedUrls: ["example.com", "localhost"],
  browserRequestHeaders: [
    JSON.stringify({
      urls: ["login.microsoftonline.com"],
      name: "sec-Restrict-Tenant-Access-Policy",
      value: "contoso.onmicrosoft.com:policy-id",
    }),
  ],
  disableBrowserDownloads: true,
  disableBrowserHttpOverride: true,
};

describe("the home's answer to a computer that runs its work", () => {
  it("carries the home's own browser keys, read from its policy", async () => {
    const dir = scratchDir("infinitary-home-browser-rules-");
    const policy = homePolicy(RULES);
    const stores = createHomeBrowserStores({
      host: {
        app: { packaged: false } as never,
        browser: {
          open: async () => {
            throw new Error("No page opens here.");
          },
        },
      },
      paths: {
        webSignInsDir: join(dir, "web-sign-ins"),
        privateSitesFile: join(dir, "private-sites.json"),
        crewmatesDir: join(dir, "crewmates"),
      } as never,
      tasks: {
        get: () => undefined,
        note: () => undefined,
        listActive: () => [],
        onChange: () => () => undefined,
      } as never,
      workDevices: {
        ask: async () => undefined,
        onWorkDevice: () => () => {},
        version: () => undefined,
      },
      devices: { list: () => [] },
      cardStack: () => undefined,
      broadcastEvent: () => undefined,
      policy: () => policy.effective,
    });
    const requests = new PlacedRequests(
      {
        tasks: { get: () => ({ id: "t1", status: "active", deviceId: "work" }) } as never,
        browsers: () => stores?.there,
      } as never,
      {} as never,
    );
    const answer = await requests.answer("work", "inf:work:browser-policy", { task: "t1" });
    expect(answer).toEqual({ installedOnly: false, rules: RULES });
    stores?.closeAll();
  });
});

describe("the home's browser policy watch", () => {
  function owner(start: ManagedPolicy) {
    let current = start;
    const listeners = new Set<(next: ManagedPolicy) => void>();
    return {
      current: () => current,
      subscribe: (listener: (next: ManagedPolicy) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      set(next: ManagedPolicy) {
        current = next;
        for (const listener of listeners) listener(next);
      },
    };
  }

  it("tells computers when only a browser key changes, and not for another key", () => {
    const home = owner(homePolicy({}));
    let refreshed = 0;
    watchHomeBrowserPolicy(home, () => refreshed++);
    home.set(homePolicy({ browserBlockedUrls: ["example.com/billing"] }));
    expect(refreshed).toBe(1);
    home.set(
      homePolicy({ browserBlockedUrls: ["example.com/billing"], disableRepositorySkills: true }),
    );
    expect(refreshed).toBe(1);
    home.set(
      homePolicy({ browserBlockedUrls: ["example.com/billing"], disableBrowserHttpOverride: true }),
    );
    expect(refreshed).toBe(2);
    home.set(homePolicy({ ...RULES, disableBrowser: true }));
    expect(refreshed).toBe(3);
    expect(browserRuleValues(home.current().effective)).toEqual(RULES);
  });
});
