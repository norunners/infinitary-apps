import { shellJobsRunning } from "../browserScript";
import { pictureFile, writeFilesCalls } from "../crewCards";
import { DEMO_POSTER, DEMO_RECORDING } from "../demoFixtures";
import type { Scenario } from "../mockProvider";
import {
  CHANGE_AFTER_PICTURES,
  CHANGE_BEFORE_PICTURES,
  type PictureFixture,
} from "../pictureFixtures";
import { calledTool, providerToolCalls } from "../providerRequest";
import { CARD_FILE_LETTER, CARD_FILES_PACK } from "./cardFiles";
import { SOUND_CLIP } from "./soundCard";

/**
 * Marker prompt (a task's Files tab, `tests/e2e/task-files-tab.spec.ts`;
 * INF-9315's plan, part files-place-mac): the mock crewmate writes a letter,
 * a repair form, a gauge note, three pictures, a demo recording and a sound
 * clip, then shows two cards. The first holds the letter, the gauge note and
 * two pictures; the second,
 * newer one holds the same letter, the form, one of those pictures again,
 * a picture of its own, the demo and the clip. The journey closes the first.
 * Another task's crewmate shows a note that holds none of them.
 */
export const TASK_FILES_PROMPT_MARKER = "gather the boiler papers on two cards";
/** Marker prompt: a crewmate shows one note that holds no file, picture, recording or clip. */
export const TASK_FILES_PLAIN_MARKER = "say when the boiler engineer comes";
export const TASK_FILES_PLAIN_TITLE = "The engineer comes on Thursday";
export const TASK_FILES_FIRST_TITLE = "The first draft of the letter";
export const TASK_FILES_SECOND_TITLE = "The letter and the repair form are ready";
export const TASK_FILES_FORM = CARD_FILES_PACK[1];
/** The older card's own file, so Save all gathers files from both cards. */
export const TASK_FILES_GAUGE = CARD_FILES_PACK[2];
export const TASK_FILES_SOUND_CAPTION = "The knock the boiler makes before it stops";
export const TASK_FILES_DEMO_CAPTION = "The boiler lights after the reset.";

const [SHARED, FIRST_ONLY] = CHANGE_BEFORE_PICTURES as [PictureFixture, PictureFixture];
const SECOND_ONLY = CHANGE_AFTER_PICTURES[0] as PictureFixture;
/** The first card's pictures, then the second's, as each body names them. */
export const TASK_FILES_PICTURES = { shared: SHARED, first: FIRST_ONLY, second: SECOND_ONLY };

const figure = (picture: PictureFixture) =>
  `<figure><img src="${picture.path}" alt="${picture.alt}"><figcaption>${picture.alt}</figcaption></figure>`;

export const taskFiles: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream) return undefined;
    if (body.includes(TASK_FILES_PLAIN_MARKER))
      return calledTool(body, "emit_card")
        ? undefined
        : {
            calls: [
              {
                name: "emit_card",
                args: {
                  title: TASK_FILES_PLAIN_TITLE,
                  body: "<p>The boiler engineer comes on Thursday between 8 AM and noon.</p>",
                },
              },
            ],
          };
    if (!body.includes(TASK_FILES_PROMPT_MARKER)) return undefined;
    if (!calledTool(body, "bash"))
      return {
        calls: writeFilesCalls([
          CARD_FILE_LETTER,
          TASK_FILES_FORM,
          TASK_FILES_GAUGE,
          pictureFile(SHARED),
          pictureFile(FIRST_ONLY),
          pictureFile(SECOND_ONLY),
          pictureFile(DEMO_POSTER),
          DEMO_RECORDING,
          SOUND_CLIP,
        ]),
      };
    if (shellJobsRunning(body)) return { text: "The papers are still being written." };
    const cards = providerToolCalls(body).filter((call) => call.name === "emit_card").length;
    if (cards === 0)
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              title: TASK_FILES_FIRST_TITLE,
              body: `<p>A first draft of the letter, the gauge note, and the two pictures I took.</p>${figure(SHARED)}${figure(FIRST_ONLY)}`,
              files: [CARD_FILE_LETTER.path, TASK_FILES_GAUGE.path],
            },
          },
        ],
      };
    if (cards === 1)
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              title: TASK_FILES_SECOND_TITLE,
              body: [
                "<p>The letter and the repair form, with the pictures, the boiler starting and the knock it made.</p>",
                figure(SHARED),
                figure(SECOND_ONLY),
                `<figure data-inf-demo="${DEMO_RECORDING.path}"><img src="${DEMO_POSTER.path}" alt="${DEMO_POSTER.alt}"><figcaption>${TASK_FILES_DEMO_CAPTION}</figcaption></figure>`,
                `<figure data-inf-sound="${SOUND_CLIP.path}"><figcaption>${TASK_FILES_SOUND_CAPTION}</figcaption></figure>`,
              ].join(""),
              files: [CARD_FILE_LETTER.path, TASK_FILES_FORM.path],
            },
          },
        ],
      };
    return undefined;
  };
