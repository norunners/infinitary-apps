// @ts-check
/**
 * The task record's three tabs (INF-2261), the shown one named by the host's
 * `view` state. On Info the host draws the attention sentence, the goal with
 * the captain's words, the shared task facts (the crew summary's own,
 * FI3-565 piece 2) and the row of facts above this body, which ends the tab
 * with one closed More row: the record's remaining facts, Knowledge used and
 * live validation. Cards lists every card the task showed; Activity is its
 * timeline. The host owns identity/state/close, the tabs and the action bar:
 * every button, Show the card included, is the bar's (FI3-565 piece 4), and
 * the bar says nothing of its own (FI3-948) but why a start could not begin.
 * Its
 * actions are `open-card`, a Cards row link (FI3-579 piece 1); and, where
 * the window has knowledge, `open-knowledge`, a Knowledge used row that
 * opens the revision the work used in the Knowledge browser's inspector
 * (docs/knowledge.md, "Knowledge used on a task"). Every other task's key it
 * writes - what it waits on, its parent, the key on an Activity line another
 * task wrote (docs/task-record.md, "Whom an event concerns") - is plain
 * text the bridge links, as in a card's body (FI3-1271). Native
 * disclosures stay mounted across pushes, preserving open state and focus;
 * Activity keeps unchanged lines and disclosure summaries mounted so a
 * pointer press survives an update (INF-1140). A changed line opens as the
 * reader left it, read from the line itself, never its toggle event
 * (INF-1138), and a control a push rebuilds keeps the keyboard's focus
 * (FI3-1279). Times read relative,
 * the exact time on rest, the pointer's or the keyboard's focus, in the
 * app's label drawn in this page (`restLabel`). A pull request a line
 * names links to its page, where the host says which words name it. All
 * task-authored strings use textContent, never HTML.
 */
