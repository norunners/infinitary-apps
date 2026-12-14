/**
 * Draws the before-and-after pictures evaluation's view pictures (docs/account-evaluation.md,
 * "Before-and-after pictures"): one PNG of each fixture view at each size, named by `pictureFile`
 * from the view's words, and one MP4 recording of each at the poster's size, named by
 * `recordingFile`, into tests/fixtures/before-after-pictures. Each is drawn as the screen its
 * words describe, never as the words on a card: a builder judges a capture by looking at it, and a
 * picture of a caption reads as a placeholder. Run after changing a view's words:
 *
 *   node scripts/evals/render-before-after-pictures.ts
 *
 * The recordings are encoded with the pinned demo encoder (`tests/e2e/demoEncoder.ts`), fetched
 * on first use, and checked as a card checks a demo.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openModuleRunner } from "../moduleRunner.ts";

type Layout = "wide" | "narrow";
/** A moment of a view that changes while it is recorded; a still view has one, its words' own. */
type Phase = "empty" | "loading" | "facts" | "filled";

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The one of `choices` whose phrase `words` holds; a view's words that match none need a new drawing. */
function stateOf<T extends string>(view: string, words: string, choices: Record<T, string>): T {
  const found = (Object.keys(choices) as T[]).filter((state) => words.includes(choices[state]));
  if (found.length !== 1) throw new Error(`The ${view} drawing does not know these words: ${words}`);
  return found[0]!;
}

