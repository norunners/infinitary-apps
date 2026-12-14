import type { KeyPress } from "@shared/keyboard";
import { describe, expect, it } from "vitest";
import { type SendField, sendKeyAction } from "./fieldKeys";

// Intent: #429's approved plan, part panel-field-send. A panel's one-line
// Input sends on Enter, ⌘Enter or Ctrl+Enter; its TextArea sends on ⌘Enter
// or Ctrl+Enter while Enter adds a line; neither sends during an input
// method's composition or on a held key's repeats.
//
// A bounded check: every combination of the four modifiers, composition and
// repeat, for Enter and two other keys, in both fields - 384 cases - run on
// the real function. The expected answer is worked out below, never from the
// function: which keys send, and that composition and repeats never do, are
// the plan's words; that Shift or Option holds back an Input's Enter, and that
// a repeat is kept from the field, follow the message box's Enter
// (`enterAction` in composerKeys.ts).

const KEYS = ["Enter", "a", "Tab"] as const;
const FLAGS = ["meta", "ctrl", "shift", "alt", "composing", "repeat"] as const;

function everyCase(): { keys: KeyPress; field: SendField }[] {
  const cases: { keys: KeyPress; field: SendField }[] = [];
  for (const field of ["line", "lines"] as const) {
    for (const key of KEYS) {
      for (let bits = 0; bits < 1 << FLAGS.length; bits += 1) {
        const flag = (name: (typeof FLAGS)[number]) => (bits & (1 << FLAGS.indexOf(name))) !== 0;
        cases.push({
          field,
          keys: {
            key,
            code: key === "Enter" ? "Enter" : key === "a" ? "KeyA" : "Tab",
            meta: flag("meta"),
            ctrl: flag("ctrl"),
            shift: flag("shift"),
            alt: flag("alt"),
            composing: flag("composing"),
            repeat: flag("repeat"),
          },
        });
      }
    }
  }
  return cases;
}

function planned({ keys, field }: { keys: KeyPress; field: SendField }) {
  const enter = keys.key === "Enter";
  const chord = keys.meta || keys.ctrl;
  const plainEnter = !keys.shift && !keys.alt;
  const sendKey = enter && (chord || (field === "line" && plainEnter));
  // An input method's Enter is the input method's, whatever else is held.
  if (!sendKey || keys.composing) return { sends: false, keepsKey: false };
  // A held key sends once: its repeats send nothing, and type nothing either.
  return { sends: !keys.repeat, keepsKey: true };
}

describe("the keys a library field sends on", () => {
  const cases = everyCase();

  it("sends exactly where the plan says, in every case", () => {
    const wrong = cases.filter((one) => {
      const action = sendKeyAction(one.keys, one.field);
      const want = planned(one);
      return (action === "send") !== want.sends || (action !== "pass") !== want.keepsKey;
    });
    expect(wrong).toEqual([]);
  });

  it("never sends while composing or on a repeat", () => {
    const sent = cases.filter(
      ({ keys, field }) => (keys.composing || keys.repeat) && sendKeyAction(keys, field) === "send",
    );
    expect(sent).toEqual([]);
  });

  it("leaves a plain Enter in a TextArea to add its line, and sends it from an Input", () => {
    const enter: KeyPress = {
      key: "Enter",
      code: "Enter",
      meta: false,
      ctrl: false,
      shift: false,
      alt: false,
      composing: false,
      repeat: false,
    };
    expect(sendKeyAction(enter, "lines")).toBe("pass");
    expect(sendKeyAction(enter, "line")).toBe("send");
    expect(sendKeyAction({ ...enter, meta: true }, "lines")).toBe("send");
    expect(sendKeyAction({ ...enter, ctrl: true }, "lines")).toBe("send");
  });
});
