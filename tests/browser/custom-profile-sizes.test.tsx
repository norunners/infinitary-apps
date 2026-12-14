import type { CustomCapabilityProfile, CustomListedModel } from "@shared/customApi";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import {
  CustomProfileSizes,
  CustomSizeFields,
} from "../../src/renderer/src/accounts/CustomModelSizes";

// Intent: INF-9929's approved plan, part 7, chosen by the captain ("fill") -
// a custom model line the server left without sizes, whose picked profile's
// catalog entry states a context window and an output limit, offers that
// profile's sizes showing both numbers; one press fills both fields as typed
// numbers the person can change, and nothing fills on its own. Every control
// is reached from the keyboard (docs/keyboard.md, "A new feature").

/** Pi's bundled catalog entry for Claude Fable 5.2 on Anthropic, as the profile list carries it. */
const FABLE: CustomCapabilityProfile = {
  id: "anthropic/claude-fable-5-2",
  label: "Claude Fable 5.2 · anthropic",
  protocol: "anthropic-messages",
  cacheRetentions: ["none", "short", "long"],
  sizes: { context: 1000000, output: 128000 },
};
/** A profile whose catalog entry states no usable sizes. */
const UNSIZED: CustomCapabilityProfile = {
  id: "openai/o-unsized",
  label: "Unsized · openai",
  protocol: "anthropic-messages",
  cacheRetentions: ["none"],
};

type Line = { id: string; context: number; output: number; reasoningProfile?: string };
type Asked = { listed?: CustomListedModel[]; sizesUnknown?: boolean };
/** LiteLLM's model list as it answers: IDs with no sizes. */
const LITELLM_LIST: CustomListedModel[] = [{ id: "claude-fable-5-2" }];
const blank = (reasoningProfile?: string): Line => ({
  id: "claude-fable-5-2",
  context: 0,
  output: 0,
  reasoningProfile,
});

/** One model line's size fields and the offer under them, holding the line as the form does. */
function SizedLine({ start, asked }: { start: Line; asked: Asked }) {
  const [line, setLine] = useState(start);
  return (
    <div data-line>
      <CustomSizeFields
        contextId="line-context"
        name="claude-fable-5-2"
        sizes={line}
        invalid={{ context: false, output: false }}
        locked={{ context: false, output: false }}
        onChange={(sizes) => setLine((current) => ({ ...current, ...sizes }))}
      />
      <CustomProfileSizes
        contextId="line-context"
        name="claude-fable-5-2"
        line={line}
        profiles={[FABLE, UNSIZED]}
        listed={asked.listed}
        sizesUnknown={asked.sizesUnknown ?? false}
        onUse={(sizes) => setLine((current) => ({ ...current, ...sizes }))}
      />
    </div>
  );
}

function mount(start: Line, asked: Asked) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(<SizedLine start={start} asked={asked} />);
  return { host, root };
}
const field = (host: HTMLElement, label: RegExp) =>
  [...host.querySelectorAll("input")].find((input) =>
    label.test(input.getAttribute("aria-label") ?? ""),
  ) as HTMLInputElement;
const offer = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-custom-profile-sizes]");

test("a line with no sizes offers its profile's catalog sizes, and one press fills both as numbers the person can change", async () => {
  const { host, root } = mount(blank(FABLE.id), { listed: LITELLM_LIST });
  try {
    await expect.poll(() => offer(host)).not.toBeNull();
    const shown = offer(host) as HTMLElement;
    expect(shown.innerText).toContain("Claude Fable 5.2 · anthropic");
    expect(shown.innerText).toContain("1,000,000 context");
    expect(shown.innerText).toContain("128,000 output tokens");
    // Nothing fills until the press.
    expect(field(host, /^Context tokens/).value).toBe("");
    expect(field(host, /^Output tokens/).value).toBe("");

    // The press, from the keyboard, fills both fields and moves to the context field.
    const use = shown.querySelector("button") as HTMLButtonElement;
    expect(use.getAttribute("aria-label")).toBe("Use these sizes for claude-fable-5-2");
    use.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => field(host, /^Context tokens/).value).toBe("1000000");
    expect(field(host, /^Output tokens/).value).toBe("128000");
    expect(offer(host)).toBeNull();
    expect(document.activeElement).toBe(field(host, /^Context tokens/));

    // The filled numbers are the person's to change.
    await userEvent.clear(field(host, /^Context tokens/));
    await userEvent.type(field(host, /^Context tokens/), "200000");
    expect(field(host, /^Context tokens/).value).toBe("200000");
    expect(field(host, /^Output tokens/).value).toBe("128000");
  } finally {
    root.unmount();
    host.remove();
  }
});

test("the offer shows only once the server was asked and stated no size for the line", async () => {
  const cases: [string, Line, Asked, boolean][] = [
    ["Save marked the sizes unknown", blank(FABLE.id), { sizesUnknown: true }, true],
    ["before the server was asked", blank(FABLE.id), {}, false],
    // Typed by hand after Fetch from server, or its listed sizes cleared: the server's
    // own sizes fill it at Save, so the catalog's never cover them.
    [
      "the list sizes the line's ID",
      blank(FABLE.id),
      { listed: [{ id: "claude-fable-5-2", context: 200000, output: 64000 }] },
      false,
    ],
    ["a size is typed", { ...blank(FABLE.id), context: 200000 }, { listed: LITELLM_LIST }, false],
    ["the profile states no sizes", blank(UNSIZED.id), { listed: LITELLM_LIST }, false],
    ["no profile is picked", blank(), { listed: LITELLM_LIST }, false],
  ];
  for (const [what, start, asked, offers] of cases) {
    const { host, root } = mount(start, asked);
    try {
      await expect.poll(() => host.querySelectorAll("input").length).toBe(2);
      expect(Boolean(offer(host)), what).toBe(offers);
      expect(field(host, /^Context tokens/).value).toBe(start.context ? String(start.context) : "");
    } finally {
      root.unmount();
      host.remove();
    }
  }
});