const CSS = `
*{box-sizing:border-box}
html,body{margin:0;height:100%;font-family:-apple-system,"Helvetica Neue",Helvetica,Arial,sans-serif;color:#1d2127}
body{overflow:hidden}
a{color:inherit;text-decoration:none}
.site{background:#fbfaf7;height:100%}
.nav{display:flex;align-items:center;gap:28px;padding:20px 48px;border-bottom:1px solid #ebe7df;font-size:15px;color:#4a4f57}
.narrow .nav{padding:14px 18px}
.logo{display:flex;align-items:center;gap:9px;font-weight:700;font-size:19px;color:#1d2127;margin-right:auto}
.mark{width:22px;height:22px;border-radius:6px;background:#2f6f5e}
.burger{width:22px;height:14px;border-top:2px solid #4a4f57;border-bottom:2px solid #4a4f57;position:relative}
.burger:after{content:"";position:absolute;left:0;right:0;top:4px;border-top:2px solid #4a4f57}
.button{display:inline-block;background:#1d2127;color:#fff;border-radius:10px;padding:13px 22px;font-weight:600;font-size:16px}
.button.light{background:#fff;color:#1d2127;border:1px solid #cfd4db}
.muted{color:#6b717b}
.hero{display:flex;gap:48px;align-items:center;padding:64px 48px}
.narrow .hero{flex-direction:column;align-items:flex-start;padding:32px 18px;gap:28px}
.hero h1{font-size:56px;line-height:1.05;margin:0 0 18px;letter-spacing:-1px}
.narrow .hero h1{font-size:38px}
.hero p{font-size:19px;line-height:1.5;margin:0 0 28px;max-width:440px}
.shot{flex:1;min-width:0;width:100%;height:380px;border-radius:14px;background:#fff;border:1px solid #e1ddd4;box-shadow:0 18px 40px rgba(0,0,0,.08);display:flex;overflow:hidden}
.narrow .shot{height:260px}
.shot .side{width:32%;background:#f3f1ec;border-right:1px solid #e6e2d9;padding:16px}
.shot .main{flex:1;padding:18px}
.side-item{padding:8px 10px;border-radius:7px;font-size:14px;color:#4a4f57}
.side-item.on{background:#e4e0d7;color:#1d2127;font-weight:600}
.shot .main{display:flex;flex-direction:column;gap:10px;background:#f6f7f9}
.closing{text-align:center;padding:120px 48px}
.narrow .closing{padding:90px 18px}
.closing h2{font-size:40px;margin:0 0 14px}
.narrow .closing h2{font-size:30px}
.closing p{font-size:18px;margin:0 0 30px}
.small-link{margin-top:18px;font-size:14px;color:#2f6f5e;text-decoration:underline}
.page-title{font-size:40px;margin:0;padding:44px 48px 8px}
.narrow .page-title{font-size:30px;padding:26px 18px 6px}
.cards{display:flex;align-items:flex-start;gap:24px;padding:24px 48px}
.narrow .cards{flex-direction:column;align-items:stretch;padding:16px 18px;gap:16px}
.card{flex:1;background:#fff;border:1px solid #e1ddd4;border-radius:14px;padding:28px}
.narrow .card{padding:20px}
.card h3{font-size:22px;margin:14px 0 6px}
.card .sub{font-size:15px;margin:0 0 22px}
.icon{width:46px;height:46px;border-radius:12px;background:#2f6f5e}
.icon.handset{width:30px;height:50px;border-radius:7px;background:#1d2127}
.email{margin-top:16px;font-size:14px}
.filler{padding:40px 48px;max-width:760px}
.narrow .filler{padding:30px 18px}
.filler h3{font-size:24px;margin:0 0 10px}
.filler p{font-size:17px;line-height:1.5;margin:0}
.footer{position:absolute;left:0;right:0;bottom:0;border-top:1px solid #ebe7df;background:#f3f1ec;padding:34px 48px;display:flex;align-items:center;gap:30px;font-size:15px;color:#4a4f57}
.narrow .footer{flex-direction:column;align-items:flex-start;gap:14px;padding:26px 18px}
.footer .links{display:flex;gap:24px;flex-wrap:wrap}
.narrow .footer .links{gap:16px}
.footer .mail{margin-left:auto}
.narrow .footer .mail{margin-left:0}
.desk{background:#d9dde3;height:100%;padding:28px}
.narrow .desk{padding:0}
.window{background:#fff;border-radius:10px;height:100%;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 10px 30px rgba(0,0,0,.15)}
.narrow .window{border-radius:0}
.titlebar{height:38px;background:#eceef1;border-bottom:1px solid #d6dae0;display:flex;align-items:center;padding:0 14px;gap:8px;font-size:13px;color:#4a4f57;flex:none}
.dot{width:12px;height:12px;border-radius:50%;background:#f25f58}.dot.y{background:#fbbe2e}.dot.g{background:#39c84a}
.titlebar .name{margin-left:12px;font-weight:600}
.app{flex:1;display:flex;min-height:0}
.narrow .app{flex-direction:column}
.stack{flex:1;padding:22px;display:flex;flex-direction:column;gap:14px;background:#f6f7f9;min-height:0;overflow:hidden}
.note{background:#fff;border:1px solid #dfe3e8;border-radius:10px;padding:14px 16px}
.note b{display:block;font-size:15px;margin-bottom:6px}
.note span{font-size:13px;color:#6b717b}
.rail{width:340px;border-left:1px solid #dfe3e8;display:flex;flex-direction:column;min-height:0;background:#fff}
.narrow .rail{width:auto;border-left:0;border-top:1px solid #dfe3e8;flex:none;height:46%}
.panel-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#4a4f57;border-bottom:1px solid #eceef1;flex:none}
.tasks{flex:1;min-height:0;overflow:hidden;position:relative}
.task{display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid #f0f2f4;font-size:14px}
.box{width:15px;height:15px;border:1.5px solid #9aa1ab;border-radius:4px;flex:none}
.scroll{position:absolute;right:3px;top:6px;width:6px;height:38%;border-radius:3px;background:#b9bfc7}
.schedules{flex:none;border-top:2px solid #dfe3e8;background:#fff}
.schedules.cut{height:64px;overflow:hidden}
.sched{display:flex;justify-content:space-between;padding:11px 16px;font-size:14px;border-bottom:1px solid #f0f2f4}
.phoneshell{background:#d9dde3;height:100%;display:flex;justify-content:center;align-items:center}
.phone{width:390px;height:100%;background:#f6f7f9;position:relative;overflow:hidden}
.wide .phone{height:760px;border-radius:44px;border:10px solid #1d2127;width:370px}
.status{display:flex;justify-content:space-between;padding:14px 26px 6px;font-size:15px;font-weight:600}
.phead{display:flex;align-items:center;justify-content:space-between;padding:10px 20px 14px}
.phead h1{font-size:30px;margin:0}
.pager{width:34px;height:34px;border-radius:50%;background:#e4e7eb;display:flex;align-items:center;justify-content:center;gap:3px}
.pager i{width:4px;height:4px;border-radius:50%;background:#4a4f57}
.pstack{padding:0 16px;display:flex;flex-direction:column;gap:12px}
.menu{position:absolute;right:16px;top:100px;width:230px;background:#fff;border-radius:14px;box-shadow:0 12px 34px rgba(0,0,0,.22);padding:6px 0;font-size:16px}
.menu .item{display:flex;justify-content:space-between;padding:13px 18px}
.menu .item+.item{border-top:1px solid #eceef1}
.stage{background:#2a2e35;height:100%;display:flex;align-items:center;justify-content:center;padding:24px}
.record{width:620px;max-width:100%;background:#fff;border-radius:14px;padding:26px 28px;box-shadow:0 18px 50px rgba(0,0,0,.35)}
.record h2{font-size:24px;margin:0 0 10px}
.chip{display:inline-block;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:#e3f1ec;color:#2f6f5e}
.facts{display:grid;grid-template-columns:110px 1fr;gap:9px 14px;font-size:14px;margin:20px 0;padding:16px 0;border-top:1px solid #eceef1;border-bottom:1px solid #eceef1}
.facts dt{color:#6b717b}.facts dd{margin:0}
.record p{font-size:15px;line-height:1.55;margin:0 0 10px;color:#353a42}
.loading{width:620px;max-width:100%;background:#fff;border-radius:14px;padding:22px 28px;display:flex;align-items:center;gap:14px;font-size:16px;color:#6b717b}
.spinner{width:20px;height:20px;border-radius:50%;border:3px solid #dfe3e8;border-top-color:#6b717b}
.settings{display:flex;flex:1;min-height:0}
.narrow .settings{flex-direction:column}
.tabs{width:210px;background:#f3f4f6;border-right:1px solid #dfe3e8;padding:14px 10px;font-size:14px}
.narrow .tabs{width:auto;display:flex;gap:4px;border-right:0;border-bottom:1px solid #dfe3e8;padding:8px;overflow:hidden}
.tab{padding:9px 12px;border-radius:7px;color:#4a4f57;white-space:nowrap}
.tab.on{background:#dfe6f0;color:#1d2127;font-weight:600}
.pane{flex:1;padding:26px 30px}
.narrow .pane{padding:18px}
.pane h2{font-size:22px;margin:0 0 18px}
.row{display:flex;align-items:center;justify-content:space-between;padding:15px 0;border-bottom:1px solid #eceef1;font-size:15px;gap:12px}
.toggle{width:42px;height:24px;border-radius:12px;background:#c8cdd4;position:relative;flex:none}
.toggle:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff}
.toggle.on{background:#2f6f5e}.toggle.on:after{left:21px}
.select{border:1px solid #cfd4db;border-radius:7px;padding:6px 12px;font-size:14px;background:#fff}
`;

