import { describe, expect, it } from "vitest";
import {
  customApiInputSchema,
  customCacheReason,
  customLimitsText,
  withListedLimits,
} from "./customApi";

describe("custom API model limits", () => {
  it("words known limits and names an unknown one, never as zero", () => {
    expect(customLimitsText(200000, 4096)).toBe("200,000 context · 4,096 output tokens");
    expect(customLimitsText(32768)).toBe("32,768 context tokens · output limit unknown");
    expect(customLimitsText(0, 4096)).toBe("4,096 output tokens · context limit unknown");
    expect(customLimitsText(0, 0)).toBe("Limits unknown");
    expect(customLimitsText()).toBe("Limits unknown");
  });

  it("fills only blank limits from the server's list and keeps typed numbers", () => {
    const typed = { id: "typed", context: 1000, output: 100, uiId: "a" };
    const blank = { id: "blank", context: 0, output: 0, uiId: "b" };
    const half = { id: "half", context: 64000, output: 0, uiId: "c" };
    const unlisted = { id: "unlisted", context: 0, output: 0, uiId: "d" };
    const filled = withListedLimits(
      [typed, blank, half, unlisted],
      [
        { id: "typed", context: 200000, output: 8192 },
        { id: "blank", context: 131072, output: 8192 },
        { id: "half", context: 128000, output: 4096 },
      ],
    );
    expect(filled).toEqual([
      typed,
      { id: "blank", context: 131072, output: 8192, uiId: "b" },
      { id: "half", context: 64000, output: 4096, uiId: "c" },
      unlisted,
    ]);
    expect(filled[0]).toBe(typed);
    expect(filled[3]).toBe(unlisted);
  });

  it("lets a draft start with no model so the server's list can supply one", () => {
    const draft = {
      label: "Synthetic",
      baseUrl: "http://127.0.0.1:1/v1",
      mode: "local",
      protocol: "openai-completions",
      key: "",
      noKey: true,
      approvedDestination: "http://127.0.0.1:1/v1",
      unencryptedLocalApproved: true,
      allowStorageDefault: false,
      storageApproved: false,
    };
    expect(customApiInputSchema.parse({ ...draft, models: [] }).models).toEqual([]);
    expect(() =>
      customApiInputSchema.parse({
        ...draft,
        models: Array.from({ length: 101 }, (_, index) => ({
          id: `model-${index}`,
          context: 0,
          output: 0,
        })),
      }),
    ).toThrow();
  });
});

// Intent: outside issue #352, claim 6 (INF-9929's plan, part cache-reasons): the
// Cache retention field says why an option is off, from the format and the picked
// profile. The retentions are the shapes a catalog profile's snapshot takes.
describe("why a cache option is off", () => {
  it("names a caching profile for both off options on the OpenAI formats with no profile", () => {
    expect(customCacheReason("openai-completions", undefined)).toEqual({
      kind: "needs-caching-profile",
    });
    expect(customCacheReason("openai-responses", undefined)).toEqual({
      kind: "needs-caching-profile",
    });
  });
  it("names a one-hour profile for Long on Messages with no profile", () => {
    expect(customCacheReason("anthropic-messages", undefined)).toEqual({
      kind: "needs-long-profile",
    });
  });
  it("says a picked profile lacks the options it leaves out", () => {
    expect(customCacheReason("openai-completions", ["none", "long"])).toEqual({
      kind: "profile-lacks",
      off: ["short"],
    });
    expect(customCacheReason("anthropic-messages", ["none", "short"])).toEqual({
      kind: "profile-lacks",
      off: ["long"],
    });
    expect(customCacheReason("openai-completions", ["none"])).toEqual({
      kind: "profile-lacks",
      off: ["short", "long"],
    });
  });
  it("says nothing when a profile offers every option", () => {
    expect(customCacheReason("anthropic-messages", ["none", "short", "long"])).toBeUndefined();
    expect(customCacheReason("openai-completions", ["none", "short", "long"])).toBeUndefined();
  });
});
