import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ImageAccount, ImageGenerationChoice } from "@shared/imageGeneration";
import type { QuotaProviderView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { consumerConfigMessage } from "../../../tests/support/grpcWebEncoder";
import type { ImageFailure, ImageOutcome } from "../pi/codexImage";
import type { ModelRuntime } from "../pi/types";
import { parseCodexUsage } from "../quota/providers/codex";
import { parseGrokUsage } from "../quota/providers/grok";
import {
  generateImage,
  type ImageServiceOptions,
  imageAccountsOf,
  PlanRefusals,
} from "./imageService";

/**
 * The rule INF-11689's approved plan names for pictures, which INF-12002's
 * approved plan grows to Grok: no picture request reaches a Codex account
 * whose Image generation switch is off, whose plan is a Free plan, or whose
 * allowance is spent while Keep going on credits is off; none reaches a Grok
 * subscription whose switch is off, whose meter was not read or shows its
 * shared credits spent, or for a picture Grok cannot make (a PNG or a
 * transparent background); and none reaches an account that is off or that
 * a refusal for its plan marked until its plan changes. Checked here on the
 * real `generateImage`, with stand-ins for the picture requests that record
 * which account each reached.
 */

const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };

/** What one call asks for: its path's format and its background. */
type Asked = { path: string; background?: "transparent" };

/** The rule, written from the plans' words, never from the code. */
function mayReach(choice: ImageGenerationChoice, account: ImageAccount, asked: Asked): boolean {
  if (!account.enabled || account.planRefused) return false;
  if (account.row === "codex") {
    const free = account.plan === "free" || account.plan === "free_workspace";
    return choice.codex !== false && !free && (!account.spent || account.onCredits);
  }
  const grokMakes = asked.path === "jpg" && asked.background !== "transparent";
  return choice.grok !== false && grokMakes && account.metered === true && !account.spent;
}

/** Every Codex account an allowance reading and the vault can describe, up to the bound. */
const PLANS = [undefined, "free", "free_workspace", "plus", "pro"] as const;
function codexKinds(id: string): ImageAccount[] {
  const kinds: ImageAccount[] = [];
  for (const enabled of [true, false])
    for (const plan of PLANS)
      for (const spent of [false, true])
        for (const onCredits of [false, true])
          for (const planRefused of [false, true])
            kinds.push({
              id,
              row: "codex",
              enabled,
              ...(plan ? { plan } : {}),
              spent,
              onCredits,
              ...(planRefused ? { planRefused } : {}),
            });
  return kinds;
}

/** Every Grok subscription its meter and the vault can describe, up to the bound. */
function grokKinds(id: string): ImageAccount[] {
  const kinds: ImageAccount[] = [];
  for (const enabled of [true, false])
    for (const metered of [false, true])
      for (const spent of [false, true])
        for (const planRefused of [false, true])
          kinds.push({
            id,
            row: "grok",
            enabled,
            metered,
            spent,
            // A Grok subscription never keeps going on credits: past its pool xAI draws prepaid credit.
            onCredits: false,
            ...(planRefused ? { planRefused } : {}),
          });
  return kinds;
}

const CHOICES: ImageGenerationChoice[] = [
  {},
  { codex: false },
  { grok: false },
  { codex: false, grok: false },
  { codex: true, grok: true },
];
const ASKED: Asked[] = [
  { path: "png" },
  { path: "png", background: "transparent" },
  { path: "jpg" },
];

function folder() {
  const cwd = join(scratchDir("image-service-"), "work");
  mkdirSync(cwd, { recursive: true });
  return cwd;
}

/** A Codex account with allowance left on a paid plan. */
const plus = { row: "codex" as const, enabled: true, plan: "plus", spent: false, onCredits: false };
/** A Grok subscription whose meter shows credits left. */
const grok = { row: "grok" as const, enabled: true, metered: true, spent: false, onCredits: false };

/**
 * A call's world: the switches and accounts as given, each request
 * recorded, and every request answered `limited` so the call goes on to
 * every account it may try.
 */