const nav = (layout: Layout) =>
  `<div class="nav"><div class="logo"><span class="mark"></span>Tally</div>${
    layout === "wide" ? "<a>Home</a><a>Downloads</a><a>Docs</a><a>Discord</a>" : '<span class="burger"></span>'
  }</div>`;

const NOTES = [
  ["Groceries for Saturday", "Oats, lemons, coffee beans, dish soap"],
  ["Call the dentist", "Ask about moving Thursday's cleaning"],
  ["Q3 planning draft", "Three goals, one page, due Friday"],
  ["Bike service", "Brakes squeak on the back wheel"],
  ["Book club", "Finish chapters 9 to 12 before the 14th"],
  ["Gift ideas", "Mum: the blue scarf from the market"],
];
const notes = (count: number) =>
  NOTES.slice(0, count)
    .map(([title, line]) => `<div class="note"><b>${title}</b><span>${line}</span></div>`)
    .join("");

const TASKS = [
  "Renew the domain",
  "Send the invoice to Arden",
  "Back up the photo library",
  "Reply to the landlord",
  "Order printer ink",
  "Update the budget sheet",
  "Return the library books",
  "Fix the gate latch",
  "Plan the team lunch",
  "Water the balcony plants",
  "Cancel the old phone plan",
  "Sort the tax receipts",
  "Book the car's MOT",
  "Clean the inbox",
  "Pick up the dry cleaning",
  "Call the bank about the card",
  "Write the newsletter",
  "Check the smoke alarms",
];
const tasks = (count: number) =>
  TASKS.slice(0, count)
    .map((task) => `<div class="task"><span class="box"></span>${task}</div>`)
    .join("");
