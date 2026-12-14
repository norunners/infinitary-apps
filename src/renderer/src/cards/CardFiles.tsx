import { fileSizeWords } from "@shared/attachments";
import type { CardFile, SavedCardFiles } from "@shared/cardFiles";
import { languageLocale } from "@shared/i18n/current";
import { viewableKindOf } from "@shared/viewableFiles";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, MicroLabel } from "../design";
import {
  CARD_FILE_WORDS,
  cardFileInFolderWords,
  cardFileMissingWords,
  cardFileNotSavedWords,
  cardFileOriginWords,
  cardFileRevealedWords,
  cardFileSavedWords,
  cardFilesAllWords,
  cardFilesMoreWords,
  cardFilesPartlySavedWords,
  cardFilesSavedAllWords,
} from "./cardFileWords";
import { FileViewer } from "./FileViewer";

/**
 * How many rows a card's files fold to: up to `FOLD_AT` files show one row
 * each; more show the first `SHOWN_FOLDED`, then one counting row for the
 * rest, so the folded strip is never taller than four rows (INF-4427's
 * plan, direction A, as the captain approved it).
 */
const FOLD_AT = 4;
const SHOWN_FOLDED = 3;
/** Rows the open list shows before it scrolls. */
const OPEN_ROWS = 6;

/**
 * A card's files for the captain (docs/card-authoring.md, "Files for the
 * captain"; the design skill's ResponseCard, "Files for the captain"): one
 * row of host chrome per file between the body and the buttons - its name,
 * its size and Save, and on a merge card what the file is beside the
 * version it offers. The card holds only a reference: Save asks this
 * window's own process to read the file from wherever its kept copy is and
 * save it into this computer's Downloads, so the bytes move only on that
 * click. It is never a card action: it answers nothing and runs no effect,
 * and the body's frame never sees it.
 *
 * Five or more files fold: the first three in the crewmate's order, then a
 * counting row with Show all and Save all. In a card whose body would
 * scroll with those rows whole, two or more files fold to that counting
 * row alone, which names them all (#627). Show all opens every row in a
 * list that scrolls after six; the counting row stays below it with Show
 * fewer. Save all saves every file into one new folder in Downloads named
 * `folderName`, the task's title. A revision's new list folds again.
 */
export function CardFiles({
  cardId,
  files,
  folderName,
}: {
  cardId: string;
  files: readonly CardFile[];
  folderName: string;
}) {
  // A revision's list is a new list: it folds again from its own count.
  return (
    <CardFileList
      key={`${cardId} ${files.map((file) => file.id).join(" ")}`}
      cardId={cardId}
      files={files}
      folderName={folderName}
    />
  );
}

function CardFileList({
  cardId,
  files,
  folderName,
}: {
  cardId: string;
  files: readonly CardFile[];
  folderName: string;
}) {
  const [open, setOpen] = useState(false);
  const saves = useCardFileSaves(cardId, files, folderName);
  const { saved, pending, notices, busy, act } = saves;
  const viewing = useFileViewing(cardId, saves);
  const list = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const short = useBodyWouldScroll(root, files.length > 1, open);
  const folds = short || files.length > FOLD_AT;
  const shown = folds && !open ? files.slice(0, short ? 0 : SHOWN_FOLDED) : files;
  // The open list stops growing at its sixth row, measured from the rows
  // themselves so it follows the type size, and scrolls past it.
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const rows = box.children;
    if (!open || rows.length <= OPEN_ROWS) {
      box.style.maxHeight = "";
      return;
    }
    const first = (rows[0] as HTMLElement).offsetTop;
    const last = rows[OPEN_ROWS - 1] as HTMLElement;
    const padding = Number.parseFloat(getComputedStyle(box).paddingBlockEnd) || 0;
    box.style.maxHeight = `${last.offsetTop + last.offsetHeight - first + 2 * padding}px`;
  }, [open]);
  return (
    <div
      ref={root}
      data-card-files={folds ? (open ? "open" : short ? "named" : "folded") : "whole"}
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", minWidth: 0 }}
    >
      <div
        ref={list}
        data-card-files-list=""
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-2)",
          minWidth: 0,
          ...(open
            ? {
                overflowY: "auto",
                // Room inside the scroller for a Save's focus ring, which it would cut.
                padding: "var(--space-1)",
                margin: "calc(-1 * var(--space-1))",
              }
            : {}),
        }}
      >
        {shown.map((file) => {
          const entry = saved?.files.find(({ id }) => id === file.id);
          return (
            <CardFileStrip
              key={file.id}
              file={file}
              saved={entry}
              saving={pending?.id === file.id && pending.saving}
              busy={busy}
              notice={notices[file.id]}
              onPress={() => void act(file.id, !!entry, entry?.savedAs ?? file.name)}
              onView={(opener) => viewing.view(file, opener)}
            />
          );
        })}
      </div>
      {viewing.viewer}
      {folds && (
        <CardFilesCount
          files={files}
          hidden={open ? 0 : files.length - shown.length}
          named={short && !open}
          open={open}
          saved={saved?.batch}
          saving={pending?.id === null && pending.saving}
          notice={notices[""]}
          busy={busy}
          onToggle={() => setOpen((was) => !was)}
          onPress={() => void act(null, !!saved?.batch, saved?.batch?.savedAs ?? folderName)}
        />
      )}
    </div>
  );
}

