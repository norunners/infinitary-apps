import { createHash } from "node:crypto";
import type { ChangePresentation } from "@shared/changePresentation";
import type { HostedPresentationDestination } from "@shared/presentationDestination";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";
import { DEMO_POSTER, DEMO_RECORDING } from "../../../tests/e2e/demoFixtures";
import {
  CHECKS_TABLE_MANIFEST,
  SHORT_VALIDATION_SECTION,
  writeChecksTableRunbook,
  writeShortValidationRunbook,
} from "../../../tests/helpers/cardSectionRunbook";
import { readCardSections } from "../runbooks/cardSections";
import {
  messageWithoutPresentation,
  PresentationAroundError,
  presentationCardBody,
  presentationCommitMessage,
  presentationMarkdown,
  presentationRegionMarkers,
  readPresentationRegion,
  replaceAroundPresentation,
  replacePresentationRegion,
} from "./presentation";

// INF-155's live reading disproved video widths in GitHub's two-column tables.
// Exercise the renderer with the existing real recording/poster fixture, not source-text pins.
const head = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
const posterBytes = (() => {
  const bytes = DEMO_POSTER.bytes;
  if (!bytes) throw new Error("The recording fixture has no poster bytes.");
  return bytes;
})();
const imageHash = createHash("sha256").update(posterBytes).digest("hex");
const videoHash = createHash("sha256").update(DEMO_RECORDING.bytes).digest("hex");
const image = `sample-${imageHash.slice(0, 32)}`;
const video = `sample-${videoHash.slice(0, 32)}`;
const urls = new Map([
  [image, "https://github.com/user-attachments/assets/8cd18b3d-4c7d-469b-bf18-0db749213313"],
  [video, "https://github.com/user-attachments/assets/48ee7ecf-3f02-410d-acb9-047230ab1966"],
]);

type HostedStory = ChangePresentation & { destination: HostedPresentationDestination };

