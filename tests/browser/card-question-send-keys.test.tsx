import type { CardAction, CardMessage, CardThread } from "@shared/cards";
import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { draftStandIn, seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, inCardBody, inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

// Intent: INF-11167's approved plan, the reply option (outside request #429): ⌘Enter, or
// Ctrl+Enter, in a question of the shown card's body sends what Chat sends as a reply that
// never closes the card; with the field empty it sends the answers alone, a Recommended
// pick included; a preview's unnamed
// control asks nothing; Enter keeps its jobs; Chat names the key while focus is in a question.
// The main process's witness is its own test (src/main/questionSendKey.test.ts): here the
// bridge's offer is read as it reaches the window, and the stand-in for the main process
// answers that it sends exactly when the bridge asked.
// Fixture: a first mate card asking where a survey starts.

const CARD_ID = "card-question-send";
const TITLE = "Choose where the survey starts";
const ACTIONS: CardAction[] = [
  { id: "go", label: "Start the survey", default: true },
  { id: "later", label: "Not now" },
];
const BODY = `
  <fieldset><legend>Which harbour?</legend>
    <label><input type="radio" name="harbour" value="north"> North Basin</label>
    <label><input type="radio" name="harbour" value="south" data-inf-recommended> <span id="south-words">South Basin</span></label>
  </fieldset>
  <label><span id="notes-words">Notes for the crew</span> <textarea id="notes" name="crew_notes"></textarea></label>
  <label><span id="line-words">One line for the log</span> <input id="line" type="text" name="log_line"></label>
  <p><span id="preview-words">Preview tide</span> <input id="preview" type="text"></p>`;

test("the send key in a card's question sends a reply and never chooses", async () => {
  const home = subscribed(
    await seededHome({ cardId: CARD_ID, title: TITLE, body: BODY, actions: ACTIONS }),
  );
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:cards:seen-update", { ok: true });
  const saved = home["inf:cards:drafts"];
  bridge.answer("inf:cards:draft", draftStandIn(Array.isArray(saved) ? saved : []).change);
  bridge.answer("inf:keyboard:send", (_press, _frame, asks) => ({ sent: asks }));
  const messages: CardMessage[] = [];
  bridge.answer("inf:cards:reply", (cardId, reply): CardThread => {
    const text = typeof reply === "string" ? reply : (reply.text ?? "");
    messages.push({ id: messages.length + 1, cardId, who: "captain", text, at: Date.now() });
    return { cardId, messages: [...messages] };
  });
  await openSize();
  await openWindow(bridge);
  const frame = await bodyDrawn(TITLE);
  await stageAtRest();
  const mac = navigator.platform.toLowerCase().includes("mac");
  const sendKey = mac ? "{Meta>}{Enter}{/Meta}" : "{Control>}{Enter}{/Control}";
  const offers = () => bridge.requests("inf:keyboard:send");
  const replies = () => bridge.requests("inf:cards:reply");
  const chat = () => inShown(`[data-card-chat="${CARD_ID}"]`);
  const field = () => inShown(`[data-card-reply="${CARD_ID}"] textarea`) as HTMLTextAreaElement;
  const answer = (name: string) => (reply: unknown) =>
    (reply as { answers?: { name: string; values: string[] }[] }).answers?.find(
      (one) => one.name === name,
    )?.values;

  // With the field empty, a pick of the Recommended option goes alone, from an option: it
  // matches what the author proposed, yet it is the person's own answer. It comes first,
  // while no other answer differs from the author's.
  await commands.clickWordsInFrame(`${TITLE} body`, "#south-words", "South Basin");
  await userEvent.keyboard(sendKey);
  await expect.poll(() => replies().length).toBe(1);
  expect(offers()[0]?.[2]).toBe(true);
  const [, alone] = replies()[0] ?? [];
  expect((alone as { text?: string }).text).toBeUndefined();
  expect(answer("harbour")(alone)).toEqual(["south"]);

  // Enter keeps its jobs: a box of lines adds a line and sends nothing.
  await commands.clickWordsInFrame(`${TITLE} body`, "#notes-words", "Notes for the crew");
  await userEvent.keyboard("Bring the chart{Enter}and the log");
  await expect
    .poll(() =>
      inCardBody(TITLE, () => (document.getElementById("notes") as HTMLTextAreaElement).value),
    )
    .toBe("Bring the chart\nand the log");
  expect(offers()).toHaveLength(1);

  // Chat names the send key while focus rests on a question. A test page carries no
  // desktop mark, so the window reads as a Mac's on every system (desktop.ts).
  await expect.poll(() => chat().textContent).toContain("⌘⏎");

  // An unnamed control, as a preview draws, asks nothing: its offer only gives the press back.
  await commands.clickWordsInFrame(`${TITLE} body`, "#preview-words", "Preview tide");
  await userEvent.keyboard("{Tab}");
  await expect.poll(() => inCardBody(TITLE, () => document.activeElement?.id)).toBe("preview");
  await expect.poll(() => chat().textContent).not.toContain("⌘⏎");
  await userEvent.keyboard(sendKey);
  await expect.poll(() => offers().length).toBe(2);
  expect(offers()[1]?.[1]).toBe(frame.name);
  expect(offers()[1]?.[2]).toBe(false);
  expect(offers()[1]?.[0]).toMatchObject({ key: "Enter", meta: mac, ctrl: !mac, repeat: false });
  expect(replies()).toHaveLength(1);

  // Words in the reply field go with the answers, from a one-line question.
  await userEvent.click(page.elementLocator(field()));
  await userEvent.keyboard("Which tide suits the boat?");
  await commands.clickWordsInFrame(`${TITLE} body`, "#line-words", "One line for the log");
  await userEvent.keyboard("Fair winds");
  await userEvent.keyboard(sendKey);
  await expect.poll(() => replies().length).toBe(2);
  expect(offers()[2]?.[2]).toBe(true);
  const [, withWords] = replies()[1] ?? [];
  expect((withWords as { text?: string }).text).toBe("Which tide suits the boat?");
  expect(answer("log_line")(withWords)).toEqual(["Fair winds"]);
  // The caret goes to the card's field, as Chat leaves it.
  await expect.poll(() => document.activeElement).toBe(field());

  // The send key never chooses: no footer press left the card.
  expect(bridge.requests("inf:cards:act")).toEqual([]);
});