function world(
  choice: () => ImageGenerationChoice,
  accounts: () => readonly ImageAccount[],
  answer: (accountId: string) => ImageOutcome = () => ({ failure: "limited" }),
) {
  const reached: string[] = [];
  const formats: string[] = [];
  const options: ImageServiceOptions = {
    choice,
    accounts,
    // A stand-in runtime that names its account, so a Grok request says which it reached.
    bind: async (account) => ({
      backend: "pi",
      accountId: account.id,
      runtime: { accountId: account.id } as unknown as ModelRuntime,
    }),
    open: async () => {
      throw new Error("the stand-in run opens no session");
    },
    model: () => CODEX,
    recordUsage: () => {},
    run: async (session, request) => {
      reached.push(String(session.accountId));
      formats.push(request.format);
      return answer(String(session.accountId));
    },
    runGrok: async (input) => {
      const id = (input.runtime as unknown as { accountId: string }).accountId;
      reached.push(id);
      const { usage: _codexUsage, ...outcome } = answer(id);
      return outcome;
    },
  };
  return { reached, formats, options };
}

describe("generate_image's accounts", () => {
  it("sends no request to an account the switches, its plan, a plan refusal, its allowance or the picture asked rules out, in every case up to two Codex or Grok accounts", async () => {
    const cwd = folder();
    const kinds = (id: string) => [...codexKinds(id), ...grokKinds(id)];
    const sets: ImageAccount[][] = [];
    for (const a of kinds("acct-a")) {
      sets.push([a]);
      for (const b of kinds("acct-b")) sets.push([a, b]);
    }
    let cases = 0;
    // Every ordered pair is in the sets, so naming the first as its own covers the second too.
    for (const choice of CHOICES)
      for (const asked of ASKED)
        for (const accounts of sets)
          for (const own of [undefined, "acct-a"]) {
            const { reached, options } = world(
              () => choice,
              () => accounts,
            );
            const answer = await generateImage(
              options,
              { taskId: "task-1", cwd, roots: [cwd], ...(own ? { own } : {}) },
              {
                prompt: "A fox",
                path: `fox-${cases}.${asked.path}`,
                ...(asked.background ? { background: asked.background } : {}),
              },
            );
            const allowed = accounts
              .filter((account) => mayReach(choice, account, asked))
              .map((a) => a.id);
            // Every request went to an allowed account, and each allowed account was tried once.
            expect(reached.filter((id) => !allowed.includes(id))).toEqual([]);
            expect([...reached].sort()).toEqual([...allowed].sort());
            if (allowed.length === 0) expect(answer.isError).toBe(true);
            cases += 1;
          }
    // 80 Codex and 16 Grok kinds: 96 single accounts and 96 x 96 ordered pairs.
    expect(cases).toBe(CHOICES.length * ASKED.length * (96 + 96 * 96) * 2);
    // Five times the fastest measured run (60 s), as docs/test-cohorts.md "Budgets" sizes it.
  }, 300_000);

  it("tries the crewmate's own account first, then Codex with allowance left, then Codex on credits, then Grok", async () => {
    const cwd = folder();
    const { reached, options } = world(
      () => ({}),
      () => [
        { id: "grok", ...grok },
        { id: "on-credits", ...plus, spent: true, onCredits: true },
        { id: "left", ...plus },
        { id: "own", ...plus, spent: true, onCredits: true },
      ],
    );
    await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd], own: "own" },
      { prompt: "A fox", path: "fox.jpg" },
    );
    expect(reached).toEqual(["own", "left", "on-credits", "grok"]);
  });

  it("tries a crewmate's own Grok subscription before Codex", async () => {
    const cwd = folder();
    const { reached, options } = world(
      () => ({}),
      () => [
        { id: "codex", ...plus },
        { id: "own-grok", ...grok },
      ],
    );
    await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd], own: "own-grok" },
      { prompt: "A fox", path: "fox.jpg" },
    );
    expect(reached).toEqual(["own-grok", "codex"]);
  });

  // Review finding: a Codex account with no Codex model in use passes the call to Grok.
  it("makes the picture with Grok when no Codex model is in use, and says so only when nothing else drew", async () => {
    const cwd = folder();
    const jpeg = readFileSync(join(__dirname, "../../../tests/fixtures/viewable/moving-box.jpg"));
    const both = world(
      () => ({}),
      () => [
        { id: "acct-a", ...plus },
        { id: "acct-g", ...grok },
      ],
      () => ({ picture: jpeg.toString("base64") }),
    );
    both.options.model = () => undefined;
    const made = await generateImage(
      both.options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.jpg" },
    );
    expect(both.reached).toEqual(["acct-g"]);
    expect(made.isError).toBeFalsy();
    expect(existsSync(join(cwd, "fox.jpg"))).toBe(true);

    const codexOnly = world(
      () => ({}),
      () => [{ id: "acct-a", ...plus }],
    );
    codexOnly.options.model = () => undefined;
    const none = await generateImage(
      codexOnly.options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox-2.jpg" },
    );
    expect(codexOnly.reached).toEqual([]);
    expect(none.text).toBe("generate_image made nothing: no Codex model is in use.");
  });

  it("asks Codex for the format the path names", async () => {
    const cwd = folder();
    const { formats, options } = world(
      () => ({}),
      () => [{ id: "acct-a", ...plus }],
    );
    const call = (path: string) =>
      generateImage(options, { taskId: "task-1", cwd, roots: [cwd] }, { prompt: "A fox", path });
    await call("fox.png");
    await call("fox.jpg");
    await call("fox.jpeg");
    expect(formats).toEqual(["png", "jpg", "jpg"]);
  });

  it("refuses a transparent background on a .jpg path and a path that is neither, before anything is sent", async () => {
    const cwd = folder();
    const { reached, options } = world(
      () => ({}),
      () => [{ id: "acct-a", ...plus }],
    );
    const transparent = await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.jpg", background: "transparent" },
    );
    expect(transparent.text).toBe(
      "generate_image made nothing: a transparent background needs a .png path.",
    );
    const webp = await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.webp" },
    );
    expect(webp.text).toBe('generate_image made nothing: "fox.webp" must end in .png or .jpg.');
    expect(reached).toEqual([]);
  });

  it("stops before the next account when the switch is turned off during a call", async () => {
    const cwd = folder();
    let on = true;
    const { reached, options } = world(
      () => ({ codex: on }),
      () => [
        { id: "acct-a", ...plus },
        { id: "acct-b", ...plus },
      ],
      () => {
        on = false;
        return { failure: "limited" };
      },
    );
    await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.png" },
    );
    expect(reached).toEqual(["acct-a"]);
  });

  it("stops before a Grok subscription whose credits were spent during a call", async () => {
    const cwd = folder();
    let spent = false;
    const { reached, options } = world(
      () => ({}),
      () => [
        { id: "acct-a", ...plus },
        { id: "grok", ...grok, spent },
      ],
      () => {
        spent = true;
        return { failure: "limited" };
      },
    );
    await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.jpg" },
    );
    expect(reached).toEqual(["acct-a"]);
  });

  it("says why no account drew, in the order a person would fix it", async () => {
    const cwd = folder();
    const codex = { id: "acct-a", ...plus };
    const xai = { id: "acct-g", ...grok };
    const cases: [ImageGenerationChoice, ImageAccount[], string, string][] = [
      [
        { codex: false, grok: false },
        [codex, xai],
        "fox.jpg",
        "Image generation is off in Settings > Intelligence",
      ],
      [
        { codex: false },
        [codex],
        "fox.png",
        "Codex is off under Image generation in Settings > Intelligence",
      ],
      [
        {},
        [],
        "fox.png",
        "no Codex account or Grok subscription is connected and on on this computer",
      ],
      [
        {},
        [{ ...codex, enabled: false }],
        "fox.png",
        "no Codex account or Grok subscription is connected and on on this computer",
      ],
      [
        {},
        [{ ...codex, plan: "free" }],
        "fox.png",
        "the Codex plan here is a Free plan, which makes no pictures",
      ],
      [
        {},
        [{ ...codex, planRefused: true }],
        "fox.png",
        "the Codex plan here does not include image generation",
      ],
      [
        {},
        [{ ...codex, spent: true }],
        "fox.png",
        "the Codex allowance is spent and Keep going on credits is off",
      ],
      [
        {},
        [xai],
        "fox.png",
        "Grok makes only JPEG pictures with no transparent background, so it can make this one only with a .jpg path and no transparent background",
      ],
      [
        {},
        [{ ...xai, metered: false }],
        "fox.jpg",
        "the Grok allowance has not been read yet, and Grok pictures are made only while it shows credits left",
      ],
      [{}, [{ ...xai, spent: true }], "fox.jpg", "the Grok allowance is spent"],
      [
        {},
        [{ ...xai, planRefused: true }],
        "fox.jpg",
        "xAI refused pictures for the Grok subscription here",
      ],
      [
        { grok: false },
        [{ ...codex, spent: true }, xai],
        "fox.jpg",
        "the Codex allowance is spent and Keep going on credits is off; Grok is off under Image generation in Settings > Intelligence",
      ],
    ];
    for (const [choice, accounts, path, words] of cases) {
      const { options } = world(
        () => choice,
        () => accounts,
      );
      const answer = await generateImage(
        options,
        { taskId: "task-1", cwd, roots: [cwd] },
        { prompt: "A fox", path },
      );
      expect(answer).toEqual({ text: `generate_image made nothing: ${words}.`, isError: true });
    }
  });

  it("names the state it read last when the switch turns off or the home goes out of reach mid-call", async () => {
    const cwd = folder();
    const accounts = () => [
      { id: "acct-a", ...plus },
      { id: "acct-b", ...plus },
    ];
    let on = true;
    const off = world(
      () => ({ codex: on }),
      accounts,
      () => {
        on = false;
        return { failure: "limited" };
      },
    );
    // The first account was limited, so its words stand; the second was never asked.
    expect(
      (
        await generateImage(
          off.options,
          { taskId: "task-1", cwd, roots: [cwd] },
          { prompt: "A fox", path: "fox.png" },
        )
      ).text,
    ).toBe("generate_image made nothing: the Codex plan is limited for now; try again later.");
    let reads = 0;
    const away = world(() => {
      reads += 1;
      if (reads > 1) throw new Error("the home is out of reach");
      return {};
    }, accounts);
    const answer = await generateImage(
      away.options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.png" },
    );
    expect(away.reached).toEqual(["acct-a"]);
    expect(answer.text).toBe(
      "generate_image made nothing: the computer that holds the Image generation switches could not be asked, so nothing was sent.",
    );
  });

  it("asks nothing when the home cannot be asked for the switch at the start", async () => {
    const cwd = folder();
    const { reached, options } = world(
      () => {
        throw new Error("the home is out of reach");
      },
      () => [{ id: "acct-a", ...plus }],
    );
    const answer = await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.png" },
    );
    expect(reached).toEqual([]);
    expect(answer.text).toContain("could not be asked, so nothing was sent");
  });

  it("keeps an account a plan refusal met out of later calls until its plan reading changes", async () => {
    const cwd = folder();
    const refusals = new PlanRefusals();
    let plan = "plus";
    const { reached, options } = world(
      () => ({}),
      () => refusals.apply([{ id: "acct-a", ...plus, plan }]),
      () => ({ failure: "plan" }),
    );
    options.onPlanRefused = (account) => refusals.mark(account);
    const call = (path: string) =>
      generateImage(options, { taskId: "task-1", cwd, roots: [cwd] }, { prompt: "A fox", path });
    expect((await call("a.png")).text).toBe(
      "generate_image made nothing: the Codex plan does not include image generation.",
    );
    expect((await call("b.png")).text).toBe(
      "generate_image made nothing: the Codex plan here does not include image generation.",
    );
    expect(reached).toEqual(["acct-a"]);
    plan = "pro";
    await call("c.png");
    expect(reached).toEqual(["acct-a", "acct-a"]);
  });

  it("sends nothing when the reference pictures together pass OpenAI's 50 MB for one request", async () => {
    const cwd = folder();
    // A real PNG carrying 26 MB of text metadata after its header, a size a
    // picture with embedded data can reach: under the bound alone, over it twice.
    const icon = readFileSync(join(__dirname, "../../main/assets/trayIcon.png"));
    const text = Buffer.alloc(26 * 1024 * 1024 - icon.length - 12, 0x41);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(text.length, 0);
    head.write("tEXt", 4, "latin1");
    const big = Buffer.concat([
      icon.subarray(0, 33),
      head,
      text,
      Buffer.alloc(4),
      icon.subarray(33),
    ]);
    writeFileSync(join(cwd, "a.png"), big);
    writeFileSync(join(cwd, "b.png"), big);
    const { reached, options } = world(
      () => ({}),
      () => [{ id: "acct-a", ...plus }],
    );
    const call = (references: string[], path: string) =>
      generateImage(
        options,
        { taskId: "task-1", cwd, roots: [cwd] },
        { prompt: "A fox", path, references },
      );
    expect((await call(["a.png", "b.png"], "two.png")).text).toBe(
      "generate_image made nothing: the reference pictures together are larger than 50 MB.",
    );
    expect(reached).toEqual([]);
    await call(["a.png"], "one.png");
    expect(reached).toEqual(["acct-a"]);
  });

  it("writes nothing when Codex answers with something that is not a PNG", async () => {
    const cwd = folder();
    // A real PNG cut short of its IEND chunk: not a whole PNG.
    const whole = readFileSync(
      join(__dirname, "../../../tests/fixtures/before-after-pictures/d376baa0bcd6124d.png"),
    );
    const { options } = world(
      () => ({}),
      () => [{ id: "acct-a", ...plus }],
      () => ({ picture: whole.subarray(0, whole.length - 12).toString("base64") }),
    );
    const answer = await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.png" },
    );
    expect(answer.text).toBe(
      "generate_image made nothing: Codex answered with something that is not a PNG picture.",
    );
    expect(existsSync(join(cwd, "fox.png"))).toBe(false);
  });

  it("writes nothing when Grok answers a .jpg path with a PNG", async () => {
    const cwd = folder();
    const png = readFileSync(
      join(__dirname, "../../../tests/fixtures/before-after-pictures/d376baa0bcd6124d.png"),
    );
    const { options } = world(
      () => ({}),
      () => [{ id: "acct-g", ...grok }],
      () => ({ picture: png.toString("base64") }),
    );
    const answer = await generateImage(
      options,
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "A fox", path: "fox.jpg" },
    );
    expect(answer.text).toBe(
      "generate_image made nothing: Grok answered with something that is not a JPEG picture.",
    );
    expect(existsSync(join(cwd, "fox.jpg"))).toBe(false);
  });

  it("passes only a limit on to the next account", async () => {
    const cwd = folder();
    const failures: ImageFailure[] = [
      "refused",
      "unsupported",
      "plan",
      "no-picture",
      "timeout",
      "failed",
    ];
    for (const failure of failures) {
      const { reached, options } = world(
        () => ({}),
        () => [
          { id: "acct-a", ...plus },
          { id: "acct-g", ...grok },
        ],
        () => ({ failure }),
      );
      await generateImage(
        options,
        { taskId: "task-1", cwd, roots: [cwd] },
        { prompt: "A fox", path: "fox.jpg" },
      );
      expect(reached).toEqual(["acct-a"]);
    }
  });
});