function story(kinds: ("picture" | "recording")[], visibility: "public" | "private"): HostedStory {
  const entries = kinds.map((kind, index) => ({
    asset: kind === "picture" ? image : video,
    ...(kind === "recording" ? { poster: image } : {}),
    alt: `Sample ${kind} ${index + 1}`,
    captureHead: head,
  }));
  return {
    version: 1,
    taskId: "sample",
    revision: 1,
    title: "The selected evidence",
    base: head,
    head,
    destination: {
      host: "github.com",
      projectId: visibility === "public" ? 1422452335 : 1422452416,
      fullName: `kunchenguid/infinitary-evidence-test-${visibility}`,
      visibility,
    },
    why: ["Show every recording without clipping it."],
    whatChanged: ["Recordings stack in both outputs."],
    before: ["The selected earlier views."],
    after: ["The selected current views."],
    views: [
      {
        id: "comparison",
        kind: "changed",
        caption: "The comparison",
        layout: "adjacent",
        before: entries,
        after: entries,
      },
    ],
    verification: ["Read both rendered descriptions."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [
        dimension,
        { level: "low", why: "Harmless renderer fixture." },
      ]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
    projectText: "",
    pictures: [],
    assets: [
      {
        id: image,
        file: `${image}.png`,
        mediaType: "image/png",
        sourceSha256: imageHash,
        uploadSha256: imageHash,
        bytes: posterBytes.length,
        width: DEMO_POSTER.width,
        height: DEMO_POSTER.height,
      },
      {
        id: video,
        file: `${video}.mp4`,
        mediaType: "video/mp4",
        sourceSha256: videoHash,
        uploadSha256: videoHash,
        bytes: DEMO_RECORDING.bytes.length,
        width: DEMO_RECORDING.width,
        height: DEMO_RECORDING.height,
        durationMs: DEMO_RECORDING.durationMs,
      },
    ],
  };
}

function figures(body: string) {
  return DomUtils.findAll((node) => node.name === "figure", parseDocument(body).children);
}
function tables(body: string) {
  return DomUtils.findAll((node) => node.name === "table", parseDocument(body).children).map(
    (table) => ({
      headers: DomUtils.findAll((node) => node.name === "th", table.children).map((th) =>
        DomUtils.getText(th),
      ),
      rows: DomUtils.findAll(
        (node) => node.name === "tr",
        DomUtils.findAll((node) => node.name === "tbody", table.children),
      ).map((tr) =>
        DomUtils.findAll((node) => node.name === "td", tr.children).map(
          (td) => DomUtils.findOne((node) => node.name === "figure", td.children) ?? null,
        ),
      ),
    }),
  );
}
function inGrid(body: string) {
  return DomUtils.findAll(
    (node) => node.attribs.class === "inf-grid",
    parseDocument(body).children,
  );
}

describe("the layout GitHub can actually display", () => {
  // The commit's words come from the saved story, never from its flattened display.
  it("takes the commit words of either story format from the saved story", () => {
    for (const version of [1, 2] as const) {
      const selected = story([], "private");
      selected.version = version;
      selected.whatChanged = [
        "Keep the summary.\nRetain its line break.",
        "Preserve underscore_names.",
      ];
      selected.projectText = "BREAKING CHANGE: The batch owns merges.";
      selected.squash = {
        subject: selected.title,
        body: `${selected.whatChanged.join("\n\n")}\n\n${selected.projectText}`,
      };
      expect(presentationCommitMessage(selected)).toBe(
        `${selected.whatChanged.join("\n\n")}\n\n${selected.projectText}`,
      );
    }
  });

  it("keeps the squash summary plain and its breaking footer outside the evidence rendering (INF-228 F2)", () => {
    const selected = story(["picture", "recording"], "private");
    selected.whatChanged = [
      "Keep upload_receipts on restart, with paths like work/tasks.",
      "Stack recordings; keep picture pairs.",
    ];
    selected.projectText =
      "Closes #24\n\nBREAKING CHANGE: update the work computer.\nOlder computers cannot prepare this story.\n\nOther project text.";
    selected.squash = {
      subject: "APP-42 Keep upload receipts",
      body: `${selected.whatChanged.join("\n\n")}\n\nBREAKING CHANGE: update the work computer.\nOlder computers cannot prepare this story.`,
    };
    const body = presentationMarkdown(selected, urls, "passed");
    // INF-7476: the story carries no hidden lines naming the app.
    expect(body).not.toContain("<!--");
    expect(body).toContain("### Risk");
    const message = presentationCommitMessage(selected);
    expect(message).toBe(
      "Keep upload_receipts on restart, with paths like work/tasks.\n\nStack recordings; keep picture pairs.\n\nBREAKING CHANGE: update the work computer.\nOlder computers cannot prepare this story.",
    );
    expect(message).not.toMatch(/<!--|<table|user-attachments|\\|Dimension|Other project text/);
    expect(
      presentationCommitMessage({
        ...selected,
        squash: { subject: selected.title, body: selected.whatChanged.join("\n\n") },
      }),
    ).toBe(selected.whatChanged.join("\n\n"));
  });
  it.each(["public", "private"] as const)(
    "stacks recording and mixed pairs as bare native URLs for %s projects",
    (visibility) => {
      for (const kinds of [
        ["recording", "recording"],
        ["picture", "recording"],
        ["recording", "picture"],
      ] as const) {
        const selected = story([...kinds], visibility);
        const markdown = presentationMarkdown(selected, urls, "passed");
        const card = presentationCardBody(selected);
        // Bare paragraphs are the form GitHub signs for private media; HTML video sources stay unsigned.
        expect(markdown.split("\n\n").filter((block) => block === urls.get(video))).toHaveLength(
          kinds.filter((kind) => kind === "recording").length * 2,
        );
        expect(
          DomUtils.findAll(
            (node) => node.name === "video" || node.name === "table",
            parseDocument(markdown).children,
          ),
        ).toEqual([]);
        expect(inGrid(card)).toEqual([]);
        expect(figures(card).map((figure) => DomUtils.getText(figure))).toEqual(
          Array(4).fill("The comparison"),
        );
        expect(
          DomUtils.findAll((node) => node.name === "img", parseDocument(card).children).map(
            (node) => node.attribs.alt,
          ),
        ).toEqual(
          selected.views.flatMap((view) =>
            [...view.before, ...view.after].map((entry) => entry.alt),
          ),
        );
      }
    },
  );

  it("keeps picture-only pairs adjacent in both outputs", () => {
    const selected = story(["picture", "picture"], "public");
    const markdown = presentationMarkdown(selected, urls, "passed");
    const card = presentationCardBody(selected);
    const tables = DomUtils.findAll(
      (node) => node.name === "table",
      parseDocument(markdown).children,
    );
    expect(tables).toHaveLength(2);
    expect(
      tables.map((table) => DomUtils.findAll((node) => node.name === "img", table.children).length),
    ).toEqual([2, 2]);
    expect(
      inGrid(card).map(
        (grid) => DomUtils.findAll((node) => node.name === "figure", grid.children).length,
      ),
    ).toEqual([2, 2]);
  });
});

// INF-169 F7: the card viewer reads duration and intrinsic poster size from these attributes.
it("supplies the recording's measured duration and poster dimensions to the card viewer", () => {
  const selected = story(["recording", "recording"], "private");
  const body = presentationCardBody(selected);
  expect(figures(body).map((figure) => Number(figure.attribs["data-inf-demo-duration"]))).toEqual(
    Array(4).fill(DEMO_RECORDING.durationMs),
  );
  const images = DomUtils.findAll((node) => node.name === "img", parseDocument(body).children);
  expect(
    images.map((image) => [Number(image.attribs.width), Number(image.attribs.height)]),
  ).toEqual(Array(4).fill([DEMO_POSTER.width, DEMO_POSTER.height]));
});

// INF-223 / accepted INF-132: gitlab.com plays an image link to an MP4 in its own player,
// and its project-relative upload references resolve inside the merge request's project.
describe("the layout GitLab can actually display", () => {
  const gitlabUrls = new Map([
    [image, "/uploads/66dbcd21ec5d24ed6ea225176098d52b/picture.png"],
    [video, "/uploads/0a1b2c3d4e5f60718293a4b5c6d7e8f9/recording.mp4"],
  ]);
  const onGitLab = (selected: HostedStory): HostedStory => ({
    ...selected,
    destination: {
      host: "gitlab.com",
      projectId: 81234567,
      fullName: "infinitary-labs/infinitary-test/infinitary-evidence-test-private",
      visibility: selected.destination.visibility,
    },
  });

  it("stacks each recording as an image link GitLab turns into its own player", () => {
    for (const kinds of [
      ["recording", "recording"],
      ["picture", "recording"],
      ["recording", "picture"],
    ] as const) {
      const selected = onGitLab(story([...kinds], "private"));
      const blocks = presentationMarkdown(selected, gitlabUrls, "passed").split("\n\n");
      const recordings = selected.views.flatMap((view) =>
        [...view.before, ...view.after].filter((entry) => entry.asset === video),
      );
      expect(blocks.filter((block) => block.includes(gitlabUrls.get(video) as string))).toEqual(
        recordings.map((entry) => `![${entry.alt}](${gitlabUrls.get(video)})`),
      );
      // A bare reference would render as a link, never a player; tables would squeeze it.
      expect(blocks).not.toContain(gitlabUrls.get(video));
      expect(
        DomUtils.findAll(
          (node) => node.name === "video" || node.name === "table",
          parseDocument(blocks.join("\n\n")).children,
        ),
      ).toEqual([]);
      expect(inGrid(presentationCardBody(selected))).toEqual([]);
    }
  });

  it("keeps picture-only pairs adjacent with project-relative references", () => {
    const selected = onGitLab(story(["picture", "picture"], "public"));
    const tables = DomUtils.findAll(
      (node) => node.name === "table",
      parseDocument(presentationMarkdown(selected, gitlabUrls, "passed")).children,
    );
    expect(
      tables.map((table) =>
        DomUtils.findAll((node) => node.name === "img", table.children).map(
          (node) => node.attribs.src,
        ),
      ),
    ).toEqual(Array(2).fill(Array(2).fill(gitlabUrls.get(image))));
  });

  // INF-290 F2: GitLab runs a description line that starts with a quick action when it saves it.
  it("never starts a line with a quick action from the author's words", () => {
    const selected = onGitLab(story(["picture"], "private"));
    selected.why = ["/merge"];
    selected.whatChanged = ["/close the old request"];
    selected.unfinished = ["/approve once checks pass"];
    selected.views = selected.views.map((view) => ({ ...view, caption: "/assign @octo" }));
    const markdown = presentationMarkdown(selected, gitlabUrls, "pending");
    expect(markdown.split("\n").filter((line) => line.startsWith("/"))).toEqual([]);
    // The escape still reads as the author's words once rendered.
    expect(markdown.split("\n\n")).toEqual(
      expect.arrayContaining([
        "\\/merge",
        "\\/close the old request",
        "\\/approve once checks pass",
        "\\/assign @octo",
      ]),
    );
  });

  // Outside issue #399: a step's command keeps its lines in the story, and none runs as a quick action.
  it("shows a terminal step's command line by line, never as a quick action", () => {
    const selected = onGitLab(story(["picture"], "private"));
    selected.requiredActions = [
      {
        id: "rebuild",
        target: "This Mac",
        title: "Rebuild this Mac's system",
        consequence: "The new setting stays off until the system is rebuilt.",
        whyOnlyYou: "It needs an administrator's password.",
        instructions: ["Press Run in Terminal and then Return."],
        criterion: "The rebuild exits with status 0.",
        prerequisites: [],
        completion: { kind: "terminal" },
        terminal: { command: "/merge\nsudo darwin-rebuild switch", on: ["this-mac"] },
      },
    ];
    const markdown = presentationMarkdown(selected, gitlabUrls, "pending");
    expect(markdown.split("\n").filter((line) => line.startsWith("/"))).toEqual([]);
    expect(markdown).toContain("Command: \\/merge\\\nsudo darwin\\-rebuild switch");
    expect(markdown).toContain("Completes when its command exits with status 0");
  });

  it("never renders one host's receipt in the other host's story", () => {
    expect(() =>
      presentationMarkdown(onGitLab(story(["picture"], "private")), urls, "pending"),
    ).toThrow(/unconfirmed attachment/);
    expect(() =>
      presentationMarkdown(story(["picture"], "private"), gitlabUrls, "pending"),
    ).toThrow(/unconfirmed attachment/);
  });
});

// INF-467 direction B and the captain's submitted answers: conventional title,
// no rendered code versions, checked facts with folded commands, paired states.
describe("version-two stories read in two tiers", () => {
  function tiered(kinds: ("picture" | "recording")[] = ["picture"]): HostedStory {
    const selected = story(kinds, "private");
    return {
      ...selected,
      version: 2,
      title: "fix(cards): keep recordings whole",
      checked: [{ check: "Recording", result: "Both players remain whole." }],
      verification: ["Opened both native players and compared their full frames."],
      views: selected.views.map((view) => ({
        ...view,
        layout: undefined,
        after: view.after.map((entry) => ({
          ...entry,
          applicability: `Still applies from ${head}.`,
        })),
      })),
    };
  }
  it("pairs each view's two states and folds commands without printing version data or empty boilerplate", () => {
    const selected = tiered();
    const card = presentationCardBody(selected);
    const body = presentationMarkdown(selected, urls, "pending");
    const document = parseDocument(card);
    // INF-706: Before and After head the table's columns, never a label under a picture.
    const [table] = tables(card);
    expect(table?.headers).toEqual(["Before", "After"]);
    expect(table?.rows.map((row) => row.map((figure) => Boolean(figure)))).toEqual([[true, true]]);
    expect(DomUtils.findAll((node) => node.name === "figcaption", document.children)).toEqual([]);
    const details = DomUtils.findAll((node) => node.name === "details", document.children);
    expect(details).toHaveLength(1);
    const detail = details[0];
    if (!detail) throw new Error("Missing command fold");
    expect(DomUtils.getText(detail)).toContain(selected.verification[0]);
    expect(details[0]?.attribs.open).toBeUndefined();
    const checks = DomUtils.findAll((node) => node.name === "li", document.children);
    expect(checks.map((item) => DomUtils.getText(item))).toContain(
      "✓ Recording: Both players remain whole.",
    );
    expect(body).toContain("- [x] Recording: Both players remain whole\\.");
    expect(body).toContain("<th>Before</th><th>After</th>");
    expect(body).toContain("<summary>Full risk assessment</summary>");
    expect(body).toContain("Risk: low in every dimension");
    for (const rendered of [card, body]) {
      expect(rendered).not.toContain(head);
      expect(rendered).not.toMatch(
        /Story 1|Evidence applicability|Checks are pending|Nothing remains|Required actions|Not done/,
      );
    }
    expect(body).toBe(presentationMarkdown(selected, urls, "passed"));
  });
  // INF-706: the captain's answer puts a recording's poster and Play button in the card's table.
  it("tables recordings on the card, stacks them in the pull request, heads new views New, and retains substantive unfinished work in a fold", () => {
    const selected = tiered(["picture", "recording"]);
    selected.unfinished = ["Continue: inspect playback starts once this is merged."];
    const card = presentationCardBody(selected);
    const body = presentationMarkdown(selected, urls, "passed");
    // Each row pairs the matching entries: the picture beside the picture, the recording beside the recording.
    expect(
      tables(card)[0]?.rows.map((row) => row.map((figure) => figure?.attribs["data-inf-demo"])),
    ).toEqual([
      [undefined, undefined],
      [`app-frame://media/${video}.mp4`, `app-frame://media/${video}.mp4`],
    ]);
    expect(body).not.toContain("<table>");
    expect(body.split("\n\n").filter((block) => block === urls.get(video))).toHaveLength(2);
    expect(card).toContain("<summary>Not done</summary>");
    expect(body).toContain("<summary>Not done</summary>");
    const view = selected.views[0];
    if (!view) throw new Error("Missing selected view");
    view.kind = "new";
    view.before = [];
    const fresh = presentationCardBody(selected);
    // A new view's own table is headed New; its caption keeps no New of its own to cover.
    expect(tables(fresh).map((table) => table.headers)).toEqual([["New"]]);
    expect(tables(fresh)[0]?.rows.map((row) => row.length)).toEqual([1, 1]);
    expect(DomUtils.getText(parseDocument(fresh))).not.toContain("New: ");
    expect(presentationMarkdown(selected, urls, "passed")).toContain("### New: The comparison");
  });
  it("names only raised risk dimensions in the open line and preserves GitLab's native media and inert prose", () => {
    const selected = tiered(["recording"]);
    selected.destination.host = "gitlab.com";
    selected.risk.behavior = { level: "medium", why: "Adds an optional comparison." };
    selected.checked = [{ check: "/merge", result: "This remains text." }];
    const receipt = new Map([
      [image, `/uploads/${"a".repeat(32)}/picture.png`],
      [video, `/uploads/${"b".repeat(32)}/recording.mp4`],
    ]);
    const body = presentationMarkdown(selected, receipt, "passed");
    const openRisk = body.split("### Risk\n\n")[1]?.split("<details>")[0];
    expect(openRisk).toContain("Behavior, medium");
    expect(openRisk).not.toContain("Dependencies");
    expect(body).toContain(`![Sample recording 1](${receipt.get(video)})`);
    expect(body).toContain("- [x] \\/merge:");
    expect(body).not.toMatch(/^\/merge/m);
  });
  // INF-8259's approved plan, part 2: a runbook replaces the app's Live
  // validation section by declaring its id, at the place it names.
  it("draws a runbook's Live validation section at its own place in place of the app's", () => {
    const selected: HostedStory = {
      ...tiered(),
      liveValidation: {
        label: "Demonstrated for this version",
        reason: "Every required scenario passed live on this version.",
        revision: 1,
        live: 1,
        total: 1,
        rows: [
          {
            id: "players",
            action: "Play both recordings to their end",
            result: "Passed live",
            reason: "Both players stayed whole to the last frame.",
            evidence: [],
          },
        ],
      },
    };
    const [section] = readCardSections(writeShortValidationRunbook(), {
      cardSections: [{ ...SHORT_VALIDATION_SECTION, place: "heading" }],
    });
    const records = () => section;
    const card = presentationCardBody(selected, undefined, records);
    const body = presentationMarkdown(selected, urls, "passed", records);
    expect(presentationCardBody(selected)).toContain("<section data-live-validation>");
    expect(card).not.toContain("data-live-validation");
    expect(card).toContain(
      "<h3>Scenarios run live</h3>\n<section data-short-validation><p><strong>Scenarios run live</strong> · Demonstrated for this version</p><ul><li>Play both recordings to their end: Passed live</li></ul>",
    );
    expect(card.indexOf("<h3>Scenarios run live</h3>")).toBeGreaterThan(
      card.indexOf("<summary>How it was checked</summary>"),
    );
    expect(body).not.toContain("**Live validation:**");
    expect(body).toContain(
      "## Scenarios run live\n\n**Scenarios run live** · Demonstrated for this version\n\n- Play both recordings to their end: Passed live",
    );
  });
  // INF-8259's approved plan, part 3: a runbook replaces the app's checked
  // facts by declaring their id, and the crewmate still gives `checked`.
  it("draws a runbook's checked facts under Checked in place of the app's list", () => {
    const selected = tiered();
    const [section] = readCardSections(writeChecksTableRunbook(), CHECKS_TABLE_MANIFEST);
    const records = (id: string) => (id === "checked" ? section : undefined);
    const card = presentationCardBody(selected, undefined, records);
    const body = presentationMarkdown(selected, urls, "passed", records);
    expect(card).not.toContain("✓ Recording");
    expect(card).toContain(
      "<h3>Checked</h3>\n<table data-checks-table><thead><tr><th>Checks run</th><th>Result</th></tr></thead><tbody><tr><td>Recording</td><td>Both players remain whole.</td></tr></tbody></table>\n<details><summary>How it was checked</summary><p>Opened both native players and compared their full frames.</p></details>",
    );
    expect(body).not.toContain("- [x] Recording");
    expect(body).toContain(
      "## Checked\n\n| Checks run | Result |\n| --- | --- |\n| Recording | Both players remain whole\\. |\n\n<details>\n<summary>How it was checked</summary>",
    );
  });
});

// INF-497 (the captain on INF-100's PR #138): correct only the words around a
// published story and leave the story itself unchanged.
describe("the words around a published story", () => {
  const task = "ab12cd34";
  const region = "## Why\n\nThe story the captain approved.";
  const written = [region];
  const obsolete =
    "This first publication advances the published protocol to 9.0.0. One Linux integration failure remains open and is tracked separately.";
  const corrected =
    "The published protocol advances to 10.0.0; every check on this version passed.";
  const footer = "BREAKING CHANGE: The published protocol advances to 10.0.0.";
  const body = `${obsolete}\n\n${footer}\n\n${region}\n\nA person's closing note.`;

  it("replaces one exact passage in place and keeps the story byte for byte", () => {
    const above = replaceAroundPresentation(
      body,
      { from: obsolete, to: corrected },
      task,
      false,
      written,
    );
    expect(above).toBe(`${corrected}\n\n${footer}\n\n${region}\n\nA person's closing note.`);
    expect(readPresentationRegion(above, task, written)).toBe(region);
    const below = replaceAroundPresentation(
      body,
      { from: "A person's closing note.", to: "Closes #24" },
      task,
      false,
      written,
    );
    expect(below).toBe(`${obsolete}\n\n${footer}\n\n${region}\n\nCloses #24`);
    // The new words are text: a replacement pattern is never expanded.
    expect(
      replaceAroundPresentation(body, { from: "9.0.0", to: "$& and $1" }, task, false, written),
    ).toContain("protocol to $& and $1.");
  });

  it("sends nothing for a passage someone changed since it was read, and quotes what is there now", () => {
    const edited = body.replace(obsolete, "The captain's own sentence.");
    expect(() =>
      replaceAroundPresentation(edited, { from: obsolete, to: corrected }, task, false, written),
    ).toThrow(PresentationAroundError);
    expect(() =>
      replaceAroundPresentation(edited, { from: obsolete, to: corrected }, task, false, written),
    ).toThrow(/no longer hold around\.from exactly[\s\S]*The captain's own sentence\./);
  });

  it("refuses a passage that names more than one place, and never reaches into the story", () => {
    const twice = `${footer}\n\n${region}\n\n${footer}`;
    expect(() =>
      replaceAroundPresentation(twice, { from: footer, to: "" }, task, false, written),
    ).toThrow(/appears 2 times/);
    expect(() =>
      replaceAroundPresentation(
        body,
        { from: "The story the captain approved.", to: "" },
        task,
        false,
        written,
      ),
    ).toThrow(/no longer hold around\.from/);
  });

  it("adds words with an empty passage only when nothing surrounds the story", () => {
    expect(replaceAroundPresentation(region, { from: "", to: footer }, task, false, written)).toBe(
      `${footer}\n\n${region}`,
    );
    expect(() =>
      replaceAroundPresentation(body, { from: "", to: footer }, task, false, written),
    ).toThrow(/Name the passage you change/);
    expect(() =>
      replaceAroundPresentation(
        `${obsolete}\n\nThe story, edited by a person.`,
        { from: obsolete, to: corrected },
        task,
        false,
        written,
      ),
    ).toThrow(/the story was edited or is missing/);
  });

  // INF-290 F2: GitLab runs a line that starts with a quick action; only the captain's click merges.
  it("never starts a line of the new words with a quick action on GitLab", () => {
    const to = `${corrected}\n/merge\n  /close`;
    const gitlab = replaceAroundPresentation(body, { from: obsolete, to }, task, true, written);
    expect(gitlab.split("\n").filter((line) => line.trimStart().startsWith("/"))).toEqual([]);
    expect(gitlab).toContain(`${corrected}\n\\/merge\n  \\/close`);
    expect(replaceAroundPresentation(body, { from: obsolete, to }, task, false, written)).toContain(
      to,
    );
  });
});

// INF-7476, the user: "My pull requests need to read as plain, clean work".
// The story carries no hidden lines, so the app finds it by the exact text it wrote,
// and failing that by that text's lines in order.
describe("finding the story by the text the app wrote", () => {
  const task = "ab12cd34";
  const written = "## Why\n\nThe story the captain approved.\n\n## What changed\n\n- One line.";
  const next = "## Why\n\nThe story at the pushed version.";
  const body = `Closes #24\n\n${written}\n\nA person's closing note.`;

  it("replaces only the story and keeps a person's words above and below it", () => {
    expect(replacePresentationRegion(body, written, next, task, [written])).toBe(
      `Closes #24\n\n${next}\n\nA person's closing note.`,
    );
    expect(messageWithoutPresentation(body, task, [written])).toBe(
      "Closes #24\n\nA person's closing note.",
    );
  });

  it("finds a story whose line endings a host's web editor changed", () => {
    const crlf = body.replaceAll("\n", "\r\n");
    expect(readPresentationRegion(crlf, task, [written])).toBe(written);
    expect(replacePresentationRegion(crlf, written, next, task, [written])).toBe(
      `Closes #24\n\n${next}\n\nA person's closing note.`,
    );
  });

  // INF-7479 review, the captain's choice: "Find the story line by line, so any edit keeps it found".
  it("refuses when a person edited the story's last line, and a deliberate republish replaces it in place", () => {
    const edited = body.replace("One line.", "One line, reworded by a person.");
    const shown = written.replace("One line.", "One line, reworded by a person.");
    expect(() => replacePresentationRegion(edited, written, next, task, [written])).toThrow(
      /Someone edited the generated story[\s\S]*current region[\s\S]*reworded by a person/,
    );
    expect(readPresentationRegion(edited, task, [written])).toBe(shown);
    // The captain's republish passes the region it was shown.
    expect(replacePresentationRegion(edited, shown, next, task, [written])).toBe(
      `Closes #24\n\n${next}\n\nA person's closing note.`,
    );
  });

  it("keeps a person's footer out of the story when they edited its first line", () => {
    const footed = `${written}\n\nBREAKING CHANGE: the old reader is gone.`;
    const edited = footed.replace("## Why", "## Why, as a person put it");
    expect(readPresentationRegion(edited, task, [written])).toBe(
      written.replace("## Why", "## Why, as a person put it"),
    );
    expect(messageWithoutPresentation(edited, task, [written])).toBe(
      "BREAKING CHANGE: the old reader is gone.",
    );
  });

  it("leaves a line a person wrote in place of the story's last line outside the story", () => {
    const edited = body.replace("- One line.", "Reviewed by the release team");
    expect(readPresentationRegion(edited, task, [written])).toBe(
      written.replace("\n\n- One line.", ""),
    );
  });

  it("still finds a story published with hidden lines, and its rewrite drops them", () => {
    const { start, end } = presentationRegionMarkers(task);
    const old = `${start}\n\n${written}\n\n${end}`;
    const marked = `Closes #24\n\n${old}\n\nA person's closing note.`;
    const rewritten = replacePresentationRegion(marked, old, next, task, [old]);
    expect(rewritten).toBe(`Closes #24\n\n${next}\n\nA person's closing note.`);
    expect(rewritten).not.toContain("infinitary-story");
    // An edit inside an older story is still told from the words around it by its lines.
    const edited = marked.replace("One line.", "One line, reworded.");
    expect(readPresentationRegion(edited, task, [old])).toBe(
      old.replace("One line.", "One line, reworded."),
    );
  });

  it("finds a story a person edited in the middle by its lines in order", () => {
    const long = [
      "## Why",
      "The pull request and its merge card should tell the same story, so a reader who opens either one sees the same evidence for the same version.",
      "## What changed",
      "- A middle sentence.",
      "## Checked",
      "- [x] Publication: the selected story and its evidence agree, and the description was read back after it was written.",
    ].join("\n\n");
    const around = `Closes #24\n\n${long}\n\nA person's closing note.`;
    const edited = around.replace("A middle sentence.", "A middle sentence, reworded.");
    const shown = long.replace("A middle sentence.", "A middle sentence, reworded.");
    expect(() => replacePresentationRegion(edited, long, next, task, [long])).toThrow(
      /Show the captain the saved story and this current region[\s\S]*reworded/,
    );
    expect(readPresentationRegion(edited, task, [long])).toBe(shown);
    // The captain's republish of the region it was shown replaces it in place.
    expect(replacePresentationRegion(edited, shown, next, task, [long])).toBe(
      `Closes #24\n\n${next}\n\nA person's closing note.`,
    );
  });

  it("does not take a story that appears twice for the app's own", () => {
    const twice = `${written}\n\n${written}`;
    expect(readPresentationRegion(twice, task, [written])).toBe(twice);
  });
});
