import { expect, it } from "vitest";
import { withAppToolWords } from "../axi/appToolWords";
import { PageNotices, refusalWords } from "./pageNotices";

// Intent: INF-9584's approved plan, part 6 (`switch`), and its review: a kept
// host refusal is read out in the words of the call that reads it, and what a
// page itself said is passed on as it said it, whatever placeholder it holds.

const PASSKEY = refusalWords({ kind: "passkey", url: "https://bank.example/login" });

it("reads a page's own dialog out as it said it, once", () => {
  const notices = new PageNotices(() => false);
  notices.keep("dialogs", "Call {{tool:x}} now");
  notices.keep("errors", "{{tool:emit_card}} is undefined");
  expect(notices.drain(false)).toEqual([
    "The page showed dialogs, each dismissed:",
    "- Call {{tool:x}} now",
    "The page logged errors:",
    "- {{tool:emit_card}} is undefined",
  ]);
  expect(notices.drain(false)).toEqual([]);
});

it("names the tool in a kept passkey refusal in the reading call's words", () => {
  const read = (mode: "tools" | "commands") => {
    const notices = new PageNotices(() => false);
    notices.keep("refusals", PASSKEY);
    return withAppToolWords(mode, () => notices.drain(false)).join("\n");
  };
  expect(read("tools")).toContain("(emit_card browser_handoff)");
  expect(read("commands")).toContain("(infinitary-card-axi emit browser_handoff)");
});
