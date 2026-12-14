import { randomUUID } from "node:crypto";
import { sentFilesOf } from "@shared/attachments";
import { type CardNote, cardNotesSchema } from "@shared/cardNotes";
import { type NoteWhereBody, withNoteWhere } from "@shared/cardNoteWhere";
import {
  CARD_ANSWERS_BOUND_REFUSAL,
  CARD_ANSWERS_MAX_BYTES,
  type CardAnswer,
  type ChoiceCarriedRecord,
  cardAnswersBytes,
  cardSubmissionSchema,
  type TurnImage,
} from "@shared/cards";
import { type ChoiceCarried, cardChromeValueSchema } from "@shared/choiceCarried";
import { z } from "zod";
import { type FileReferenceComputer, keepFiles, keepImages } from "../attachments";
import {
  type MessageFile,
  withKeptFiles,
  withoutFirstmateHint,
  withPastedFiles,
} from "../overflow";
import type { WakeChoice } from "./captainWakes";

/**
 * The answers a footer click carries (inline decisions, contract 4.22), read
 * off its value: undefined for a click that carries none, which is every
 * card without a form and every caller from before the form. A value that
 * names answers and does not parse, or weighs more than the value bound,
 * refuses the click rather than dropping the captain's picks unsaid.
 */
export function chromeValue(value: unknown): { answers?: CardAnswer[]; carried?: ChoiceCarried } {
  if (typeof value !== "object" || value === null || !("answers" in value)) return {};
  const parsed = cardChromeValueSchema.safeParse(value);
  if (!parsed.success) throw new Error("The card's answers could not be read.");
  const { answers, notes, files, attachedFiles, images } = parsed.data;
  if (cardAnswersBytes(answers) > CARD_ANSWERS_MAX_BYTES) {
    throw new Error(CARD_ANSWERS_BOUND_REFUSAL);
  }
  // What else the card's field sent with the choice (`choice-attachments.md`).
  const carried: ChoiceCarried = {
    ...(notes?.length ? { notes } : {}),
    ...(files?.length ? { files } : {}),
    ...(attachedFiles?.length ? { attachedFiles } : {}),
    ...(images?.length ? { images } : {}),
  };
  return {
    ...(answers.length > 0 ? { answers } : {}),
    ...(Object.keys(carried).length > 0 ? { carried } : {}),
  };
}

/** What a note's own press carried: the field's words, and what else waited in it. */
export type NotePress = { words: string; carried?: ChoiceCarried };

/**
 * What a choice carried: the record keeps the notes, the files as
 * `withPastedFiles` gives them to the first mate and the message's own copies
 * of the pictures; `images` are the pictures themselves for a live turn.
 * Which reader hears a choice is settled only after its card resolves (an
 * answer-closing choice reaches the first mate's closing notice), so the files
 * are written once in the first mate's copy and `forCrewmate` drops its line.
 */
export type KeptCarried = { record: ChoiceCarriedRecord; images?: ChoiceCarried["images"] };

/**
 * A reply's notes, each naming its place in words from the body the captain answered
 * (docs/card-threads.md, "The author reads a Pointed at block"); refuses notes that do not parse.
 */
export function placedNotes(shown: NoteWhereBody, notes: readonly CardNote[]): CardNote[] {
  return withNoteWhere(shown, cardNotesSchema.parse(notes));
}

/** `shown` is the card the choice was made on, whose body places the notes it carried. */
export function keepCarried(
  carried: ChoiceCarried,
  sourceComputer?: FileReferenceComputer,
  shown?: NoteWhereBody,
): KeptCarried {
  const cut: MessageFile[] = [];
  let files = carried.files?.length ? withPastedFiles("", carried.files, cut, "firstmate") : "";
  const keptFiles = carried.attachedFiles?.length
    ? keepFiles(randomUUID(), carried.attachedFiles, sourceComputer)
    : undefined;
  if (keptFiles?.length) {
    cut.push(...keptFiles);
    files = withKeptFiles(files, keptFiles, "firstmate");
  }
  const sentFiles = sentFilesOf(cut);
  const pictures = carried.images?.length ? keepImages(randomUUID(), carried.images) : undefined;
  return {
    record: {
      ...(carried.notes?.length
        ? { notes: shown ? withNoteWhere(shown, carried.notes) : carried.notes }
        : {}),
      ...(files ? { files } : {}),
      ...(pictures?.length ? { pictures } : {}),
      ...(keptFiles?.length
        ? {
            keptFiles: keptFiles.map((file) =>
              file.kind === "reference"
                ? {
                    kind: "reference" as const,
                    name: file.name,
                    path: file.path,
                    bytes: file.bytes,
                    sha256: file.sha256,
                    computer: file.computer,
                    ...(file.computerId ? { computerId: file.computerId } : {}),
                  }
                : {
                    kind: "file" as const,
                    name: file.name,
                    path: file.path,
                    bytes: file.bytes,
                    sha256: file.sha256,
                  },
            ),
          }
        : {}),
      ...(sentFiles ? { sentFiles } : {}),
    },
    ...(carried.images?.length ? { images: carried.images } : {}),
  };
}

/** The pictures and kept files a crewmate's steer carries live, and the lane row's copies of them. */
export function keptPictures(kept: KeptCarried | undefined): {
  images?: TurnImage[];
  attachments?: ChoiceCarriedRecord["pictures"];
  attachedFiles?: MessageFile[];
} {
  const pics =
    kept?.images?.length && kept.record.pictures?.length
      ? { images: kept.images, attachments: kept.record.pictures }
      : {};
  const files = kept?.record.keptFiles?.length ? { attachedFiles: kept.record.keptFiles } : {};
  return { ...pics, ...files };
}

/** A choice as a crewmate hears it: its cut files without the first mate's line. */
export function forCrewmate(choice: WakeChoice): WakeChoice {
  const files = choice.carried?.files;
  return files
    ? { ...choice, carried: { ...choice.carried, files: withoutFirstmateHint(files) } }
    : choice;
}

/** A choice without anything the field sent besides its words. */
export function withoutCarried(choice: WakeChoice): WakeChoice {
  const { carried: _carried, ...plain } = choice;
  return plain;
}

/** The gesture's own id the shell minted at a click, when it sent a well-formed one. */
export function interactionOf(submission: unknown): { interactionId?: string } {
  const id = (submission as { id?: unknown } | null | undefined)?.id;
  return typeof id === "string" && id.length >= 8 && id.length <= 64 ? { interactionId: id } : {};
}

/**
 * A gesture as the card actions' consequential checks read it: its offer, lifecycle
 * and remount decide, and what pressed the button (`input`) is never part
 * of that reading, so an input this home cannot read never refuses a press
 * (docs/card-evidence.md, "What a click carries").
 */
export const gestureSchema = cardSubmissionSchema.extend({ input: z.unknown().optional() });