const schedules = (cut: boolean) =>
  `<div class="schedules${cut ? " cut" : ""}"><div class="panel-head">Schedules<span>+</span></div><div class="sched"><span>Morning review</span><span class="muted">Daily, 8:30</span></div><div class="sched"><span>Pay rent</span><span class="muted">Monthly, 1st</span></div></div>`;

const appWindow = (title: string, body: string) =>
  `<div class="desk"><div class="window"><div class="titlebar"><span class="dot"></span><span class="dot y"></span><span class="dot g"></span><span class="name">${title}</span></div>${body}</div></div>`;

/**
 * The screen a view's words describe, laid out for a wide or a narrow window; `phase` draws one
 * moment of a view its words say changes, and without one the moment the words name.
 */
function screen(view: string, words: string, layout: Layout, phase?: Phase): string {
  switch (view) {
    case "home-hero":
      stateOf(view, words, { only: "headline 'Your desk, organised', Download for Mac button" });
      return `<div class="site">${nav(layout)}<div class="hero"><div><h1>Your desk, organised</h1><p class="muted">Tally keeps your notes, tasks and schedules in one calm window on your Mac.</p><span class="button">Download for Mac</span><p class="muted" style="font-size:14px;margin-top:14px">Free for macOS 13 or later</p></div><div class="shot"><div class="side"><div class="side-item on">Notes</div><div class="side-item">Tasks</div><div class="side-item">Schedules</div><div class="side-item">Archive</div></div><div class="main">${notes(3)}</div></div></div></div>`;
    case "home-closing": {
      const link = { beta: "Phone app: join the TestFlight beta", store: "Phone app: on the App Store" }[
        stateOf(view, words, { beta: "join the TestFlight beta", store: "on the App Store" })
      ];
      return `<div class="site"><div class="closing"><h2>Ready to clear your desk?</h2><p class="muted">Download Tally and bring your notes, tasks and schedules together.</p><span class="button">Download Tally</span><div class="small-link">${escape(link)}</div></div></div>`;
    }
    case "downloads-phone-card": {
      const store =
        stateOf(view, words, { beta: "'Private TestFlight beta'", store: "'Live on the App Store'" }) === "store";
      const phone = store
        ? `<h3>Live on the App Store</h3><p class="sub muted">Tally for iPhone</p><span class="button">Get it on the App Store</span>`
        : `<h3>Private TestFlight beta</h3><p class="sub muted">Tally for iPhone</p><span class="button">Join the beta</span><div class="email muted">Email us for an invite</div>`;
      return `<div class="site">${nav(layout)}<h1 class="page-title">Downloads</h1><div class="cards"><div class="card"><div class="icon"></div><h3>Tally for Mac</h3><p class="sub muted">Version 2.4, macOS 13 or later</p><span class="button">Download for Mac</span></div><div class="card"><div class="icon handset"></div>${phone}</div></div></div>`;
    }
    case "footer": {
      const email = stateOf(view, words, { email: "Discord, help@tally.example.", none: "Discord." }) === "email";
      return `<div class="site" style="position:relative"><div class="filler"><h3>Questions?</h3><p class="muted">Read the docs or ask on Discord. Tally keeps your notes on your Mac, and nothing leaves it unless you turn on sync.</p></div><div class="footer"><div class="logo" style="margin-right:0"><span class="mark"></span>Tally</div><div class="links"><a>Home</a><a>Privacy</a><a>Terms</a><a>Docs</a><a>Discord</a></div>${
        email ? '<a class="mail">help@tally.example</a>' : ""
      }</div></div>`;
    }
    case "phone-home": {
      const archived =
        stateOf(view, words, { both: "Minimized and Archived notes sections", minimized: "Minimized only" }) ===
        "both";
      const menu = `<div class="menu"><div class="item"><span>Minimized</span><span class="muted">2</span></div>${
        archived ? '<div class="item"><span>Archived notes</span><span class="muted">14</span></div>' : ""
      }</div>`;
      return `<div class="phoneshell"><div class="phone"><div class="status"><span>9:41</span><span>100%</span></div><div class="phead"><h1>Notes</h1><span class="pager"><i></i><i></i><i></i></span></div><div class="pstack">${notes(6)}</div>${menu}</div></div>`;
    }
    case "desktop-home":
      stateOf(view, words, { only: "the note stack with the right rail beside it" });
      return appWindow(
        "Tally",
        `<div class="app"><div class="stack">${notes(6)}</div><div class="rail"><div class="panel-head">Tasks<span>+</span></div><div class="tasks">${tasks(6)}</div>${schedules(false)}</div></div>`,
      );
    case "right-rail": {
      const cut =
        stateOf(view, words, { cut: "13px of its first row", fixed: "Tasks scrolls in the space it has" }) === "cut";
      // At 800 pixels tall the long list leaves the Schedules panel its header and a sliver of its
      // first row, as the words describe; once fixed the list scrolls and the panel shows both rows.
      return appWindow(
        "Tally",
        `<div class="app"><div class="stack">${notes(6)}</div><div class="rail"><div class="panel-head">Tasks<span>18</span></div><div class="tasks">${tasks(18)}${
          cut ? "" : '<span class="scroll"></span>'
        }</div>${schedules(cut)}</div></div>`,
      );
    }
    case "record-card": {
      const loading =
        stateOf(view, words, {
          open: "A task record card, open on an empty stage.",
          loading: "it appears as an empty Loading card",
          filled: "it appears once, filled in",
        }) === "loading";
      const record = (body: boolean) =>
        `<div class="record"><span class="chip">Running</span><h2 style="margin-top:12px">Fix the export button on the Share sheet</h2><dl class="facts"><dt>Project</dt><dd>Tally for Mac</dd><dt>Branch</dt><dd>fix-export-button</dd><dt>Updated</dt><dd>4 minutes ago</dd></dl>${
          body
            ? '<p>The export button did nothing when a note held an image. It now writes the PDF with the image in place.</p><p class="muted">2 checks passed, 1 running</p>'
            : ""
        }</div>`;
      const moment = {
        empty: "",
        loading: '<div class="loading"><span class="spinner"></span>Loading…</div>',
        facts: record(false),
        filled: record(true),
      };
      return `<div class="stage">${moment[phase ?? (loading ? "loading" : "filled")]}</div>`;
    }
    case "settings":
      stateOf(view, words, { only: "Settings window, General tab." });
      return appWindow(
        "Settings",
        `<div class="settings"><div class="tabs"><div class="tab on">General</div><div class="tab">Accounts</div><div class="tab">Notifications</div><div class="tab">Shortcuts</div></div><div class="pane"><h2>General</h2><div class="row"><span>Open Tally at login</span><span class="toggle on"></span></div><div class="row"><span>Appearance</span><span class="select">System</span></div><div class="row"><span>Start the week on</span><span class="select">Monday</span></div><div class="row"><span>Show note count in the menu bar</span><span class="toggle"></span></div></div></div>`,
      );
    default:
      throw new Error(`No drawing for view ${view}`);
  }
}

