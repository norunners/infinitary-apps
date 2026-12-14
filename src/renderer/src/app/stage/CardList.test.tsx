import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CARD_MAX_HEIGHT } from "../../design/cards/ResponseCard";
import { CardList, CardListHead, rowMark } from "./CardList";

const sampleCard = (id: string, title: string): Card => ({
  id,
  title,
  body: `<p>${title}</p>`,
  author: "crewmate",
  meta: "crewmate",
  taskId: `task-${id}`,
  priority: 20,
  status: "ready",
  actions: [{ id: "yes", label: "Approve", default: true }],
  createdAt: Date.UTC(2026, 11, 5, 12, 0),
});

// INF-9455, the captain's ask and choice A ("One dot, working wins"): one dot
// on the left of each list row, orange while its crewmate works, else blue
// while unread, keeping the unread title bright and bold either way.
describe("CardList working and unread dot", () => {
  it("picks working over unread for a row's left dot", () => {
    expect(rowMark(true, false)).toBe("working");
    expect(rowMark(false, true)).toBe("unread");
    expect(rowMark(true, true)).toBe("working");
    expect(rowMark(false, false)).toBe("none");
  });

  it("renders the busy StatusDot with its label and keeps unread title weight when both apply", () => {
    const entries = [
      sampleCard("c-work", "Working row"),
      sampleCard("c-unread", "Unread row"),
      sampleCard("c-both", "Working and unread row"),
      sampleCard("c-neither", "Idle read row"),
    ];
    const html = renderToStaticMarkup(
      <CardList
        entries={entries}
        aside={[]}
        lit={0}
        unreadIds={["c-unread", "c-both"]}
        workingIds={["c-work", "c-both"]}
        width={800}
        resting
        onLight={() => {}}
        onOpen={() => {}}
        onPutAside={() => {}}
        onPutAllAside={() => {}}
        onDone={() => {}}
        onBringBack={() => {}}
      />,
    );

    const rowHtml = (id: string) => {
      const marker = html.indexOf(`data-list-row-id="${id}"`);
      expect(marker).toBeGreaterThan(-1);
      const start = html.lastIndexOf("<div ", marker);
      const next = html.indexOf("<div ", marker);
      return next === -1 ? html.slice(start) : html.slice(start, next);
    };

    const workRow = rowHtml("c-work");
    expect(workRow).toContain('data-list-row-dot="working"');
    expect(workRow).toContain('data-tone="busy"');
    expect(workRow).toContain(`aria-label="${m.uiCardListWorking()}"`);
    expect(workRow).toContain("aria-describedby=");
    expect(workRow).not.toContain('data-list-row-dot="unread"');

    const unreadRow = rowHtml("c-unread");
    expect(unreadRow).toContain('data-list-row-dot="unread"');
    expect(unreadRow).not.toContain('data-list-row-dot="working"');
    expect(unreadRow).toContain("font-weight:500");

    const bothRow = rowHtml("c-both");
    expect(bothRow).toContain('data-list-row-dot="working"');
    expect(bothRow).toContain('data-tone="busy"');
    expect(bothRow).not.toContain('data-list-row-dot="unread"');
    expect(bothRow).toContain("data-list-row-new");
    expect(bothRow).toContain("font-weight:500");

    const neitherRow = rowHtml("c-neither");
    expect(neitherRow).not.toContain("data-list-row-dot=");
    expect(neitherRow).not.toContain("aria-describedby=");
  });
});

// The captain's ask (INF-9496): add a title bar ("Waiting on you") to the
// resting card list with a top-right put-aside button that minimizes all cards.
describe("CardList title bar", () => {
  it("renders the Waiting on you title and Put every card aside button before the rows", () => {
    const html = renderToStaticMarkup(
      <CardList
        entries={[
          sampleCard("c-1", "Approve the outline for the setup guide"),
          sampleCard("c-2", "Ship the rate limit fix today?"),
        ]}
        aside={[]}
        lit={0}
        unreadIds={["c-1"]}
        width={800}
        resting
        minimizeAllKeys={{
          keys: "⌥⇧⌘M",
          "aria-keyshortcuts": "Alt+Shift+Meta+M",
          "data-key-command": "cards.minimize-all",
        }}
        onLight={() => {}}
        onOpen={() => {}}
        onPutAside={() => {}}
        onPutAllAside={() => {}}
        onDone={() => {}}
        onBringBack={() => {}}
      />,
    );

    expect(html).toContain(`data-card-list-title=""`);
    expect(html).toContain(`>${m.uiCardListTitle()}<`);
    expect(html).toContain(`data-card-list-put-all-aside=""`);
    expect(html).toContain(`aria-label="${m.uiCardPutEveryCardAside()}"`);
    expect(html).toContain(`aria-description="${m.uiCardPutEveryCardAsideRest()}"`);
    expect(html).toContain('aria-keyshortcuts="Alt+Shift+Meta+M"');
    expect(html).toContain('data-key-command="cards.minimize-all"');
    expect(html).toContain(`max-height:min(60vh, 528px, ${CARD_MAX_HEIGHT})`);
    expect(html.indexOf("data-card-list-put-all-aside")).toBeLessThan(
      html.indexOf('role="listbox"'),
    );
  });

  it("calls onPutAllAside once per click on the head minus without opening a row", () => {
    const onPutAllAside = vi.fn();
    const onOpen = vi.fn();
    const head = CardListHead({
      minimizeAllKeys: {
        keys: "⌥⇧⌘M",
        "aria-keyshortcuts": "Alt+Shift+Meta+M",
        "data-key-command": "cards.minimize-all",
      },
      onPutAllAside,
    }) as ReactElement<{ children: [ReactElement, ReactElement<{ onClick: () => void }>] }>;

    const button = head.props.children[1];
    button.props.onClick();
    expect(onPutAllAside).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
