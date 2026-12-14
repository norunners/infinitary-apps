import type { DecisionLastAnswer, DecisionsView } from "@shared/decisions";
import { DEFAULT_DECISIONS } from "@shared/decisions";
import {
  DECISION_APPROVAL_VERSION,
  DECISION_FIRST_APPROVAL_VERSION,
  decisionUsesView,
} from "@shared/decisionUses";
import { inLanguage } from "@shared/i18n/current";
import type { ModelSlotsView } from "@shared/modelSlots";
import type { RoutingSettings } from "@shared/quota";
import { reasoningWord } from "@shared/reasoning";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { newModelNote } from "./levelDrops";
import { ModelsSection } from "./ModelsSection";
import { removeFromLevelOnly } from "./modelsWords";
import { ReasoningControl } from "./ReasoningControl";
import { REASONING_WORDS } from "./reasoningWords";

const ROUTING: RoutingSettings = { dynamicRouting: true, pins: [] };

/** A fresh install: the adapter's own walk, and no native model in sight. */
const DECISIONS: DecisionsView = {
  settings: DEFAULT_DECISIONS,
  stateVersion: DECISION_FIRST_APPROVAL_VERSION,
  approvalVersion: DECISION_APPROVAL_VERSION,
  uses: decisionUsesView(DEFAULT_DECISIONS, {}),
  natives: [
    {
      id: "jev",
      name: "Jev",
      vendor: "TypeSafe",
      keysUrl: "https://console.typesafe.ai/keys",
      state: "absent",
      keyStored: false,
      consented: false,
      last: null,
    },
  ],
};

function render(
  slots: ModelSlotsView,
  decisions: DecisionsView | null = DECISIONS,
  routing: RoutingSettings = ROUTING,
) {
  return renderToStaticMarkup(
    <ModelsSection
      slots={slots}
      routing={routing}
      decisions={decisions}
      open={true}
      onToggle={() => {}}
      focusAccountId={null}
      onFocused={() => {}}
      onSaveRouting={() => {}}
      onSetSlotMembership={() => Promise.resolve(true)}
      onResetSlots={() => {}}
      onSetDecisions={() => {}}
      onSetDecisionKey={() => Promise.resolve(true)}
      onRemoveDecisionKey={() => {}}
      onSetDecisionUse={() => {}}
    />,
  );
}

describe("ModelsSection - multi-slot rendering", () => {
  it("renders an offering in every slot card it is placed in", () => {
    const slots: ModelSlotsView = {
      models: [
        {
          provider: "openai-codex",
          providerLabel: "Codex",
          id: "gpt-5.6-sol",
          label: "GPT 5.6 Sol",
          slots: ["high", "low"],
        },
      ],
      byName: [],
      usingDefaults: false,
    };
    const html = render(slots);
    const highGroup = html.match(/data-slot-group="high"[\s\S]*?data-slot-group="medium"/)?.[0];
    const lowGroup = html.match(/data-slot-group="low"[\s\S]*?data-slot-group="off"/)?.[0];
    expect(highGroup).toContain('data-model-row="openai-codex/gpt-5.6-sol"');
    expect(lowGroup).toContain('data-model-row="openai-codex/gpt-5.6-sol"');
  });

  it("puts a model with no membership in the off group, not any slot card", () => {
    const slots: ModelSlotsView = {
      models: [
        {
          provider: "openai-codex",
          providerLabel: "Codex",
          id: "gpt-5.6-luna",
          label: "GPT 5.6 Luna",
          slots: [],
        },
      ],
      byName: [],
      usingDefaults: false,
    };
    const html = render(slots);
    const offGroup = html.match(/data-slot-group="off"[\s\S]*$/)?.[0];
    expect(offGroup).toContain('data-model-row="openai-codex/gpt-5.6-luna"');
    for (const slot of ["premium", "high", "medium", "low"]) {
      const group = html.match(
        new RegExp(`data-slot-group="${slot}"[\\s\\S]*?data-slot-group="`),
      )?.[0];
      expect(group).not.toContain('data-model-row="openai-codex/gpt-5.6-luna"');
    }
  });
});