/**
 * What this computer saved of a card's files, with Save, Open and Save all
 * on them: a card's own list and the task record's Files tab
 * (`TaskFilesView`) share it. It reads the saved record again only when the
 * card or its file ids change, never on a re-render or a pushed copy of the
 * same list. `act(null, ...)` is Save all, into a folder named `folderName`.
 */
export function useCardFileSaves(cardId: string, files: readonly CardFile[], folderName: string) {
  const [saved, setSaved] = useState<SavedCardFiles | null>(null);
  const [pending, setPending] = useState<{ id: string | null; saving: boolean } | null>(null);
  const [notices, setNotices] = useState<Record<string, string>>({});
  // A file id never holds a line break, so the joined ids name the list.
  const idsKey = files.map((file) => file.id).join("\n");
  const ids = useMemo(() => (idsKey ? idsKey.split("\n") : []), [idsKey]);
  useEffect(() => {
    let live = true;
    window.infinitary.cards.savedFiles(cardId, ids).then(
      (snapshot) => {
        if (live) setSaved(snapshot);
      },
      () => {
        if (live) setSaved({ files: [], batch: null });
      },
    );
    return () => {
      live = false;
    };
  }, [cardId, ids]);
  const act = async (id: string | null, opening: boolean, name: string) => {
    const key = id ?? "";
    const api = window.infinitary.cards;
    const tell = (line: string) => setNotices((was) => ({ ...was, [key]: line }));
    setPending({ id, saving: !opening });
    tell("");
    try {
      if (opening) {
        const result = await api.openSavedFile(cardId, id);
        if (result === "missing") {
          setSaved(await api.savedFiles(cardId, ids));
          tell(cardFileMissingWords(name));
        } else if (result === "revealed") {
          tell(cardFileRevealedWords(name));
        } else if (result === "failed") {
          tell(CARD_FILE_WORDS.openFailed);
        }
      } else if (id === null) {
        await api.saveFiles(cardId, ids, folderName);
        setSaved(await api.savedFiles(cardId, ids));
        setNotices({});
      } else {
        await api.saveFile(cardId, id);
        setSaved(await api.savedFiles(cardId, ids));
      }
    } catch (error) {
      tell(
        opening
          ? CARD_FILE_WORDS.openFailed
          : error instanceof Error && error.message
            ? error.message
            : cardFileNotSavedWords(name),
      );
    } finally {
      setPending(null);
    }
  };
  return { saved, pending, notices, busy: saved === null || pending !== null, act };
}

/**
 * The app's own file viewer over one of a card's file rows (`FileViewer`):
 * `view` opens it on a file from the row's View, and its Save to Downloads
 * is that row's own Save. Close, or the row going, closes it; focus goes
 * back to the View that opened it.
 */
export function useFileViewing(
  cardId: string,
  saves: Pick<
    ReturnType<typeof useCardFileSaves>,
    "saved" | "pending" | "notices" | "busy" | "act"
  >,
) {
  const [viewing, setViewing] = useState<{ file: CardFile; opener: HTMLElement | null } | null>(
    null,
  );
  const file = viewing?.file;
  const entry = file && saves.saved?.files.find(({ id }) => id === file.id);
  const viewer =
    viewing && file ? (
      <FileViewer
        key={file.id}
        name={file.name}
        open={() => window.infinitary.cards.viewFile(cardId, file.id)}
        saving={saves.pending?.id === file.id && saves.pending.saving}
        saveLine={
          saves.notices[file.id] ||
          (entry
            ? entry.folder
              ? cardFileInFolderWords(entry.folder)
              : cardFileSavedWords(entry.savedAs)
            : undefined)
        }
        onSave={() => {
          if (!saves.busy) void saves.act(file.id, false, file.name);
        }}
        onClose={() => {
          setViewing(null);
          viewing.opener?.focus();
        }}
      />
    ) : null;
  return {
    view: (shown: CardFile, opener: HTMLElement | null) => setViewing({ file: shown, opener }),
    viewer,
  };
}

/**
 * The counting row under a folded or opened file list, and the Files tab's
 * Save all row, which has no list to fold and so no `onToggle`.
 */