describe("a Codex account's picture facts", () => {
  /** A whole Codex usage answer (`tests/fixtures/quota-credits`), read 2026-11-13 21:00 UTC. */
  const NOW = Date.parse("2026-11-13T21:00:00Z");
  const body = JSON.parse(
    readFileSync(
      join(__dirname, "../../../tests/fixtures/quota-credits/codex-usage-credits.json"),
      "utf8",
    ),
  ) as Record<string, Record<string, unknown>>;

  /** That reading as the quota sensor keeps it, with its plan and weekly window as given. */
  function reading(input: {
    plan?: string;
    used?: number;
    keepGoing?: boolean;
  }): QuotaProviderView {
    const rateLimit = body.rate_limit as Record<string, Record<string, unknown>>;
    const parsed = parseCodexUsage(
      {
        ...body,
        plan_type: input.plan ?? body.plan_type,
        rate_limit: {
          ...rateLimit,
          primary_window: { ...rateLimit.primary_window, used_percent: input.used ?? 84 },
        },
      } as Record<string, unknown>,
      NOW,
    );
    return {
      provider: "codex",
      label: "Codex",
      accountId: "acct-a",
      status: "ok",
      stale: false,
      windows: parsed.windows,
      ...(parsed.plan ? { plan: parsed.plan } : {}),
      ...(parsed.credits ? { credits: parsed.credits } : {}),
      ...(input.keepGoing ? { keepGoingOnCredits: true } : {}),
    };
  }
  const vault = [{ id: "acct-a", providerId: "openai-codex", enabled: true }];
  const read = (row: QuotaProviderView | null) =>
    imageAccountsOf(vault, row && { providers: [row] }, NOW)[0];

  it("reads the plan and the allowance left off the newest reading", () => {
    expect(read(reading({}))).toEqual({
      id: "acct-a",
      row: "codex",
      enabled: true,
      plan: "pro",
      spent: false,
      onCredits: false,
    });
  });

  it("reads an allowance used up as spent, and on credits only with Keep going on", () => {
    expect(read(reading({ used: 100 }))).toMatchObject({ spent: true, onCredits: false });
    expect(read(reading({ used: 100, keepGoing: true }))).toMatchObject({
      spent: true,
      onCredits: true,
    });
  });

  // The review's finding on this change: the switch is read from the reading's
  // stamp alone, which drops it once the provider refused the account, here
  // and on a computer that runs work alike (docs/helper.md, "A new feature").
  it("reads Keep going on credits from the reading alone, not from the account's own switch", () => {
    // A vault row as the vault keeps it, with its own switch on.
    const switchedOn = {
      id: "acct-a",
      providerId: "openai-codex",
      enabled: true,
      keepGoingOnCredits: true,
    };
    expect(
      imageAccountsOf([switchedOn], { providers: [reading({ used: 100 })] }, NOW)[0],
    ).toMatchObject({ spent: true, onCredits: false });
  });

  it("reads a Free plan as the reading names it", () => {
    expect(read(reading({ plan: "free" }))).toMatchObject({ plan: "free" });
  });

  it("calls an account with no reading yet neither Free nor spent", () => {
    expect(read(null)).toEqual({
      id: "acct-a",
      row: "codex",
      enabled: true,
      spent: false,
      onCredits: false,
    });
  });

  it("reads only Codex accounts and Grok subscriptions", () => {
    const claude = { id: "acct-c", providerId: "anthropic-claude", enabled: true };
    expect(imageAccountsOf([claude, ...vault], null, NOW).map((a) => a.id)).toEqual(["acct-a"]);
  });
});