(function record(/** @type {import("@shared/plugins/bridge").FrameBridgeApi} */ bridge) {
  /** @typedef {import("@shared/tasks").TaskDetail} Detail */
  /** @typedef {import("@shared/tasks").TaskActivityRow} Row */
  /** @typedef {import("@shared/knowledge").KnowledgeUses} Uses */

  const TIMELINE_TAIL = 8;
  /**
   * The locale this frame's document names for dates and times
   * (`FRAME_LOCALE_ATTRIBUTE` in src/shared/plugins/frameDocument.ts), since
   * a bare date call writes US forms in the packaged Mac app.
   */
  const frameLocale = document.documentElement?.getAttribute("data-locale") ?? undefined;

  const root = /** @type {HTMLElement} */ (must(document.querySelector("[data-record]")));
  const taskId = root.getAttribute("data-task-id") ?? "";
  // Only where the window has knowledge does the record read what the work used.
  const knowledge = root.getAttribute("data-knowledge") === "on";
  /**
   * The record's words, worded by the window in its language and stamped on
   * the root (`recordWords` beside this file; docs/i18n.md, "The task
   * record's frame"): this page cannot read the catalog itself.
   * @type {{ locale?: string, words?: Record<string, string | Record<string, string>> }}
   */
  const recordWords = (() => {
    try {
      return JSON.parse(root.getAttribute("data-record-words") ?? "{}") ?? {};
    } catch {
      return {};
    }
  })();
  const wordsLocale = recordWords.locale;
  const pluralRules = new Intl.PluralRules(wordsLocale);
  for (const el of document.querySelectorAll("[data-record-word]")) {
    el.textContent = word(el.getAttribute("data-record-word") ?? "");
  }
  const noteEl = /** @type {HTMLElement} */ (must(document.querySelector("[data-record-note]")));
  const contentEl = /** @type {HTMLElement} */ (
    must(document.querySelector("[data-record-content]"))
  );
  const cardsEl = must(document.querySelector("[data-record-cards]"));
  const earlierEl = /** @type {HTMLElement} */ (
    must(document.querySelector("[data-record-earlier]"))
  );
  const earlierLabelEl = must(document.querySelector("[data-record-earlier-label]"));
  const historyEl = must(document.querySelector("[data-record-history]"));
  const timelineEl = must(document.querySelector("[data-record-timeline]"));
  const caretEl = must(document.querySelector('[data-record-section="details"] .caret'));
  const morePreviewEl = must(document.querySelector("[data-record-more-preview]"));
  const factsEl = must(document.querySelector("[data-record-facts]"));
  const usesEl = must(document.querySelector("[data-record-knowledge]"));
  const usesCountEl = must(document.querySelector("[data-record-knowledge-count]"));
  const usesMoreEl = /** @type {HTMLElement} */ (
    must(document.querySelector("[data-record-knowledge-more]"))
  );
  let readable = false;

  /** @type {Detail | null} */
  let detail = null;
  /** What the work declared it used, as `knowledge.uses` last answered; null before it does. @type {Uses | null} */
  let uses = null;
  /**
   * Every relative time on the page, repainted each minute in place (the
   * text only - never a disclosure or its DOM).
   * @type {{ node: Element, at: number, text: (at: number) => string }[]}
   */
  let ages = [];
  /**
   * Each Activity line that opens, by its event, as the page shows it now.
   * A push keeps unchanged lines; a replacement opens where its old line is open:
   * a click opens a line at once but fires its toggle event a task later,
   * so a push between the two reads the line, never the event (INF-1138).
   * @type {Map<number, HTMLDetailsElement>}
   */
  let lines = new Map();
  /**
   * Whether each line a push took away was open as it left the page. A
   * click that changes it afterwards landed on the line just before the
   * push replaced it - as a script does that found the line first - and
   * the line drawn in its place follows.
   * @type {WeakMap<HTMLDetailsElement, boolean>}
   */
  const leftOpen = new WeakMap();
  /**
   * Rendered Activity rows, keyed by event, with their age registrations.
   * Keeping a row in the page (not merely reusing it in replaceChildren)
   * lets Chromium deliver a release to the node that received the press.
   * @typedef {{ node: HTMLElement, key: string, summaryKey: string, ages: typeof ages, disclosure?: HTMLDetailsElement }} ActivityView
   * @type {Map<number, ActivityView>}
   */
  const activityViews = new Map();
  /** Exact-source disclosures kept across refreshes, never live card controls.
   * @type {Map<string, {node: HTMLDetailsElement, key: string, ages: typeof ages}>} */
  const sourceViews = new Map();
  /** Raw panels follow their retained entry, even when an Activity body is rebuilt.
   * Read the live node, not its deferred toggle event, as with Activity lines.
   * @type {Map<string, HTMLDetailsElement>} */
  const rawViews = new Map();
  /** @type {Map<number, NonNullable<Detail["timeline"]>[number]>} */
  let sourceByEvent = new Map();
  /** @type {Map<string, NonNullable<Detail["timeline"]>[number]>} */
  let sourceById = new Map();
  /** @type {Map<number, NonNullable<Detail["timeline"]>>} */
  let actionsByRow = new Map();
  let comparisonOpen = false;

  /**
   * @template {Element} T
   * @param {T | null} node
   * @returns {T}
   */
  function must(node) {
    if (!node) throw new Error("Record template markup is missing a region");
    return node;
  }

  /**
   * @param {string} name
   * @param {boolean} shown
   */
  function section(name, shown) {
    const node = /** @type {HTMLElement} */ (
      must(document.querySelector(`[data-record-section="${name}"]`))
    );
    node.hidden = !shown;
  }

  /**
   * @param {string} className
   * @param {string} text
   */
  function span(className, text) {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    return node;
  }

  /**
   * One of the record's words by its catalog name, its `{placeholder}`s
   * filled: a plural word takes the form `count` picks and writes the count
   * in the words' locale. A name the template lacks answers itself.
   * @param {string} name
   * @param {Record<string, string | number>} [fills]
   */
  function word(name, fills = {}) {
    const entry = recordWords.words?.[name];
    const count = fills.count;
    const template =
      typeof entry === "object" && entry !== null
        ? (entry[pluralRules.select(Number(count ?? 0))] ?? entry.other)
        : entry;
    if (typeof template !== "string") return name;
    return template.replace(/\{(\w+)\}/g, (whole, key) => {
      const fill = fills[key];
      if (fill === undefined) return whole;
      return typeof fill === "number" ? fill.toLocaleString(wordsLocale) : fill;
    });
  }

  /** @param {number} at */
  function ago(at) {
    const minutes = Math.max(0, Math.floor((Date.now() - at) / 60_000));
    if (minutes < 1) return word("recordAgeJustNow");
    if (minutes < 60) return word("recordAgeMinutes", { count: minutes });
    if (minutes < 1440) return word("recordAgeHours", { count: Math.floor(minutes / 60) });
    return word("recordAgeDays", { count: Math.floor(minutes / 1440) });
  }

  /** The activity gutter's short form, as the feed paints its ages. @param {number} at */
  function short(at) {
    const minutes = Math.max(0, Math.floor((Date.now() - at) / 60_000));
    if (minutes < 1) return word("recordAgeShortNow");
    if (minutes < 60) return word("recordAgeShortMinutes", { minutes: String(minutes) });
    if (minutes < 1440)
      return word("recordAgeShortHours", { hours: String(Math.floor(minutes / 60)) });
    return word("recordAgeShortDays", { days: String(Math.floor(minutes / 1440)) });
  }

  /**
   * The label the app draws for a fact on rest (the design skill's
   * IconButton label; docs/keyboard.md, "Facts shown on rest"), drawn in this
   * page, which the window's own label cannot reach: the exact time behind a
   * short age. The pointer's rest or the keyboard's focus shows it after
   * `--delay-label`, or at once while one shows or just went; leaving, a
   * press or any key lets it go, and Esc while it shows lets it go and
   * nothing else. It is decoration, hidden from assistive technology: the
   * age's own name carries the same words.
   */
  const restLabel = (() => {
    /** How soon after a label went the next one still shows at once, ms (`LABEL_RECENT_MS`). */
    const RECENT_MS = 400;
    /** @type {HTMLElement | null} */
    let el = null;
    /** @type {Element | null} */
    let on = null;
    /** The age waiting for its first label (`wait`), as the window's label keeps it. @type {Element | null} */
    let pending = null;
    let wait = 0;
    let goneAt = Number.NEGATIVE_INFINITY;
    /**
     * The key press that last took a label away, and the age it showed for:
     * the Esc that lets it go does nothing else.
     * @type {{ event: Event, from: Element } | null}
     */
    let took = null;

    /** @param {string} name */
    function token(name) {
      const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const amount = Number.parseFloat(value);
      if (!Number.isFinite(amount)) return 0;
      return value.endsWith("ms") ? amount : amount * 1000;
    }

    function hide() {
      window.clearTimeout(wait);
      pending = null;
      if (on) goneAt = performance.now();
      on = null;
      if (el) el.hidden = true;
    }

    function label() {
      if (el) return el;
      el = document.createElement("div");
      el.setAttribute("data-record-label", "");
      el.setAttribute("aria-hidden", "true");
      el.hidden = true;
      document.body.appendChild(el);
      document.addEventListener("pointerdown", hide, true);
      document.addEventListener(
        "keydown",
        (event) => {
          took = on && el && !el.hidden ? { event, from: on } : null;
          hide();
        },
        true,
      );
      window.addEventListener("blur", hide);
      return el;
    }

    /**
     * Centred under the anchor, or over it near the page's bottom, inside the page.
     * @param {Element} anchor
     * @param {string} words
     */
    function show(anchor, words) {
      if (!anchor.isConnected) return;
      const node = label();
      node.textContent = words;
      node.hidden = false;
      const box = anchor.getBoundingClientRect();
      const edge = 8;
      const gap = 6;
      const x = Math.max(
        edge,
        Math.min(
          window.innerWidth - edge - node.offsetWidth,
          (box.left + box.right) / 2 - node.offsetWidth / 2,
        ),
      );
      const below = box.bottom + gap;
      const y =
        below + node.offsetHeight <= window.innerHeight - edge
          ? below
          : box.top - gap - node.offsetHeight;
      node.style.left = `${Math.round(x)}px`;
      node.style.top = `${Math.round(Math.max(edge, y))}px`;
      on = anchor;
    }

    /**
     * Leaving an age takes its own label, or its own wait for one, and
     * nothing another age shows or waits for (`labelLeave`).
     * @param {Element} anchor
     */
    function leave(anchor) {
      if (pending === anchor) {
        window.clearTimeout(wait);
        pending = null;
      }
      if (on === anchor) hide();
    }

    /** @param {Element} anchor @param {string} words */
    function enter(anchor, words) {
      window.clearTimeout(wait);
      pending = null;
      if ((on && el && !el.hidden) || performance.now() - goneAt < RECENT_MS) {
        show(anchor, words);
        return;
      }
      pending = anchor;
      wait = window.setTimeout(() => {
        pending = null;
        show(anchor, words);
      }, token("--delay-label"));
    }

    return {
      /**
       * Shows `words()` for `anchor` on the pointer's rest over `anchor`
       * and the keyboard's focus on `holder`: the age itself, or the
       * control the age sits in, which carries it.
       * @param {Element} anchor
       * @param {Element} holder
       * @param {() => string} words
       */
      hold(anchor, holder, words) {
        anchor.addEventListener("pointerenter", (event) => {
          if (/** @type {PointerEvent} */ (event).pointerType === "mouse") enter(anchor, words());
        });
        anchor.addEventListener("pointerleave", () => leave(anchor));
        // The keyboard rests on it as the pointer does; a click's focus shows no label of its own.
        holder.addEventListener("focus", () => {
          if (holder.matches(":focus-visible")) enter(anchor, words());
        });
        holder.addEventListener("blur", () => leave(anchor));
        holder.addEventListener("keydown", (event) => {
          const key = /** @type {KeyboardEvent} */ (event).key;
          if (key !== "Escape" || took?.event !== event || took.from !== anchor) return;
          event.preventDefault();
          event.stopPropagation();
        });
      },
      /** A drawing took the anchor away: its label goes with it. */
      drop() {
        if (on && !on.isConnected) hide();
      },
    };
  })();

  /**
   * A node whose text is a relative time, with its exact time on rest, the
   * pointer's or the keyboard's focus (`restLabel`). The age is a Tab stop
   * named by both, unless it sits in a control (`holder`, an Activity line
   * that opens), which then takes the keyboard's focus and reads the age's
   * name in its own (docs/keyboard.md, "Facts shown on rest").
   * @param {Element} node
   * @param {number} at
   * @param {(at: number) => string} text
   * @param {Element} [holder]
   */
  function aged(node, at, text, holder) {
    const exact = new Date(at).toLocaleString(frameLocale);
    node.textContent = text(at);
    node.setAttribute("data-record-age", "");
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", `${node.textContent} · ${exact}`);
    if (!holder) node.setAttribute("tabindex", "0");
    restLabel.hold(node, holder ?? node, () => exact);
    ages.push({ node, at, text });
    return node;
  }

  /**
   * A repeated full-text tooltip: present only while the node's own text is
   * cut, hidden, or not yet measurable. A resize measures it again.
   * @param {Element} node
   * @param {string} text
   */
  function repeatTitle(node, text) {
    const hidden = () => {
      if (typeof getComputedStyle !== "function" || typeof node.scrollWidth !== "number")
        return true;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return true;
      return node.scrollWidth - node.clientWidth > 1 || node.scrollHeight - node.clientHeight > 1;
    };
    const apply = () => {
      if (hidden()) node.setAttribute("title", text);
      else node.removeAttribute("title");
    };
    apply();
    if (typeof ResizeObserver === "function") new ResizeObserver(apply).observe(node);
  }

  function paintAges() {
    if (!readable) return;
    for (const entry of ages) {
      entry.node.textContent = entry.text(entry.at);
      entry.node.setAttribute(
        "aria-label",
        `${entry.node.textContent} · ${new Date(entry.at).toLocaleString(frameLocale)}`,
      );
    }
  }

  /**
   * A line's words, the pull request they name linked to its page (the
   * design skill's TaskRecord, "Pull request links"): the host says which
   * words name it (`change`), so the frame reads nothing out of the text.
   * @param {string} text
   * @param {Row["change"]} [change]
   */
  function words(text, change) {
    const node = span("text", "");
    if (!change || change.from < 0 || change.to > text.length || change.from >= change.to) {
      node.textContent = text;
      return node;
    }
    const link = document.createElement("a");
    link.href = change.url;
    link.textContent = text.slice(change.from, change.to);
    link.setAttribute("data-record-change", "");
    node.append(text.slice(0, change.from), link, text.slice(change.to));
    return node;
  }

  /**
   * One activity line: its short age (absolute on hover), then the words.
   * @param {string} className
   * @param {number} at
   * @param {string} text
   * @param {Row["change"]} [change]
   */
  function line(className, at, text, change) {
    const node = document.createElement("div");
    node.className = className;
    node.append(aged(span("mono", ""), at, short), words(text, change));
    return node;
  }

  /**
   * The Cards row: every card the task showed, newest first (the host's
   * order), one line each. A closed card's link brings it forward as the read
   * only past card; an open one's focuses the live card. The frame only asks:
   * the host decides what opening means and the row writes nothing.
   * @param {Detail["cards"]} cards
   */
  function paintCards(cards) {
    cardsEl.replaceChildren(
      ...cards.map((card) => {
        const node = document.createElement("div");
        node.className = "card-line";
        node.setAttribute("data-record-card", card.id);
        node.setAttribute("data-record-card-state", card.state);
        const link = document.createElement("button");
        link.className = "card-link";
        link.setAttribute("type", "button");
        link.textContent = card.title;
        repeatTitle(link, card.title);
        link.addEventListener("click", () => {
          bridge.action("open-card", { id: card.id }).catch(() => {});
        });
        const how = span("how", "");
        if (card.state === "open")
          how.textContent = card.minimized ? word("recordCardPutAside") : word("recordCardOnStage");
        else {
          const text = card.ending ?? word("recordCardClosed");
          aged(how, card.at, (at) => `${text} · ${short(at)}`);
        }
        node.append(
          span("mono", card.kind === "note" ? word("recordCardNote") : word("recordCardDecision")),
          link,
          how,
        );
        return node;
      }),
    );
    section("cards", cards.length > 0);
  }

  /**
   * Knowledge used: each entry and revision the work declared it relied on,
   * newest first, as that revision said it, with the current revision
   * beside it. A row asks the host to open that exact revision in the
   * Knowledge browser's inspector; it writes nothing and records no use.
   * Hidden until a use is declared, and wherever the window has no knowledge.
   */
  function paintUses() {
    const ready = uses && uses.state === "ready" ? uses : null;
    const rows = ready ? ready.uses : [];
    usesCountEl.textContent = String(ready ? ready.total : 0);
    usesEl.replaceChildren(
      ...rows.map((use) => {
        const node = document.createElement("div");
        node.className = "use-line";
        node.setAttribute("data-record-use", `${use.id}@${use.revision}`);
        const link = document.createElement("button");
        link.className = "card-link";
        link.setAttribute("type", "button");
        link.textContent = use.title;
        repeatTitle(link, use.title);
        link.addEventListener("click", () => {
          bridge
            .action("open-knowledge", {
              id: use.id,
              scope: use.scope,
              ...(use.revision === use.current ? {} : { revision: use.revision }),
            })
            .catch(() => {});
        });
        const kind = use.kind === "finding" ? word("recordUseFinding") : word("recordUseConcept");
        const revisions =
          use.revision === use.current
            ? word("recordUseCurrentRevision", { revision: String(use.revision) })
            : word("recordUseEarlierRevision", {
                revision: String(use.revision),
                current: String(use.current),
              });
        const how = span(
          "how",
          [kind, revisions, ...(use.retired ? [word("recordUseRetired")] : [])].join(" · "),
        );
        how.setAttribute("data-record-use-revisions", "");
        node.append(link, how);
        if (use.purpose) node.append(span("why", use.purpose));
        return node;
      }),
    );
    const more = ready ? ready.total - rows.length : 0;
    usesMoreEl.textContent = more > 0 ? word("recordUsesMore", { count: more }) : "";
    usesMoreEl.hidden = more <= 0;
    section("knowledge", rows.length > 0);
  }

  /**
   * Activity's lines. A line opens beneath when it says less than there is:
   * to the events folded under it and what the crewmate did that led to it,
   * in time order with what came after it last (docs/task-record.md, "What
   * Activity holds" and "A crewmate's actions"), and to a whole text that
   * says more than the line, in the line's text column (FI3-901: there is no
   * Full report row).
   * @param {Row[]} rows
   * @param {Map<number, string>} wholeText
   * @param {Map<number, HTMLDetailsElement>} drawn the lines these replace
   */
  function activityRows(rows, wholeText, drawn) {
    return rows.map((row) => {
      const whole = wholeText.get(row.id) ?? "";
      const key = JSON.stringify([row, whole, sourceByEvent.get(row.id), actionsByRow.get(row.id)]);
      const summaryKey = JSON.stringify([
        row.at,
        row.kind,
        row.text,
        row.change,
        row.from,
        sourceByEvent.get(row.id)?.entry.summary,
      ]);
      const prior = activityViews.get(row.id);
      if (prior?.key === key) {
        ages.push(...prior.ages);
        if (prior.disclosure) lines.set(row.id, prior.disclosure);
        return prior.node;
      }
      const ageStart = ages.length;
      /** @type {HTMLElement} */
      let node = activityRow(row, whole, drawn);
      let disclosure = lines.get(row.id);
      let rowAges = ages.slice(ageStart);
      if (prior?.disclosure && disclosure && prior.summaryKey === summaryKey) {
        // Folded events/actions and whole text can grow while the summary is
        // pressed. Keep the summary and all its hit targets, count included;
        // update only the body and the count's words, never the pressed node.
        const summary = must(prior.disclosure.firstElementChild);
        const count = /** @type {HTMLElement} */ (
          must(summary.lastElementChild?.firstElementChild ?? null)
        );
        const nextCount = /** @type {HTMLElement} */ (
          must(disclosure.firstElementChild?.lastElementChild?.firstElementChild ?? null)
        );
        count.textContent = nextCount.textContent;
        count.hidden = nextCount.hidden;
        count.setAttribute("aria-label", nextCount.getAttribute("aria-label") ?? "");
        while (summary.nextSibling) prior.disclosure.removeChild(summary.nextSibling);
        prior.disclosure.append(...[...disclosure.childNodes].slice(1));
        node = prior.node;
        disclosure = prior.disclosure;
        lines.set(row.id, disclosure);
        // The retained summary's age owns its original label listeners.
        rowAges = [...prior.ages.slice(0, 1), ...rowAges.slice(1)];
        ages.splice(ageStart, ages.length - ageStart, ...rowAges);
      }
      activityViews.set(row.id, { node, key, summaryKey, ages: rowAges, disclosure });
      return node;
    });
  }

  /**
   * @param {HTMLElement} node
   * @param {NonNullable<Detail["timeline"]>[number] | undefined} reading
   * @param {string | undefined} override
   */
  function appendSourceText(node, reading, override = undefined) {
    const text = document.createElement("p");
    text.className = "whole";
    text.setAttribute("data-record-whole", "");
    text.textContent = override ?? reading?.text ?? word("recordSourceGone");
    node.append(text);
    if (reading?.details !== undefined) {
      const raw = document.createElement("details");
      raw.className = "row source-details";
      const id = reading.entry.id;
      raw.setAttribute("data-record-source-details", id);
      const prior = rawViews.get(id);
      raw.open = prior?.open ?? false;
      if (prior) leftOpen.set(prior, prior.open);
      rawViews.set(id, raw);
      raw.addEventListener("toggle", () => {
        const shown = rawViews.get(id);
        const left = leftOpen.get(raw);
        if (!shown || shown === raw || left === undefined || left === raw.open) return;
        leftOpen.set(raw, raw.open);
        shown.open = raw.open;
      });
      const summary = document.createElement("summary");
      summary.append(words(word("recordRecordedDetails")), caretEl.cloneNode(true));
      const content = document.createElement("pre");
      content.textContent = reading.details;
      raw.append(summary, content);
      node.append(raw);
    }
  }

  /** @param {Row} row @param {string} whole @param {Map<number, HTMLDetailsElement>} drawn */
  function activityRow(row, whole, drawn) {
    const source = sourceByEvent.get(row.id);
    if (row.from && !source) return linkedLine(row, row.from);
    /** @type {{ id?: number, at: number, text: string, kind: string, after: boolean, sourceId?: string, change?: Row["change"] }[]} */
    const folded = [
      ...(row.folded ?? []).map((event) => ({ ...event, after: event.id > row.id })),
      ...(actionsByRow.get(row.id) ?? []).map((reading) => ({
        at: reading.entry.at ?? 0,
        text: reading.entry.summary,
        kind: "action",
        sourceId: reading.entry.id,
        after: reading.entry.at !== null && reading.entry.at > row.at,
      })),
      ...(row.actions ?? []).map((action) => ({
        ...action,
        kind: "action",
        after: action.at > row.at,
      })),
    ].sort((a, b) => a.at - b.at);
    const says = Boolean(whole.trim()) && whole.trim() !== row.text.trim();
    if (!source && !says && folded.length === 0) {
      const node = line("event", row.at, row.text, row.change);
      node.setAttribute("data-record-event", row.kind);
      return node;
    }
    const node = /** @type {HTMLDetailsElement} */ (document.createElement("details"));
    node.className = "event";
    node.setAttribute("data-record-event", row.kind);
    if (source) {
      node.setAttribute("data-timeline-entry", source.entry.id);
      node.setAttribute("data-timeline-kind", source.entry.content.kind);
    }
    const summary = document.createElement("summary");
    const end = span("end", "");
    const count = span("count", `+${folded.length}`);
    count.setAttribute("data-record-folded-count", "");
    count.setAttribute("aria-label", word("recordFoldedMore", { count: folded.length }));
    count.hidden = folded.length === 0;
    end.append(count);
    end.append(caretEl.cloneNode(true));
    summary.append(
      aged(span("mono", ""), row.at, short, summary),
      words(
        source?.entry.summary ?? row.text,
        !source || source.entry.summary === row.text ? row.change : undefined,
      ),
      end,
    );
    /** @param {typeof folded} lines */
    const foldedLines = (lines) =>
      lines.map((event) => {
        const source = event.sourceId
          ? sourceById.get(event.sourceId)
          : event.id === undefined
            ? undefined
            : sourceByEvent.get(event.id);
        // i18n-exempt: class names, not shown
        const node = source
          ? sourceDisclosure(source)
          : line("event folded", event.at, event.text, event.change);
        // i18n-exempt: class names, not shown
        node.className = "event folded";
        node.setAttribute("data-record-folded", event.kind);
        return node;
      });
    node.append(summary, ...foldedLines(folded.filter((event) => !event.after)));
    if (source) node.append(span("whole", source.actorLabel));
    if (says || source) appendSourceText(node, source, says ? whole : undefined);
    node.append(...foldedLines(folded.filter((event) => event.after)));
    node.open = drawn.get(row.id)?.open ?? false;
    lines.set(row.id, node);
    node.addEventListener("toggle", () => {
      const shown = lines.get(row.id);
      const left = leftOpen.get(node);
      if (!shown || shown === node || left === undefined || left === node.open) return;
      leftOpen.set(node, node.open);
      shown.open = node.open;
    });
    if (row.from) {
      // Keys remain outside the interactive summary, where the shared
      // bridge can link them without nesting one control inside another.
      const wrapper = document.createElement("div");
      wrapper.className = "event linked-source";
      wrapper.setAttribute("data-record-event", row.kind);
      wrapper.setAttribute("data-record-from", row.from.key);
      node.removeAttribute("data-record-event");
      const from = span("from", word("recordFromTask", { key: row.from.key }));
      from.setAttribute("data-record-from-key", "");
      wrapper.append(node, from);
      return wrapper;
    }
    return node;
  }

  /** One cached, inert disclosure for an exact retained source.
   * @param {NonNullable<Detail["timeline"]>[number]} reading
   * @param {string} [summaryText]
   */
  function sourceDisclosure(reading, summaryText = reading.entry.summary) {
    const { entry } = reading;
    const key = JSON.stringify([reading, summaryText]);
    const prior = sourceViews.get(entry.id);
    if (prior?.key === key) {
      ages.push(...prior.ages);
      return prior.node;
    }
    const ageStart = ages.length;
    const node = document.createElement("details");
    node.className = "event";
    node.setAttribute("data-timeline-entry", entry.id);
    node.setAttribute("data-timeline-kind", entry.content.kind);
    const summary = document.createElement("summary");
    summary.append(
      entry.at === null ? span("mono", "") : aged(span("mono", ""), entry.at, short, summary),
      words(entry.at === null ? word("recordUndated", { summary: summaryText }) : summaryText),
      caretEl.cloneNode(true),
    );
    node.append(summary, span("whole", reading.actorLabel));
    appendSourceText(node, reading);
    node.open = prior?.node.open ?? false;
    sourceViews.set(entry.id, { node, key, ages: ages.slice(ageStart) });
    return node;
  }

  /**
   * Interleave retained evidence with the existing condensed event rows.
   * Aliases name the same occurrence; folded events remain under their existing row.
   * @param {Row[]} rows
   * @param {HTMLElement[]} nodes
   * @param {NonNullable<Detail["timeline"]>} history
   */
  function sourceRows(rows, nodes, history) {
    const represented = new Set(
      rows.flatMap((row) => [row.id, ...(row.folded ?? []).map((e) => e.id)]),
    );
    const positions = new Map(
      history.flatMap(({ entry }, i) =>
        [
          entry.id,
          ...entry.aliases,
          ...(entry.content.ref.source === "task-event"
            ? [`task-event:${entry.content.ref.eventId}`]
            : []),
        ].map((id) => [id, i]),
      ),
    );
    const placed = nodes.map((node, i) => ({
      node,
      order: positions.get(`task-event:${rows[i]?.id}`) ?? -1,
    }));
    const kept = new Set(history.map(({ entry }) => entry.id));
    for (const [order, reading] of history.entries()) {
      const { entry } = reading;
      if (
        entry.content.ref.source === "session-action" &&
        reading.activityRowId !== undefined &&
        represented.has(reading.activityRowId)
      )
        continue;
      const eventIds = [
        ...(entry.content.ref.source === "task-event" ? [entry.content.ref.eventId] : []),
        ...entry.aliases.flatMap((id) =>
          /^task-event:\d+$/.test(id) ? [Number(id.slice("task-event:".length))] : [],
        ),
      ];
      if (eventIds.some((id) => represented.has(id))) continue;
      kept.add(entry.id);
      placed.push({ node: sourceDisclosure(reading), order });
    }
    for (const id of sourceViews.keys()) if (!kept.has(id)) sourceViews.delete(id);
    for (const id of rawViews.keys()) if (!kept.has(id)) rawViews.delete(id);
    return placed.sort((a, b) => a.order - b.order).map(({ node }) => node);
  }

  /**
   * Reconcile in order without detaching rows already in the right place.
   * @param {Element} host
   * @param {HTMLElement[]} rows
   */
  function placeActivity(host, rows) {
    // Remove obsolete siblings first: replacing an earlier row must not
    // move (and briefly detach) the unchanged row pressed after it.
    const keep = new Set(rows);
    for (const child of [...host.children]) {
      if (!keep.has(/** @type {HTMLElement} */ (child))) host.removeChild(child);
    }
    let cursor = host.firstChild;
    for (const node of rows) {
      if (node !== cursor) host.insertBefore(node, cursor);
      cursor = node.nextSibling;
    }
    while (cursor) {
      const next = cursor.nextSibling;
      host.removeChild(cursor);
      cursor = next;
    }
  }

  /**
   * A line another task wrote that concerns this one: its words, then that
   * task's key, which the bridge links to that task like every key here.
   * @param {Row} row
   * @param {{ id: string, key: string }} from
   */
  function linkedLine(row, from) {
    // i18n-exempt: class names, not shown
    const node = line("event linked", row.at, row.text, row.change);
    node.setAttribute("data-record-event", row.kind);
    node.setAttribute("data-record-from", from.key);
    const source = span("from", word("recordFromTask", { key: from.key }));
    source.setAttribute("data-record-from-key", "");
    node.append(source);
    return node;
  }

  /**
   * @param {import("@shared/recordFacts").RecordFact} id
   * @param {string} term
   * @param {string} value
   * @param {boolean} [code]
   */
  function fact(id, term, value, code = false) {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.setAttribute("data-record-fact", id);
    if (code) dd.className = "code";
    dd.textContent = value;
    return [dt, dd];
  }

  /** @param {Detail} current */
  function paintFacts(current) {
    /** @type {Node[]} */
    const facts = [];
    if (current.deliverable === "operation")
      facts.push(...fact("deliverable", word("recordFactResult"), word("recordFactOperation")));
    if (current.assignee) {
      const crewmate = current.modelLabel
        ? word("recordCrewmateOnModel", { crewmate: current.assignee, model: current.modelLabel })
        : current.assignee;
      facts.push(...fact("crewmate", word("recordFactCrewmate"), crewmate));
    }
    // The project is the Info tab's own row, above.
    if (current.repo?.branch)
      facts.push(...fact("branch", word("recordFactBranch"), current.repo.branch, true));
    if (current.repo?.into)
      facts.push(...fact("into", word("recordFactGoesInto"), current.repo.into, true));
    const delivery = current.delivery;
    const modeWords = {
      "direct-pr": word("recordModeDirectPr"),
      "queue-pr": word("recordModeQueuePr"),
      "local-only": word("recordModeLocalOnly"),
      "in-place": word("recordModeInPlace"),
    };
    const careWords = {
      quick: word("recordCareQuick"),
      standard: word("recordCareDefault"),
      reviewed: word("recordCareCareful"),
    };
    const lands = [
      ...(delivery ? [modeWords[delivery.mode] ?? delivery.mode] : []),
      ...(delivery?.landedMode ? [word("recordLandsMerged")] : []),
      ...(current.rigor
        ? [word("recordLandsCare", { care: careWords[current.rigor] ?? current.rigor })]
        : []),
    ];
    const policies = current.policies;
    const sourceWords = {
      task: word("recordPolicyThisTask"),
      parent: word("recordPolicyParentTask"),
      project: word("recordPolicyProject"),
    };
    /** @param {"delivery" | "merging" | "care" | "runs-on" | "decision-cards"} id
     * @param {string} label
     * @param {string} value
     * @param {"task" | "parent" | "project"} source */
    const policy = (id, label, value, source) => {
      const nodes = fact(id, label, value);
      const origin = document.createElement("span");
      origin.className = "policy-source";
      origin.textContent = sourceWords[source];
      nodes[1]?.appendChild(origin);
      facts.push(...nodes);
    };
    if (policies) {
      policy(
        "delivery",
        word("recordFactDelivery"),
        policies.delivery.value === "direct-pr"
          ? word("recordDeliveryPullRequest")
          : policies.delivery.value === "queue-pr"
            ? word("recordDeliveryBatched")
            : word("recordDeliveryLocalMerge"),
        policies.delivery.source,
      );
      policy(
        "merging",
        word("recordFactMerging"),
        policies.autonomy.value ? word("recordMergingOnItsOwn") : word("recordMergingAsksFirst"),
        policies.autonomy.source,
      );
      policy(
        "care",
        word("recordFactCare"),
        careWords[policies.rigor.value],
        policies.rigor.source,
      );
    } else if (lands.length > 0)
      facts.push(...fact("delivery", word("recordFactDelivery"), lands.join(" · ")));
    // Who answers its decision cards when it is not Ask me (docs/fleet.md, "Decision cards").
    if (current.decisionCards)
      policy(
        "decision-cards",
        word("recordFactDecisionCards"),
        current.decisionCards.value === "recommend"
          ? word("recordDecisionCardsRecommend")
          : word("recordDecisionCardsChoose"),
        current.decisionCards.source,
      );
    // Where it runs (docs/helper.md, "A task's own Runs on"), once another Mac runs work.
    if (current.runsOn) {
      policy("runs-on", word("recordFactRunsOn"), current.runsOn.label, current.runsOn.source);
      if (current.runsOn.reason) {
        const nodes = fact(
          "computer-choice",
          word("recordFactComputerChoice"),
          current.runsOn.reason,
        );
        if (current.runsOn.candidates?.length) {
          const comparison = document.createElement("details");
          comparison.className = "row";
          comparison.dataset.placementComparison = "";
          const summary = document.createElement("summary");
          summary.append(word("recordComparedComputers"), caretEl.cloneNode(true));
          const body = document.createElement("div");
          body.className = "row-body";
          for (const text of current.runsOn.candidates) {
            const line = document.createElement("p");
            line.className = "policy-source";
            line.textContent = text;
            body.appendChild(line);
          }
          comparison.open = comparisonOpen;
          comparison.addEventListener("toggle", () => {
            comparisonOpen = comparison.open;
          });
          comparison.append(summary, body);
          nodes[1]?.appendChild(comparison);
        }
        facts.push(...nodes);
      }
    }
    // The version of the home's personal instructions and skills it read,
    // and where (docs/personal-resources.md, "One set, kept on each computer").
    if (current.personal) {
      const read = current.personal;
      const computer = "home" in read ? word("recordPersonalHome") : read.computer;
      const when = new Date(read.since).toLocaleString(frameLocale, {
        dateStyle: "medium",
        timeStyle: "short",
      });
      facts.push(
        ...fact(
          "personal",
          word("recordFactPersonal"),
          read.files === 0
            ? word("recordPersonalNone", { computer })
            : word("recordPersonalVersion", {
                version: read.version.slice(0, 12),
                when,
                computer,
              }),
        ),
      );
    }
    const closed = current.status === "done" || current.status === "dropped";
    const helper = must(document.querySelector("[data-policy-helper]"));
    helper.textContent = [
      ...(policies && policies.rigor.requested !== policies.rigor.value
        ? [word("recordHelperLocalCare")]
        : []),
      ...(closed && policies ? [word("recordHelperClosed")] : []),
      ...(!closed && (policies || current.runsOn) ? [word("recordHelperAskFirstMate")] : []),
    ].join(" ");
    // Part of, Waits on, Holds up and Parts are the Info tab's rows of keys, above the goal.
    factsEl.replaceChildren(...facts);
    const validation = Boolean(current.liveValidation);
    const used = uses?.state === "ready" ? uses.total : 0;
    morePreviewEl.textContent = [
      ...(used > 0 ? [word("recordMoreKnowledge", { count: used })] : []),
      ...(validation ? [word("recordMoreValidation")] : []),
      ...(current.repo?.branch ? [word("recordMoreBranch")] : []),
      ...(current.repo?.into ? [word("recordMoreGoesInto")] : []),
      ...(current.runsOn?.reason ? [word("recordMoreComputerChoice")] : []),
      ...(policies || lands.length > 0 ? [word("recordMoreDelivery")] : []),
    ].join(" · ");
    section("details", facts.length > 0 || used > 0 || validation);
  }

  /**
   * Where the keyboard is in the record (FI3-1279). A push draws Activity's
   * lines, the Cards and Knowledge used rows, the Details and every key the
   * bridge linked in them anew, so the control that held focus leaves the
   * page with the line it was in. Its place is the part of the record it
   * sits in and its turn among that part's controls that read the same,
   * which holds while the record only grows.
   */
  function keyboardPlace() {
    const focused = document.activeElement;
    if (!focused || focused === document.body || !document.hasFocus()) return null;
    const tag = focused.tagName;
    const key = focused.getAttribute("data-inf-task");
    const text = focused.textContent;
    const scenario = focused
      .closest("[data-validation-scenario]")
      ?.getAttribute("data-validation-scenario");
    const source = focused
      .closest("[data-record-source-details]")
      ?.getAttribute("data-record-source-details");
    const part = focused.closest("[data-record-section]") ?? root;
    const controls = () =>
      [...part.querySelectorAll(tag)].filter((node) =>
        scenario
          ? node.closest("[data-validation-scenario]")?.getAttribute("data-validation-scenario") ===
            scenario
          : source
            ? node
                .closest("[data-record-source-details]")
                ?.getAttribute("data-record-source-details") === source
            : node.getAttribute("data-inf-task") === key && node.textContent === text,
      );
    return { controls, turn: controls().indexOf(focused) };
  }

  /**
   * Gives the control at `place` focus again when drawing the record anew
   * took it, once the bridge has linked the keys the drawing wrote: it links
   * them as the page changes, before this runs. Only while the frame holds
   * the window's focus: for a few seconds after the captain's last key here
   * the frame may still take focus, and it never takes it from the message
   * box (docs/ui-plugins.md, "Focus and the frames").
   * @param {ReturnType<typeof keyboardPlace>} place
   */
  function keepKeyboard(place) {
    if (!place) return;
    queueMicrotask(() => {
      if (document.activeElement !== document.body || !document.hasFocus()) return;
      const control = /** @type {HTMLElement | undefined} */ (place.controls()[place.turn]);
      control?.focus({ preventScroll: true });
    });
  }

  /** @type {Set<string>} */
  const openProof = new Set();
  let proofTask = "";
  let paintedProof = "";
  /** @param {Detail} current */
  function paintValidation(current) {
    if (proofTask !== current.id) {
      openProof.clear();
      proofTask = current.id;
      paintedProof = "";
    }
    const validation = current.liveValidation;
    section("validation", Boolean(validation));
    if (!validation) return;
    const serialized = JSON.stringify(validation);
    if (serialized === paintedProof) return;
    paintedProof = serialized;
    must(document.querySelector("[data-validation-label]")).textContent =
      validation.line ?? validation.label;
    const verdictReason = must(document.querySelector("[data-validation-reason]"));
    verdictReason.textContent = validation.reason;
    verdictReason.toggleAttribute(
      "hidden",
      Boolean(validation.line && (!validation.verdict || validation.verdict === "no-surface")),
    );
    const rows = must(document.querySelector("[data-validation-rows]"));
    const table = document.createElement("table");
    const header = document.createElement("thead");
    const heading = document.createElement("tr");
    for (const term of [
      word("recordValidationScenario"),
      word("recordValidationResult"),
      word("recordValidationEvidence"),
    ]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = term;
      heading.append(cell);
    }
    header.append(heading);
    const tbody = document.createElement("tbody");
    table.append(header, tbody);
    rows.replaceChildren(...(validation.rows.length ? [table] : []));
    tbody.replaceChildren(
      ...validation.rows.map((row) => {
        const detail = document.createElement("details");
        detail.className = "row";
        detail.setAttribute("data-validation-scenario", row.id);
        detail.open = openProof.has(row.id);
        detail.addEventListener("toggle", () => {
          if (detail.open) openProof.add(row.id);
          else openProof.delete(row.id);
        });
        const summary = document.createElement("summary");
        summary.textContent = word("recordOpenKeptEvidence");
        const tr = document.createElement("tr");
        const action = document.createElement("td");
        action.textContent = row.supplementary
          ? word("recordValidationSupplementary", { action: row.action })
          : row.action;
        const result = document.createElement("td");
        result.className = "count";
        result.textContent = row.result;
        const evidence = document.createElement("td");
        const account = document.createElement("p");
        account.className = "words";
        account.textContent = row.reason;
        evidence.append(account);
        tr.append(action, result, evidence);
        const body = document.createElement("div");
        body.className = "row-body";
        body.setAttribute("data-validation-observation", row.id);
        const reason = document.createElement("p");
        reason.className = "words";
        reason.textContent = row.reason;
        body.append(reason);
        for (const proof of row.evidence) {
          const figure = document.createElement("figure");
          const caption = document.createElement("figcaption");
          caption.textContent = proof.description;
          figure.append(caption);
          if (proof.text !== undefined) {
            const text = document.createElement("pre");
            text.textContent = proof.text;
            figure.append(text);
          } else if (proof.media && proof.picture) {
            // The shared bridge opens recordings in the host's viewer, never
            // the opaque frame, where Chromium refuses their served URL.
            figure.setAttribute("data-inf-demo", proof.media);
            if (proof.durationMs)
              figure.setAttribute("data-inf-demo-duration", String(proof.durationMs));
            const image = document.createElement("img");
            image.src = proof.picture;
            image.alt = proof.description;
            figure.append(image);
          } else if (proof.picture) {
            const image = document.createElement("img");
            image.src = proof.picture;
            image.alt = proof.description;
            figure.append(image);
          }
          body.append(figure);
        }
        detail.append(summary, body);
        if (row.evidence.length) evidence.append(detail);
        return tr;
      }),
    );
  }

  function paint() {
    if (!detail || !readable) return;
    const current = detail;
    const place = keyboardPlace();
    ages = [];
    noteEl.hidden = true;
    contentEl.hidden = false;

    // The filing, the attention sentence, the goal and the captain's words
    // are the window's, above this body (INF-2261).
    paintValidation(current);
    paintCards(current.cards);
    paintUses();

    // Session actions come from the common reader when available, not a second transcript join.
    const rows = current.timeline
      ? current.activityLog.map(({ actions: _actions, ...row }) => row)
      : current.activityLog;
    // Each whole text opens from the Activity line it came with: a report
    // from its own line, and an answer or an operation's result that no
    // report carries from the line that closed the task.
    /** @type {Map<number, string>} */
    const wholeText = new Map();
    for (const event of current.events) {
      if (event.kind === "report") wholeText.set(event.id, event.text);
    }
    sourceByEvent = new Map();
    sourceById = new Map();
    actionsByRow = new Map();
    for (const reading of current.timeline ?? []) {
      sourceById.set(reading.entry.id, reading);
      if (
        reading.entry.content.ref.source === "session-action" &&
        reading.activityRowId !== undefined
      ) {
        const under = actionsByRow.get(reading.activityRowId) ?? [];
        under.push(reading);
        actionsByRow.set(reading.activityRowId, under);
      }
      if (reading.entry.content.ref.source === "task-event") {
        const eventId = reading.entry.content.ref.eventId;
        sourceByEvent.set(eventId, reading);
        if (reading.text !== null) wholeText.set(eventId, reading.text);
      }
      for (const id of [reading.entry.id, ...reading.entry.aliases]) {
        if (/^task-event:\d+$/.test(id)) {
          const eventId = Number(id.slice("task-event:".length));
          sourceByEvent.set(eventId, reading);
          if (reading.text !== null) wholeText.set(eventId, reading.text);
        }
      }
    }
    const outcome = current.outcome ?? "";
    if (outcome && ![...wholeText.values()].includes(outcome)) {
      const closing = [...rows].reverse().find((row) => row.kind === "status" && !row.from);
      if (closing) wholeText.set(closing.id, outcome);
    }
    const drawn = lines;
    lines = new Map();
    for (const node of drawn.values()) leftOpen.set(node, node.open);
    const allNodes = activityRows(rows, wholeText, drawn);
    const shown = current.timeline ? sourceRows(rows, allNodes, current.timeline) : allNodes;
    const tail = shown.slice(-TIMELINE_TAIL);
    const earlier = shown.length - tail.length;
    earlierEl.hidden = earlier === 0;
    earlierLabelEl.textContent = word("recordShowEarlier", { count: earlier });
    placeActivity(historyEl, shown.slice(0, earlier));
    placeActivity(timelineEl, tail);
    const ids = new Set(rows.map((row) => row.id));
    for (const id of activityViews.keys()) if (!ids.has(id)) activityViews.delete(id);
    paintAges();
    section("timeline", shown.length > 0);

    paintFacts(current);
    restLabel.drop();
    keepKeyboard(place);
  }

  /** @param {string} text */
  function note(text) {
    readable = false;
    contentEl.hidden = true;
    noteEl.textContent = text;
    noteEl.hidden = false;
  }

  // Refresh only the age text, not disclosures or timeline DOM.
  window.setInterval(paintAges, 60_000);

  bridge.subscribe(
    "tasks.detail",
    { id: taskId },
    (/** @type {Detail} */ next) => {
      detail = next;
      readable = true;
      paint();
    },
    () => note(word("recordUnreadable")),
  );
  if (knowledge) {
    bridge.subscribe(
      "knowledge.uses",
      { task: taskId },
      (/** @type {Uses} */ next) => {
        uses = next;
        paint();
      },
      () => {
        uses = null;
        paint();
      },
    );
  }
  // The sections the captain opened outlive this document: the host keeps
  // them per task and hands them back at birth, so a record paged away from
  // and back to reads as it was left.
  const sections = /** @type {HTMLDetailsElement[]} */ ([
    ...document.querySelectorAll("details.row[data-record-section]"),
  ]);
  let restoredSections = false;
  /** @param {unknown} state */
  const restoreSections = (state) => {
    const open = /** @type {{ openSections?: unknown } | null} */ (state)?.openSections;
    if (restoredSections || !Array.isArray(open)) return;
    restoredSections = true;
    for (const node of sections) {
      if (open.includes(node.getAttribute("data-record-section"))) node.open = true;
    }
  };
  /**
   * The shown tab, as the host's state names it (INF-2261). Timeline and
   * Files are the window's own (docs/task-card-tabs.md, "The Timeline tab"
   * and "The Files tab"): this body then shows none of its parts.
   * @param {unknown} state
   */
  const showView = (state) => {
    const view = /** @type {{ view?: unknown } | null} */ (state)?.view;
    root.dataset.view =
      view === "cards" || view === "files" || view === "activity" || view === "timeline"
        ? view
        : "info";
  };
  showView(bridge.state);
  restoreSections(bridge.state);
  bridge.onState((state) => {
    showView(state);
    restoreSections(state);
  });
  for (const node of sections) {
    node.addEventListener("toggle", () => {
      restoredSections = true;
      const open = sections
        .filter((one) => one.open)
        .map((one) => one.getAttribute("data-record-section"));
      bridge.action("record-sections", { open }).catch(() => {});
    });
  }
})(/** @type {any} */ (window).inf);
