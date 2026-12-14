import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { Input } from "../../src/renderer/src/design/core/Input";
import { TextArea } from "../../src/renderer/src/design/core/TextArea";

// Intent: #429's approved plan, part panel-field-send. @infinitary/ui's
// Input calls onSend on Enter or ⌘Enter (Ctrl+Enter on Linux and Windows);
// TextArea calls it on ⌘Enter while Enter adds a line; neither calls it
// during an input method's composition or on a held key's repeats. Real key
// presses in Chromium, on the real components a panel imports.

function Fields({ sent }: { sent: string[] }) {
  const [line, setLine] = useState("");
  const [lines, setLines] = useState("");
  return (
    <div>
      <Input
        aria-label="line"
        value={line}
        onChange={(event) => setLine(event.target.value)}
        onSend={() => {
          sent.push(`line:${line}`);
          setLine("");
        }}
      />
      <TextArea
        aria-label="lines"
        value={lines}
        onChange={(event) => setLines(event.target.value)}
        onSend={() => {
          sent.push(`lines:${lines}`);
          setLines("");
        }}
      />
    </div>
  );
}

function mount() {
  const sent: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(<Fields sent={sent} />));
  const line = host.querySelector<HTMLInputElement>('[aria-label="line"]');
  const lines = host.querySelector<HTMLTextAreaElement>('[aria-label="lines"]');
  if (!line || !lines) throw new Error("both fields render");
  return { sent, line, lines, unmount: () => root.unmount() };
}

/** A keydown as Chromium sends it for an input method's Enter or a held key, which no real press can make here. */
function keydown(target: HTMLElement, init: KeyboardEventInit & { keyCode?: number }) {
  const event = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

test("an Input sends on Enter, ⌘Enter and Ctrl+Enter, and not on Shift+Enter", async () => {
  const { sent, line, unmount } = mount();
  try {
    await userEvent.click(line);
    await userEvent.keyboard("hello{Enter}");
    await expect.poll(() => sent).toEqual(["line:hello"]);
    expect(line.value).toBe("");
    await userEvent.keyboard("two{Meta>}{Enter}{/Meta}");
    await userEvent.keyboard("three{Control>}{Enter}{/Control}");
    await userEvent.keyboard("four{Shift>}{Enter}{/Shift}");
    await expect.poll(() => sent).toEqual(["line:hello", "line:two", "line:three"]);
    expect(line.value).toBe("four");
  } finally {
    unmount();
  }
});

test("a TextArea adds a line on Enter and sends on ⌘Enter or Ctrl+Enter", async () => {
  const { sent, lines, unmount } = mount();
  try {
    await userEvent.click(lines);
    await userEvent.keyboard("first{Enter}second");
    expect(lines.value).toBe("first\nsecond");
    expect(sent).toEqual([]);
    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
    await expect.poll(() => sent).toEqual(["lines:first\nsecond"]);
    expect(lines.value).toBe("");
    await userEvent.keyboard("third{Control>}{Enter}{/Control}");
    await expect.poll(() => sent).toEqual(["lines:first\nsecond", "lines:third"]);
  } finally {
    unmount();
  }
});

test("neither field sends on an input method's Enter or a held key's repeat", async () => {
  const { sent, line, lines, unmount } = mount();
  try {
    for (const field of [line, lines]) {
      field.focus();
      for (const init of [
        { isComposing: true },
        { keyCode: 229 },
        { isComposing: true, metaKey: true },
        { keyCode: 229, ctrlKey: true },
        { repeat: true },
        { repeat: true, metaKey: true },
        { repeat: true, ctrlKey: true },
      ]) {
        const event = keydown(field, init);
        // A composing Enter stays the input method's; a repeat is kept from the field.
        expect(event.defaultPrevented, JSON.stringify(init)).toBe(
          Boolean(init.repeat) && (field === line || Boolean(init.metaKey || init.ctrlKey)),
        );
      }
    }
    expect(sent).toEqual([]);
    // The same dispatch, unmarked, sends: the marks are what held the send back.
    keydown(line, {});
    keydown(lines, { metaKey: true });
    expect(sent).toEqual(["line:", "lines:"]);
  } finally {
    unmount();
  }
});