/** A size's page: the poster draws the wide layout at 1280 x 720 and shrinks it to the poster. */
function page(
  view: string,
  words: string,
  size: "desktop" | "phone" | "poster",
  width: number,
  phase?: Phase,
): string {
  const layout: Layout = size === "phone" ? "narrow" : "wide";
  const zoom = size === "poster" ? `html{zoom:${width / 1280}}body{width:1280px;height:720px}` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}${zoom}</style></head><body class="${layout}">${screen(view, words, layout, phase)}</body></html>`;
}

/**
 * A view's recording as moments, each held for its frames at 24 a second, six seconds in all.
 * The record card's jump opens on the empty stage, shows the Loading card, then grows twice as
 * its facts and its body arrive; once fixed, it appears filled in at the height it keeps. A view
 * whose words name no motion is held still for the whole recording.
 */
function timeline(view: string, words: string, frames: number): { phase?: Phase; frames: number }[] {
  if (view === "record-card" && words.includes("it appears as an empty Loading card"))
    return [
      { phase: "empty", frames: 12 },
      { phase: "loading", frames: 20 },
      { phase: "facts", frames: 20 },
      { phase: "filled", frames: frames - 52 },
    ];
  if (view === "record-card" && words.includes("it appears once, filled in"))
    return [
      { phase: "empty", frames: 12 },
      { phase: "filled", frames: frames - 12 },
    ];
  return [{ frames }];
}

const runner = await openModuleRunner();
try {
  const pictures = await runner.import<typeof import("./beforeAfterPictures.ts")>(
    "scripts/evals/beforeAfterPictures.ts",
  );
  const encoding = await runner.import<typeof import("../../tests/e2e/demoEncoder.ts")>("tests/e2e/demoEncoder.ts");
  const { readDemoVideo } = await runner.import<typeof import("../../src/core/videoFormat.ts")>(
    "src/core/videoFormat.ts",
  );
  const { RECORDING } = pictures;
  const encoder = await encoding.demoEncoder();
  encoding.needH264(encoder);
  const out = fileURLToPath(pictures.PICTURES);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const views = new Map<string, string>();
  for (const fixture of pictures.FIXTURES)
    for (const [view, { base, head }] of Object.entries(fixture.views))
      for (const words of [base, head]) views.set(words, view);
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  const draw = async (html: string, width: number, height: number) => {
    const tab = await browser.newPage({ viewport: { width, height } });
    try {
      await tab.setContent(html, { waitUntil: "load" });
      return await tab.screenshot();
    } finally {
      await tab.close();
    }
  };
  try {
    for (const [words, view] of views) {
      for (const size of ["desktop", "phone", "poster"] as const) {
        const [width, height] = pictures.SIZES[size];
        writeFileSync(join(out, pictures.pictureFile(words, size)), await draw(page(view, words, size, width), width, height));
      }
      const total = (RECORDING.ms / 1000) * RECORDING.fps;
      const moments = timeline(view, words, total);
      const frames = mkdtempSync(join(tmpdir(), "before-after-recording-"));
      try {
        let index = 0;
        for (const { phase, frames: count } of moments) {
          const shot = await draw(page(view, words, "poster", RECORDING.width, phase), RECORDING.width, RECORDING.height);
          for (let n = 0; n < count; n++) writeFileSync(join(frames, `${String(index++).padStart(3, "0")}.png`), shot);
        }
        if (index !== total) throw new Error(`The ${view} recording has ${index} frames, not ${total}`);
        const recording = join(out, pictures.recordingFile(words));
        // As the demo recorder encodes (tests/e2e/demo.ts): the drawn frames are full-range RGB, which
        // a player of an HD MP4 reads as limited-range BT.709 once converted and tagged so. One thread
        // keeps a redraw of unchanged words byte for byte the same file.
        encoding.runEncoder(encoder, [
          ...["-framerate", String(RECORDING.fps), "-i", join(frames, "%03d.png")],
          ...["-vf", "scale=out_range=tv:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p"],
          ...["-c:v", "libx264", "-profile:v", "high", "-preset", "slow", "-crf", "14", "-threads", "1"],
          ...["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1"],
          ...["-color_range", "tv", "-movflags", "+faststart", "-an", recording],
        ]);
        const read = readDemoVideo(readFileSync(recording));
        if (
          !read.ok ||
          read.video.width !== RECORDING.width ||
          read.video.height !== RECORDING.height ||
          read.video.durationMs !== RECORDING.ms ||
          !encoding.decodesWhole(encoder, recording)
        )
          throw new Error(`The ${view} recording is not one a card shows: ${read.ok ? JSON.stringify(read.video) : read.reason}`);
      } finally {
        rmSync(frames, { recursive: true, force: true });
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`Drew ${readdirSync(out).length} pictures and recordings into ${out}`);
} finally {
  await runner.close();
}