describe("ModelsSection - slot taglines", () => {
  it("describes each bucket by current routing, not judged difficulty", () => {
    const html = render({
      models: [
        {
          provider: "openai-codex",
          providerLabel: "Codex",
          id: "gpt-5.6-sol",
          label: "GPT 5.6 Sol",
          slots: ["high"],
        },
      ],
      byName: [],
      usingDefaults: false,
    });
    const hint = (slot: string) => {
      const group = html.match(
        new RegExp(`data-slot-group="${slot}"[\\s\\S]*?data-slot-group="`),
      )?.[0];
      expect(group, slot).toBeTruthy();
      return group as string;
    };
    expect(hint("premium")).toContain(
      "Crew never picks this automatically; your first mate&#x27;s Auto may fall back to it after your models for hard and normal tasks.",
    );
    expect(hint("high")).toContain(
      "Plans, research, reproduction, and work without a verified basis",
    );
    expect(hint("medium")).toContain(
      "Building or fixing from a verified plan, spec, or reproduction",
    );
    expect(hint("low")).toContain("Config, docs, cosmetic chores");
    // An ask for premium waits rather than running lower on its own
    // (crewSupervisor's reasoning wait), so the empty level says so.
    expect(hint("premium")).toContain(
      "Empty. Work that asks for premium waits until you add a model here or choose to run it lower.",
    );
    expect(html).not.toContain("Everyday work");
    expect(html).not.toContain("Quick fixes, triage");
  });
});

describe("ModelsSection - lean listing (docs/model-lists.md)", () => {
  it("never renders a by-name model as a row or in the summary's off count", () => {
    const html = render({
      models: [
        {
          provider: "xai",
          providerLabel: "Grok",
          id: "grok-4.7",
          label: "Grok 4.7",
          slots: ["high"],
        },
      ],
      byName: [
        {
          provider: "xai",
          providerLabel: "Grok",
          id: "grok-4.6",
          label: "Grok 4.6",
          slots: [],
        },
      ],
      usingDefaults: false,
    });
    expect(html).toContain("Grok 4.7");
    expect(html).not.toContain("Grok 4.6");
    expect(html).not.toContain("1 not in use");
  });

  it("points an empty Not in use lane at Add model while older models are unlisted", () => {
    // A fresh Grok-only install: the newest generation sits in medium and the
    // older bundled ones are reachable by name only.
    const grok = (id: string, label: string, slots: ModelSlotsView["models"][number]["slots"]) => ({
      provider: "xai",
      providerLabel: "Grok",
      id,
      label,
      slots,
    });
    const listed = [grok("grok-4.7", "Grok 4.7", ["medium"])];
    const unlisted = [
      grok("grok-4.6", "Grok 4.6", []),
      grok("grok-4.5", "Grok 4.5", []),
      grok("grok-4.3", "Grok 4.3", []),
    ];
    const off = (html: string) => html.match(/data-slot-group="off"[\s\S]*$/)?.[0] ?? "";

    const withUnlisted = off(render({ models: listed, byName: unlisted, usingDefaults: false }));
    expect(withUnlisted).toContain(
      "Every model shown is in a level. Find more from your subscriptions by name under Add model.",
    );
    expect(withUnlisted).not.toContain("Every model sits in a level.");

    const allListed = off(render({ models: listed, byName: [], usingDefaults: false }));
    expect(allListed).toContain("Every model sits in a level.");
    expect(allListed).not.toContain("Find more from your subscriptions");

    const withOff = off(
      render({
        models: [...listed, grok("grok-4.6", "Grok 4.6", [])],
        byName: unlisted.slice(1),
        usingDefaults: false,
      }),
    );
    expect(withOff).toContain('data-model-row="xai/grok-4.6"');
    expect(withOff).not.toContain("Every model");
  });
});

