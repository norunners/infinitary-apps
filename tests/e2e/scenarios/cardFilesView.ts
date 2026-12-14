import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MOVING_BOX_SOUND_MP4 } from "../../helpers/mp4Fixture";
import { shellJobsRunning } from "../browserScript";
import { writeFilesCalls } from "../crewCards";
import { DEMO_POSTER } from "../demoFixtures";
import type { Scenario } from "../mockProvider";
import { calledTool } from "../providerRequest";

/**
 * Marker prompt: the mock crewmate writes the boiler engineer's report, a
 * walkthrough recording, its first picture, a voicemail and a note into its
 * working copy, then puts them on its card's files - a PDF, a video, a
 * picture, a sound, a recording cut off mid-copy and a text file - as a crewmate hands the captain what a
 * repair visit left behind (outside issue #623: see a PDF or video work made
 * without leaving the app).
 */
export const CARD_FILES_VIEW_PROMPT_MARKER = "hand me the boiler visit's files on the card";
export const CARD_FILES_VIEW_TITLE = "The boiler visit's papers and recordings";

const fixture = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)));

const posterBytes = DEMO_POSTER.bytes;
if (!posterBytes) throw new Error("the demo poster is a PNG its fixture encodes");

/**
 * The files in the crewmate's order. The report is a real three-page PDF
 * made by Chromium's own PDF writer; the walkthrough is a real H.264
 * recording with an AAC sound track; the voicemail is a real AAC tone.
 */
export const CARD_FILES_VIEW = {
  report: {
    path: "shots/boiler-service-report.pdf",
    name: "boiler-service-report.pdf",
    bytes: fixture("../../fixtures/pdf/boiler-service-report.pdf"),
    pages: 3,
  },
  walkthrough: {
    path: "shots/boiler-walkthrough.mp4",
    name: "boiler-walkthrough.mp4",
    bytes: readFileSync(MOVING_BOX_SOUND_MP4),
  },
  picture: {
    path: "shots/walkthrough-start.png",
    name: "walkthrough-start.png",
    bytes: posterBytes,
  },
  voicemail: {
    path: "shots/engineer-voicemail.m4a",
    name: "engineer-voicemail.m4a",
    bytes: fixture("../../fixtures/sound/tone.m4a"),
  },
  /** The walkthrough cut off mid-copy: its first bytes still say MP4, and it will not play. */
  cutOff: {
    path: "shots/boiler-walkthrough-cut.mp4",
    name: "boiler-walkthrough-cut.mp4",
    bytes: readFileSync(MOVING_BOX_SOUND_MP4).subarray(0, 600),
  },
  note: {
    path: "shots/visit-note.txt",
    name: "visit-note.txt",
    bytes: Buffer.from("The engineer replaced the pressure relief valve on Tuesday.\n"),
  },
} as const;

const FILES = Object.values(CARD_FILES_VIEW);

export const cardFilesView: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(CARD_FILES_VIEW_PROMPT_MARKER))
      return undefined;
    if (!calledTool(body, "bash"))
      return { calls: writeFilesCalls(FILES.map(({ path, bytes }) => ({ path, bytes }))) };
    if (shellJobsRunning(body)) return { text: "The files are still being written." };
    if (!calledTool(body, "emit_card"))
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              title: CARD_FILES_VIEW_TITLE,
              body: "<p>The engineer's report, a walkthrough of the gauge and the voicemail they left are below.</p>",
              files: FILES.map((file) => file.path),
            },
          },
        ],
      };
    return undefined;
  };