describe("a Grok subscription's picture facts", () => {
  /**
   * The meter as it read on a SuperGrok sign-in on 2026-12-11, before and
   * after two test pictures: 20% of the weekly shared credits used, two
   * products the app has no name for at 19% and 1%, an empty prepaid balance.
   */
  const NOW = Date.parse("2026-12-11T17:00:00Z");
  function reading(percentUsed: number | undefined): QuotaProviderView {
    const parsed = parseGrokUsage(
      consumerConfigMessage({
        ...(percentUsed !== undefined ? { percentUsed } : {}),
        products: [
          { product: 9, percentUsed: 19 },
          { product: 10, percentUsed: 1 },
        ],
        periodType: 2,
        periodStartSeconds: 1796702345,
        periodEndSeconds: 1797307145,
        prepaidBalance: 0,
      }),
      NOW,
    );
    return {
      provider: "grok",
      label: "Grok",
      accountId: "acct-g",
      status: "ok",
      stale: false,
      windows: parsed.kind === "windows" ? parsed.windows : [],
    };
  }
  const subscription = {
    id: "acct-g",
    providerId: "xai",
    enabled: true,
    kind: "subscription_oauth" as const,
  };
  const read = (row: QuotaProviderView | null) =>
    imageAccountsOf([subscription], row && { providers: [row] }, NOW)[0];

  it("reads credits left as metered and not spent", () => {
    expect(read(reading(20))).toEqual({
      id: "acct-g",
      row: "grok",
      enabled: true,
      spent: false,
      onCredits: false,
      metered: true,
    });
  });

  it("reads the shared credits used up as spent", () => {
    expect(read(reading(100))).toMatchObject({ metered: true, spent: true });
  });

  it("reads a subscription with no meter reading as unmetered", () => {
    expect(read(null)).toMatchObject({ metered: false, spent: true });
  });

  // Review finding: a held reading kept after a failed meter read is no reading.
  it("reads a held reading kept after a failed meter read as unmetered", () => {
    expect(read({ ...reading(20), stale: true })).toMatchObject({ metered: false, spent: true });
  });

  it("leaves a Grok API key out", () => {
    const key = { ...subscription, kind: "api_key" as const };
    const unknown = { id: "acct-u", providerId: "xai", enabled: true };
    expect(imageAccountsOf([key, unknown], { providers: [reading(20)] }, NOW)).toEqual([]);
  });
});