describe("ModelsSection - where a control sits says how far it reaches", () => {
  const sol = {
    provider: "openai-codex",
    providerLabel: "Codex",
    id: "gpt-6.1-sol",
    label: "GPT-6.1 Sol",
    slots: ["high", "medium"] as ModelSlotsView["models"][number]["slots"],
  };
  const luna = { ...sol, id: "gpt-6-luna", label: "GPT-6 Luna", slots: [] };
  const slots: ModelSlotsView = { models: [sol, luna], byName: [], usingDefaults: false };
  const group = (html: string, slot: string) =>
    html.match(new RegExp(`data-slot-group="${slot}"[\\s\\S]*?(data-slot-group="|$)`))?.[0] ?? "";

  it("gives a pill inside a level only that level's remove, and no menu", () => {
    const html = render(slots);
    expect(group(html, "high")).toContain('aria-label="Remove GPT-6.1 Sol from hard tasks"');
    expect(group(html, "high")).not.toContain("from normal tasks");
    expect(group(html, "medium")).toContain('aria-label="Remove GPT-6.1 Sol from normal tasks"');
    expect(group(html, "off")).toContain('data-model-row="openai-codex/gpt-6-luna"');
    expect(group(html, "off")).not.toContain("Remove GPT-6 Luna");
    expect(html).not.toContain("GPT-6.1 Sol actions");
  });

  it("counts models in no level as not in use in the header", () => {
    expect(render(slots)).toContain("hard 1 · normal 1 · 1 not in use");
  });

  it("says all crew work goes to a model set to always use, in the order routing tries them", () => {
    const html = render(slots, DECISIONS, {
      dynamicRouting: true,
      pins: [
        { provider: "codex", id: "gpt-6-luna" },
        { provider: "codex", id: "gpt-6.1-sol" },
      ],
    });
    const banner = html.match(/data-models-banner[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(banner).toContain("Infinitary tries");
    expect(banner.indexOf("GPT-6 Luna")).toBeLessThan(banner.indexOf("GPT-6.1 Sol"));
    expect(banner).toContain("unless you name a model for the task");
    expect(html).toContain("2 pinned ✱");
    expect(group(html, "high")).toContain('aria-label="GPT-6.1 Sol ✱"');
  });

  it("shows dormant pins with an explicit restore choice, not as active pins", () => {
    const html = render(slots, DECISIONS, {
      dynamicRouting: true,
      pins: [],
      dormantPins: [{ provider: "codex", id: "gpt-6.1-sol" }],
    });
    expect(html).toContain("Restore saved pins");
    expect(html).not.toContain("data-models-banner");
  });

  it("shows no banner when no model is set to always use", () => {
    expect(render(slots)).not.toContain("data-models-banner");
  });
});

describe("ModelsSection - the decision row names only the model answering", () => {
  const slots: ModelSlotsView = {
    models: [
      {
        provider: "openai-codex",
        providerLabel: "Codex",
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        slots: [],
      },
      {
        provider: "openai-codex",
        providerLabel: "Codex",
        id: "gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        slots: ["low"],
      },
    ],
    byName: [],
    usingDefaults: false,
  };
  const pinned = (pin: DecisionsView["pinned"]): DecisionsView => ({
    ...DECISIONS,
    settings: {
      ...DEFAULT_DECISIONS,
      answerer: { kind: "adapted", offering: "openai-codex/gpt-6-luna" },
    },
    ...(pin ? { pinned: pin } : {}),
  });
  const row = (html: string) =>
    html.match(/data-decision-row="answerer"[\s\S]*?Decision model actions/)?.[0] ?? "";
  const header = (html: string) => html.match(/fm-subs-disclose-head[\s\S]*?<\/button>/)?.[0] ?? "";

  it("names a pick that is not in use while it is the model answering", () => {
    const html = render(slots, pinned("ready"));
    expect(row(html)).toContain("GPT-6 Luna");
    expect(header(html)).toContain("decisions GPT-6 Luna");
  });

  it("says a pick that cannot answer is unavailable and that the cheapest model answers", () => {
    const html = render(slots, pinned("fallback"));
    expect(row(html)).not.toContain("GPT-6 Luna");
    expect(row(html)).toContain("chosen model unavailable · using your cheapest slotted model");
    expect(header(html)).toContain("decisions auto");
    expect(header(html)).not.toContain("gpt-6-luna");
  });

  // The captain's version rule: a controlling computer shows the Uses list
  // only when the home has this version too.
  it("draws the answerer row alone for a home on an older version", () => {
    const { approvalVersion: _approval, uses: _uses, ...older } = DECISIONS;
    expect(render(slots, DECISIONS)).toContain('aria-label="Uses"');
    const html = render(slots, older);
    expect(html).toContain('data-decision-row="answerer"');
    expect(html).not.toContain('aria-label="Uses"');
    expect(html).not.toContain("data-decision-use=");
  });

  it("says nothing answers when a held pick cannot", () => {
    const html = render(slots, pinned("held"));
    expect(row(html)).not.toContain("GPT-6 Luna");
    expect(row(html)).toContain("chosen model unavailable · decisions go unanswered");
    expect(row(html)).toContain('data-tone="warn"');
    expect(header(html)).toContain("decisions unanswered");
  });
});

// Intent: #683 - after Jev's reader check answered, the row read "last answer
// fails · 2222 tokens", an untranslated option id that also read like a failed
// call. It names the use and each reading in the window's language instead.
describe("ModelsSection - the decision row's last answer", () => {
  const slots: ModelSlotsView = {
    models: [
      {
        provider: "openai-codex",
        providerLabel: "Codex",
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        slots: ["low"],
      },
    ],
    byName: [],
    usingDefaults: false,
  };
  const jevAnswered = (last: DecisionLastAnswer): DecisionsView => ({
    ...DECISIONS,
    settings: {
      ...DEFAULT_DECISIONS,
      answerer: { kind: "native", id: "jev" },
      egress: { jev: { enabled: true, consentedVersion: DECISION_APPROVAL_VERSION } },
    },
    natives: DECISIONS.natives.map((native) => ({
      ...native,
      state: "ready",
      keyStored: true,
      consented: true,
      last,
    })),
  });
  const readerCheck: DecisionLastAnswer = {
    value: "fails",
    tokens: 2222,
    at: Date.parse("2026-12-12T16:09:00.000Z"),
    use: "card-reader",
    answers: [
      { question: "clear-sentences", value: "fails" },
      { question: "effect-stated", value: "passes" },
    ],
  };
  const lastLine = (html: string) =>
    html.match(/data-decision-last-answer[^>]*>([^<]*)</)?.[1]?.replaceAll("&#x27;", "'");

  it("names the use and each reading in words", () => {
    expect(lastLine(render(slots, jevAnswered(readerCheck)))).toBe(
      "last answer · Reader check on cards: sentences too long and opening says what it means · 2,222 tokens",
    );
  });

  it("says it in the window's language", () => {
    expect(lastLine(inLanguage("zh-Hans", () => render(slots, jevAnswered(readerCheck))))).toBe(
      "上次回答 · 卡片读者检查：句子太长和开头说明了对你的意义 · 2,222 个 token",
    );
  });

  it("says the tokens alone for a home that does not name the use", () => {
    const { use: _use, answers: _answers, ...older } = readerCheck;
    expect(lastLine(render(slots, jevAnswered(older)))).toBe("last answer · 2,222 tokens");
  });
});

describe("inline reasoning capability states", () => {
  const model = {
    provider: "test",
    providerLabel: "Test",
    id: "one",
    label: "One",
    slots: ["high" as const],
  };
  it("offers backend choices without a redundant effective-level hint", () => {
    const html = renderToStaticMarkup(
      <ReasoningControl
        model={{
          ...model,
          reasoningCapabilities: { levels: ["low", "medium", "high"] },
          reasoning: { high: { chosen: "xhigh", effective: { level: "high", lower: "capped" } } },
        }}
        slot="high"
      />,
    );
    expect(html).toContain('value="xhigh" disabled=""');
    expect(html).toContain(`<option value="">${REASONING_WORDS.useLevelDefault}</option>`);
    expect(html).not.toContain('class="fm-models-hint"');
    expect(html.match(/<option /g)).toHaveLength(5);
  });
  it("fixed models and unknown capabilities have no invented menu, and lost choices can be cleared", () => {
    for (const fixed of ["off", "default"] as const) {
      const html = renderToStaticMarkup(
        <ReasoningControl
          model={{ ...model, reasoningCapabilities: { levels: [], fixed } }}
          slot="high"
        />,
      );
      expect(html).not.toContain("<select");
      expect(html).toContain(renderToStaticMarkup(<span>{reasoningWord({ level: fixed })}</span>));
    }
    const html = renderToStaticMarkup(
      <ReasoningControl
        model={{ ...model, reasoning: { high: { chosen: "high" } } }}
        slot="high"
      />,
    );
    expect(html).not.toContain("<select");
    expect(html).toContain(REASONING_WORDS.useLevelDefault);
    expect(html).not.toContain("Saved High · choices unavailable");
  });
});

// INF-27 (FI3-1540): a fact that sits inside a pill reaches the keyboard and
// assistive technology through the control that holds it, not a native title.
describe("ModelsSection - facts a pill holds", () => {
  const slots: ModelSlotsView = {
    models: [
      {
        provider: "xai",
        providerLabel: "Grok",
        id: "grok-4.7",
        label: "Grok 4.7",
        slots: ["medium"],
        isNew: true,
      },
    ],
    byName: [],
    usingDefaults: false,
  };
  const pillOf = (html: string) =>
    html.match(/data-model-row="xai\/grok-4.7"[\s\S]*?×<\/button><\/span>/)?.[0] ?? "";

  /** The words a pill's name is described by, ahead of the board's instruction, in order. */
  const describedBy = (html: string, key: string) => {
    const pill =
      html.match(new RegExp(`data-model-row="${key}"[\\s\\S]*?<\\/span><\\/span>`))?.[0] ?? "";
    const ids = pill.match(/fm-models-chip-name"[^>]*aria-describedby="([^"]+)"/)?.[1] ?? "";
    return ids
      .split(" ")
      .map((id) =>
        id === "models-board-hint"
          ? "hint"
          : (html.match(new RegExp(`id="${id}" hidden="">([^<]*)</span>`))?.[1] ?? "?"),
      );
  };

  it("reads a new model's provider, its new mark and its note first in its pill's description", () => {
    const html = render(slots);
    expect(describedBy(html, "xai/grok-4.7")).toEqual([
      `Grok, new. ${newModelNote({ slots: ["medium"] })}`,
      "hint",
    ]);
    // A description by reference leaves aria-description unread, so none is set.
    expect(pillOf(html)).not.toContain('aria-description="Grok');
    expect(pillOf(html)).not.toContain("title=");
  });

  // INF-94: Not in use is where the note's "not in use" is true, so a new
  // model there carries it too, as the "new" mark it explains does.
  it("reads a new model's note on its pill in Not in use", () => {
    const html = render({
      models: [
        {
          provider: "xai",
          providerLabel: "Grok",
          id: "grok-4.7",
          label: "Grok 4.7",
          slots: [],
          isNew: true,
        },
      ],
      byName: [],
      usingDefaults: false,
    });
    expect(html.indexOf('data-model-row="xai/grok-4.7"')).toBeGreaterThan(
      html.indexOf('data-slot-group="off"'),
    );
    expect(describedBy(html, "xai/grok-4.7")).toEqual([
      `Grok, new. ${newModelNote({ slots: [] })}`,
      "hint",
    ]);
  });

  it("reads a placed model's provider in its pill's description", () => {
    const html = render({
      models: [
        {
          provider: "xai",
          providerLabel: "Grok",
          id: "grok-4.7",
          label: "Grok 4.7",
          slots: ["medium"],
        },
      ],
      byName: [],
      usingDefaults: false,
    });
    expect(describedBy(html, "xai/grok-4.7")).toEqual(["Grok", "hint"]);
  });

  it("says the × takes the model from that level only in its description", () => {
    const pill = pillOf(render(slots));
    expect(pill).toContain('aria-label="Remove Grok 4.7 from normal tasks"');
    expect(pill).toContain(`aria-description="${removeFromLevelOnly("medium")}"`);
  });
});

// INF-910 direction A applies to every shared board chip, without renaming its controls.
describe("ModelsSection - muted provider display", () => {
  it("separates provider words in every level and Not in use, preserving full accessible names", () => {
    const models: ModelSlotsView["models"] = [
      {
        provider: "anthropic-claude",
        providerLabel: "Claude",
        id: "claude-fable-5-1",
        label: "Claude Fable 5.1",
        slots: ["premium", "high", "medium", "low"],
      },
      {
        provider: "openai-codex",
        providerLabel: "Codex",
        id: "gpt-6-astra",
        label: "GPT-6 Astra",
        slots: [],
      },
      { provider: "xai", providerLabel: "Grok", id: "grok-4.7", label: "Grok 4.7", slots: [] },
      {
        provider: "openrouter",
        providerLabel: "OpenRouter",
        id: "anthropic/claude-fable-latest",
        label: "Anthropic: Claude Fable Latest",
        slots: [],
      },
    ];
    const html = render({ models, byName: [], usingDefaults: false });
    expect(
      html.match(/<span>Claude<\/span><span class="fm-models-chip-label">Fable 5.1<\/span>/g),
    ).toHaveLength(4);
    expect(html.match(/aria-label="Claude Fable 5.1"/g)).toHaveLength(4);
    for (const [provider, label] of [
      ["Codex", "GPT-6 Astra"],
      ["Grok", "4.7"],
      ["OpenRouter", "Anthropic: Claude Fable Latest"],
    ]) {
      expect(html).toContain(
        `<span>${provider}</span><span class="fm-models-chip-label">${label}</span>`,
      );
    }
    expect(html).toContain('aria-label="Remove Claude Fable 5.1 from premium tasks"');
  });

  it("renders a provider-only label once without empty model text and retains its pinned star", () => {
    const slots: ModelSlotsView = {
      models: [
        {
          provider: "anthropic-claude",
          providerLabel: "Claude",
          id: "claude",
          label: "Claude",
          slots: ["high"],
        },
      ],
      byName: [],
      usingDefaults: false,
    };
    const html = render(slots);
    expect(html).toContain("<span>Claude</span>");
    expect(html).not.toContain('<span class="fm-models-chip-label"></span>');
    const pinned = render(slots, DECISIONS, {
      ...ROUTING,
      pins: [{ provider: "claude", id: "claude" }],
    });
    expect(pinned).toContain('aria-label="Claude ✱"');
    expect(pinned).toContain('<span class="fm-models-chip-label"> ✱</span>');
  });
});