export function CardFilesCount({
  files,
  hidden,
  named,
  open,
  saved,
  saving,
  busy,
  notice,
  onToggle,
  onPress,
}: {
  files: readonly CardFile[];
  hidden: number;
  /** The row stands for every file and names them. */
  named: boolean;
  open: boolean;
  saved: SavedCardFiles["batch"] | undefined;
  saving: boolean;
  busy: boolean;
  notice?: string;
  onToggle?: () => void;
  onPress: () => void;
}) {
  const counted = open ? files : files.slice(files.length - hidden);
  const bytes = counted.reduce((sum, file) => sum + file.bytes, 0);
  const count = open || named ? cardFilesAllWords(files.length) : cardFilesMoreWords(hidden);
  const names = named ? fileNameList(files) : undefined;
  const failed = saved?.failed[0];
  const problem =
    notice ||
    (saved && failed
      ? cardFilesPartlySavedWords({
          saved: saved.saved,
          total: saved.saved + saved.failed.length,
          folder: saved.savedAs,
          name: files.find((file) => file.id === failed.id)?.name ?? failed.id,
          why: failed.why,
        })
      : null);
  const line = problem || (saved ? cardFilesSavedAllWords(saved.savedAs) : null);
  return (
    <div
      data-card-files-count=""
      data-card-files-save-state={saving ? "saving" : saved ? "saved" : notice ? "refused" : "idle"}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--space-3)",
        minWidth: 0,
        fontSize: "var(--text-xs)",
      }}
    >
      <MicroLabel style={{ flexShrink: 0 }}>{CARD_FILE_WORDS.label}</MicroLabel>
      <span
        data-card-files-count-line=""
        title={line ?? names}
        style={{
          flex: 1,
          minWidth: 0,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          color: problem ? "var(--fg-2)" : "var(--fg-3)",
        }}
      >
        {line ?? (
          <>
            <span style={{ color: "var(--fg-1)" }}>{count}</span> · {fileSizeWords(bytes)}
            {names && (
              <>
                {" · "}
                <span
                  data-card-files-names=""
                  style={{ fontFamily: "var(--font-mono)", color: "var(--fg-2)" }}
                >
                  {names}
                </span>
              </>
            )}
          </>
        )}
      </span>
      {onToggle && (
        <Button
          variant="ghost"
          size="sm"
          style={{ flexShrink: 0 }}
          aria-expanded={open}
          onClick={onToggle}
        >
          {open ? CARD_FILE_WORDS.showFewer : CARD_FILE_WORDS.showAll}
        </Button>
      )}
      <Button
        variant="secondary"
        size="sm"
        style={{ flexShrink: 0 }}
        // Off, not disabled, while it saves: it keeps the focus a key press gave it.
        off={busy}
        onClick={onPress}
      >
        {saving
          ? CARD_FILE_WORDS.saving
          : saved
            ? CARD_FILE_WORDS.openFolder
            : CARD_FILE_WORDS.saveAll}
      </Button>
    </div>
  );
}

/** The files' names as one list in the app's language: `a, b, c` in English. */
function fileNameList(files: readonly CardFile[]): string {
  return new Intl.ListFormat(languageLocale(), { type: "unit", style: "short" }).format(
    files.map((file) => file.name),
  );
}

/**
 * Whether the card's body would scroll with its file rows whole (#627): what
 * the middle's title, asked line and body content need against the room the
 * middle would have with the rows whole, the card grown to its cap. Folded,
 * that room is the middle's own and the card's growth less what the whole
 * rows took beyond the folded one, so the fold never gives the body the room
 * that would unfold it again and the layout cannot loop. A list a person
 * opened stays open until they fold it.
 */
function useBodyWouldScroll(
  root: RefObject<HTMLElement | null>,
  enabled: boolean,
  open: boolean,
): boolean {
  const [short, setShort] = useState(false);
  const shortNow = useRef(false);
  const wholeHeight = useRef<number | null>(null);
  useLayoutEffect(() => {
    const files = root.current;
    const row = files?.closest<HTMLElement>("[data-card-attachment-row]");
    const card = files?.closest<HTMLElement>("[data-response-card]");
    const middle = card?.querySelector<HTMLElement>(":scope > [data-card-middle]");
    const body = middle?.querySelector<HTMLElement>(":scope > [data-card-body]");
    if (!enabled || open || !card || !row || !middle || !body) return;
    const decide = () => {
      const rowHeight = row.offsetHeight;
      if (!shortNow.current) wholeHeight.current = rowHeight;
      const taken = shortNow.current ? (wholeHeight.current ?? rowHeight) - rowHeight : 0;
      const room = middle.clientHeight + growthRoom(card) - taken;
      const next = middleNeeds(middle, body) > room + 1;
      shortNow.current = next;
      setShort(next);
    };
    decide();
    const observer = new ResizeObserver(decide);
    const watch = () => {
      observer.disconnect();
      for (const element of [row, middle, ...middle.children, ...body.children])
        observer.observe(element);
    };
    watch();
    // A body's own lines come and go (its error, its frame), and each is watched.
    const added = new MutationObserver(() => {
      watch();
      decide();
    });
    added.observe(body, { childList: true });
    return () => {
      observer.disconnect();
      added.disconnect();
    };
  }, [root, enabled, open]);
  return enabled && short;
}

