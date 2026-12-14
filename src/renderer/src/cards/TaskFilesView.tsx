import type { CardFile, SavedCardFiles, TaskFileRef } from "@shared/cardFiles";
import { taskFileKey } from "@shared/cardFiles";
import * as m from "@shared/i18n/messages.generated";
import type { FramePicture } from "@shared/plugins/bridge";
import {
  type TaskCardPicture,
  type TaskCardSound,
  type TaskFilesCard,
  type TaskFilesList,
  taskFilesOf,
} from "@shared/taskFiles";
import type { TaskDetail } from "@shared/tasks";
import { type ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { Button, MicroLabel } from "../design";
import { CardFileStrip, CardFilesCount, useCardFileSaves, useFileViewing } from "./CardFiles";
import { CardSound, soundClock } from "./CardSound";
import {
  CARD_FILE_WORDS,
  cardFileMissingWords,
  cardFileNotSavedWords,
  cardFileRevealedWords,
} from "./cardFileWords";
import type { HtmlCardBody } from "./PrototypeBody";
import { playCardSound, stopCardSound, useCardSound } from "./playingSound";
import { useStageRole } from "./SurfaceReveal";
import "./taskFiles.css";

type OnPicture = NonNullable<ComponentProps<typeof HtmlCardBody>["onPicture"]>;

/** One card's part of the list, under its link. */
type Group = {
  card: TaskFilesCard;
  files: CardFile[];
  pictures: { picture: TaskCardPicture; index: number }[];
  recordings: TaskFilesList["recordings"][number]["picture"][];
  sounds: TaskCardSound[];
};

/** The list by card, in the detail read's order of cards: newest first. */
function groupsOf(list: TaskFilesList, cards: readonly { id: string }[]): Group[] {
  const groups = new Map<string, Group>();
  const of = (card: TaskFilesCard) => {
    let group = groups.get(card.id);
    if (!group) {
      group = { card, files: [], pictures: [], recordings: [], sounds: [] };
      groups.set(card.id, group);
    }
    return group;
  };
  for (const { file, card } of list.files) of(card).files.push(file);
  list.pictures.forEach(({ picture, card }, index) => {
    of(card).pictures.push({ picture, index });
  });
  for (const { picture, card } of list.recordings) of(card).recordings.push(picture);
  for (const { sound, card } of list.sounds) of(card).sounds.push(sound);
  return cards.flatMap((card) => groups.get(card.id) ?? []);
}

const framePicture = ({ src, alt, width, height }: TaskCardPicture): FramePicture => ({
  src,
  alt,
  width,
  height,
});

/**
 * A task record's Files tab (docs/task-card-tabs.md, "The Files tab"; the
 * design skill's TaskRecord): every file, picture, demo recording and sound
 * clip the task's cards hold now, one group per card, newest card first,
 * each group under a link that opens its card as a Cards row does. Files
 * are a card's own rows with Save and Open, and Save all saves every listed
 * file into one new Downloads folder named for the task. Pictures and
 * recordings are thumbnails that open the picture viewer, whose arrows step
 * through every picture of the list; a recording plays there. A clip's
 * Listen plays it in a strip under its row, which stops when the view goes.
 * It reads only what the cards keep (`taskFilesOf`).
 */
export function TaskFilesView({
  detail,
  onOpenCard,
  onPicture,
}: {
  detail: TaskDetail;
  onOpenCard: (cardId: string) => void;
  onPicture: ComponentProps<typeof HtmlCardBody>["onPicture"];
}) {
  const list = useMemo(() => taskFilesOf(detail.cards), [detail.cards]);
  const groups = useMemo(() => groupsOf(list, detail.cards), [list, detail.cards]);
  // Save all marks each file it saved on its own card: each card's rows mount again, keyed by this, to read them.
  const [saves, setSaves] = useState(0);
  const soundKey = `task-files ${detail.id}`;
  const sound = useCardSound((s) => (s.sound?.cardId === soundKey ? s.sound : null));
  // A clip plays only while the record is at the front, as a card's does.
  const active = useStageRole() === "shown";
  useEffect(() => {
    if (!active) stopCardSound(soundKey);
    return () => stopCardSound(soundKey);
  }, [active, soundKey]);

  if (list.count === 0)
    return (
      <p data-task-files="" data-task-files-empty="" className="fm-task-files-none">
        {m.taskFilesNone()}
      </p>
    );
  const pictures = list.pictures.map(({ picture }) => framePicture(picture));
  const openPicture: OnPicture = (set, opener) => onPicture?.(set, opener, detail.title);
  return (
    <div data-task-files="" className="fm-task-files">
      {list.files.length > 1 && (
        <TaskFilesSaveAll
          taskId={detail.id}
          files={list.files.map(({ file, card }) => ({
            file,
            ref: { cardId: card.id, fileId: file.id },
          }))}
          folderName={detail.title}
          onSaved={() => setSaves((n) => n + 1)}
        />
      )}
      {groups.map((group) => (
        <section key={group.card.id} data-task-files-card={group.card.id} className="group">
          <button
            type="button"
            className="card-link"
            data-task-files-card-link={group.card.state}
            onClick={() => onOpenCard(group.card.id)}
          >
            {group.card.title}
          </button>
          {group.files.length > 0 && (
            <GroupFiles key={saves} card={group.card} files={group.files} />
          )}
          {group.pictures.length + group.recordings.length > 0 && (
            <div className="thumbs" data-task-files-thumbs="">
              {group.pictures.map(({ picture, index }) => (
                <button
                  key={picture.src}
                  type="button"
                  className="thumb"
                  data-task-files-picture={picture.src}
                  aria-label={m.taskFilesOpenPicture({ alt: picture.alt || group.card.title })}
                  onClick={(event) =>
                    openPicture({ index, pictures, cardId: group.card.id }, event.currentTarget)
                  }
                >
                  <img src={picture.src} alt="" draggable={false} />
                </button>
              ))}
              {group.recordings.map((poster) => (
                <button
                  key={poster.demo.src}
                  type="button"
                  className="thumb"
                  data-task-files-recording={poster.demo.src}
                  aria-label={m.taskFilesPlayRecording({
                    caption: poster.demo.caption || poster.alt || group.card.title,
                  })}
                  onClick={(event) =>
                    openPicture(
                      {
                        index: 0,
                        pictures: [framePicture(poster)],
                        cardId: group.card.id,
                        demo: {
                          src: poster.demo.src,
                          kind: poster.demo.kind,
                          caption: poster.demo.caption,
                          durationMs: poster.demo.durationMs,
                          sound: poster.demo.sound === true,
                          play: true,
                        },
                      },
                      event.currentTarget,
                    )
                  }
                >
                  <img src={poster.src} alt="" draggable={false} />
                  <span className="play" aria-hidden="true">
                    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                      <path d="M5 3.5v9l7.5-4.5z" fill="currentColor" />
                    </svg>
                  </span>
                  <span className="length" aria-hidden="true">
                    {soundClock(poster.demo.durationMs / 1000)}
                  </span>
                </button>
              ))}
            </div>
          )}
          {group.sounds.map((clip) => (
            <div key={clip.src} className="sound" data-task-files-sound={clip.src}>
              <div className="sound-row">
                <MicroLabel style={{ flexShrink: 0 }}>{m.cardSoundWord()}</MicroLabel>
                <span className="sound-line" title={clip.caption}>
                  {clip.caption ? <span className="caption">{clip.caption}</span> : null}
                  <span className="mono">{soundClock(clip.durationMs / 1000)}</span>
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  style={{ flexShrink: 0 }}
                  onClick={() => playCardSound(soundKey, clip)}
                >
                  {m.taskFilesListen()}
                </Button>
              </div>
              {sound?.src === clip.src && <CardSound key={sound.press} sound={sound} />}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** A card's listed files: its own rows, with what this computer saved of them. */
function GroupFiles({ card, files }: { card: TaskFilesCard; files: CardFile[] }) {
  const saves = useCardFileSaves(card.id, files, card.title);
  const { saved, pending, notices, busy, act } = saves;
  const viewing = useFileViewing(card.id, saves);
  return (
    <div className="files">
      {files.map((file) => {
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
      {viewing.viewer}
    </div>
  );
}

/**
 * Save all across the task's cards: every listed file into one new Downloads
 * folder, on a card's own counting row. Each file goes by its task key
 * (`taskFileKey`), which is also what a partly saved batch names.
 */
function TaskFilesSaveAll({
  taskId,
  files,
  folderName,
  onSaved,
}: {
  taskId: string;
  files: { file: CardFile; ref: TaskFileRef }[];
  folderName: string;
  onSaved: () => void;
}) {
  const keyed = files.map(({ file, ref }) => ({ ...file, id: taskFileKey(ref) }));
  // Each key is two ids joined by one line break, and neither id holds one,
  // so the joined keys name the list: the saved record is read again only
  // when the listed files change.
  const refsKey = keyed.map((file) => file.id).join("\n");
  const refsNow = useRef(files);
  refsNow.current = files;
  const refs = useMemo(() => (refsKey ? refsNow.current.map(({ ref }) => ref) : []), [refsKey]);
  const [batch, setBatch] = useState<SavedCardFiles["batch"] | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let live = true;
    window.infinitary.cards.savedTaskFiles(taskId, refs).then(
      (snapshot) => live && setBatch(snapshot.batch),
      () => live && setBatch(null),
    );
    return () => {
      live = false;
    };
  }, [taskId, refs]);
  const press = async () => {
    const api = window.infinitary.cards;
    setSaving(!batch);
    setNotice("");
    try {
      if (batch) {
        const result = await api.openTaskFolder(taskId);
        if (result === "missing") {
          setBatch((await api.savedTaskFiles(taskId, refs)).batch);
          setNotice(cardFileMissingWords(batch.savedAs));
        } else if (result === "revealed") setNotice(cardFileRevealedWords(batch.savedAs));
        else if (result === "failed") setNotice(CARD_FILE_WORDS.openFailed);
      } else {
        await api.saveTaskFiles(taskId, refs, folderName);
        setBatch((await api.savedTaskFiles(taskId, refs)).batch);
        onSaved();
      }
    } catch (error) {
      setNotice(
        error instanceof Error && error.message ? error.message : cardFileNotSavedWords(folderName),
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <div data-task-files-save-all="">
      <CardFilesCount
        files={keyed}
        hidden={0}
        named={false}
        open
        saved={batch ?? undefined}
        saving={saving}
        busy={batch === undefined || saving}
        notice={notice}
        onPress={() => void press()}
      />
    </div>
  );
}