/**
 * How much taller the card may still grow: its own cap, or the surface's
 * that holds it, less its height now. A cap given as a share of a parent
 * says nothing on its own, so only one in pixels counts.
 */
function growthRoom(card: HTMLElement): number {
  for (let at: HTMLElement | null = card; at && at !== document.body; at = at.parentElement) {
    const cap = getComputedStyle(at).maxHeight;
    if (cap.endsWith("px")) return Math.max(0, Number.parseFloat(cap) - at.offsetHeight);
  }
  return 0;
}

/** The height the middle's parts ask for: each line above the body, then the body's content and air. */
function middleNeeds(middle: HTMLElement, body: HTMLElement): number {
  let above = 0;
  for (const child of middle.children)
    if (child !== body) above += (child as HTMLElement).offsetHeight;
  const style = getComputedStyle(body);
  const air =
    Number.parseFloat(style.marginTop) +
    Number.parseFloat(style.paddingTop) +
    Number.parseFloat(style.paddingBottom);
  const first = body.firstElementChild as HTMLElement | null;
  const last = body.lastElementChild as HTMLElement | null;
  if (!first || !last) return above + air;
  // Offsets, not boxes: a body's entrance moves its frame with a transform.
  const content =
    last.offsetTop +
    last.offsetHeight +
    Number.parseFloat(getComputedStyle(last).marginBottom) -
    (first.offsetTop - Number.parseFloat(getComputedStyle(first).marginTop));
  return above + air + content;
}

/**
 * One file's row: a card's own list, and the task record's Files tab
 * (`TaskFilesView`). The same host button stays focused when Save becomes Open.
 */
export function CardFileStrip({
  file,
  saved,
  saving,
  busy,
  notice,
  onPress,
  onView,
}: {
  file: CardFile;
  saved?: SavedCardFiles["files"][number];
  saving: boolean;
  busy: boolean;
  notice?: string;
  onPress: () => void;
  /** View, on a file whose bytes said the viewer shows it: opens the file viewer. */
  onView?: (opener: HTMLElement) => void;
}) {
  const viewable = onView !== undefined && viewableKindOf(file) !== undefined;
  const detail =
    saved &&
    (saved.folder ? cardFileInFolderWords(saved.folder) : cardFileSavedWords(saved.savedAs));
  const origin = file.origin ? cardFileOriginWords(file.origin) : undefined;
  const said = [file.name, fileSizeWords(file.bytes), origin, detail].filter(Boolean).join(" · ");
  return (
    <div
      data-card-file={file.id}
      data-card-file-state={saving ? "saving" : saved ? "saved" : notice ? "refused" : "idle"}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "var(--space-3)",
        minWidth: 0,
        fontSize: "var(--text-xs)",
      }}
    >
      <MicroLabel style={{ flexShrink: 0 }}>{CARD_FILE_WORDS.label}</MicroLabel>
      <span
        data-card-file-line=""
        title={notice || said}
        style={{
          flex: 1,
          minWidth: 0,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          color: notice ? "var(--fg-2)" : "var(--fg-3)",
        }}
      >
        {notice || (
          <>
            <span style={{ fontFamily: "var(--font-mono)", color: "var(--fg-1)" }}>
              {file.name}
            </span>{" "}
            · {fileSizeWords(file.bytes)}
            {origin ? (
              <span data-card-file-origin={file.origin} style={{ color: "var(--fg-2)" }}>
                {` · ${origin}`}
              </span>
            ) : null}
            {detail ? ` · ${detail}` : null}
          </>
        )}
      </span>
      {viewable && (
        <Button
          variant="ghost"
          size="sm"
          style={{ flexShrink: 0 }}
          onClick={(event) => onView(event.currentTarget)}
        >
          {CARD_FILE_WORDS.view}
        </Button>
      )}
      <Button variant="secondary" size="sm" style={{ flexShrink: 0 }} off={busy} onClick={onPress}>
        {saving ? CARD_FILE_WORDS.saving : saved ? CARD_FILE_WORDS.open : CARD_FILE_WORDS.save}
      </Button>
    </div>
  );
}
