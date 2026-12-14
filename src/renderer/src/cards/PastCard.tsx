import { markNumbers, placeKey } from "@shared/cardNotes";
import { anythingElseOf, type CardWidth, cardModelWords, type PastCard } from "@shared/cards";
import { formatDateTime, formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { wordedCardText } from "@shared/i18n/said";
import { pastCardEndingWords } from "@shared/pastCard";
import type { FramePicture } from "@shared/plugins/bridge";
import { wordedTitle } from "@shared/welcome";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, MicroLabel } from "../design";
import { useCardFindField } from "../design/cards/CardFind";
import { CardCorner } from "../design/cards/CardSize";
import { ResponseCard } from "../design/cards/ResponseCard";
import { RiskChart, riskBodyInset, riskChartBox } from "../design/cards/RiskChart";
import { RISK_CHART_GAP } from "../design/cards/riskRadar";
import { ModelChip } from "../design/core/ModelChip";
import { useCutWords } from "../design/core/overflowTitle";
import { TaskPriorityMark } from "../design/core/TaskPriorityMark";
import { NoteAnchor } from "./AnnotationControls";
import { afterMergeParts } from "./afterMergeStrip";
import { CardFiles } from "./CardFiles";
import { CardRefusedLink } from "./CardRefusedLink";
import { MessageList } from "./CardThread";
import { pastReadingPlaceId, useCardReadingPlace } from "./cardReadingPlace";
import { useCardTask } from "./cardTask";
import { footerGroups } from "./footerGroups";
import { HtmlCardBody } from "./PrototypeBody";
import { SentFileRow, SentPictureRow } from "./SentRows";
import { KeyedText } from "./TaskKey";

/** A past card read once when its entry comes to the front; null while it loads. */
export type PastRead =
  | { state: "loading" }
  | { state: "unreadable" }
  | { state: "ready"; card: PastCard };

/** Reads one closed card as the captain last saw it. Pure read; nothing is written. */
export function usePastCard(cardId: string | undefined): PastRead | null {
  const [read, setRead] = useState<{ cardId: string; value: PastRead } | null>(null);
  useEffect(() => {
    if (!cardId) return;
    let live = true;
    window.infinitary.cards
      .past(cardId)
      .then((card) => {
        if (live)
          setRead({ cardId, value: card ? { state: "ready", card } : { state: "unreadable" } });
      })
      .catch(() => {
        if (live) setRead({ cardId, value: { state: "unreadable" } });
      });
    return () => {
      live = false;
    };
  }, [cardId]);
  if (!cardId) return null;
  return read?.cardId === cardId ? read.value : { state: "loading" };
}

const microText: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: "var(--text-xs)",
  color: "var(--fg-3)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  minWidth: 0,
};

/** The strip's time, absolute: "2 Oct, 18:14". */
export function pastTime(at: number): string {
  return formatDateTime(at, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

const noop = () => {};
const noAction = () => Promise.resolve();

/** Only holds the task board index when a past card actually carries files. */
function PastCardFiles({ past }: { past: PastCard }) {
  const found = useCardTask(past);
  if (!past.files?.length) return null;
  return (
    <CardFiles
      cardId={past.id}
      files={past.files}
      // Save all's new Downloads folder is named for the task, or the card when no task is read yet.
      folderName={found?.title ?? past.title}
    />
  );
}

/**
 * The priority mark of the task a past card was about, before its key in the
 * strip, while that task is still open or active.
 */
function PastCardPriority({ past }: { past: PastCard }) {
  const task = useCardTask(past);
  return task ? <TaskPriorityMark task={task} focusable /> : null;
}

/**
 * The card column of a past card (design skill, "Past card"): the PAST strip,
 * the title, the version the captain last saw with its submitted answers
 * filled in and every control disabled, its latest version's files for the
 * captain (`CardFiles`), and the actions it offered, shown but never
 * clickable. Nothing here calls the card service, the effect dispatcher or
 * the task record: a past card has no way to write.
 */
export function PastCardColumn({
  past,
  theme,
  width,
  size,
  maximized = false,
  surface = true,
  onDrawn,
  onInteraction,
  onPicture,
  onDraft,
}: {
  past: PastCard;
  theme: "dark" | "light";
  width: number | string;
  size: CardWidth;
  /** The card is maximized, told to its body's document with its size. */
  maximized?: boolean;
  surface?: boolean;
  onDrawn?: () => void;
  onInteraction?: () => void;
  onPicture?: React.ComponentProps<typeof HtmlCardBody>["onPicture"];
  /**
   * A starter in the body was pressed (`data-inf-draft`): its words start the
   * captain's message, which reaches the first mate with this card as context
   * (design skill, "Past card"). It writes nothing to the card.
   */
  onDraft?: (text: string) => void;
}) {
  // Read once per entry: the form's draft is the saved answers, not the live store's.
  const form = useMemo(
    () => ({
      fill: () => past.answers,
      onAnswers: noop,
      readOnly: true as const,
    }),
    [past.answers],
  );
  // The chosen button reads as the card's buttons do, in the view's language
  // when the card saved the fact it was worded from (`wordedCardText`).
  const { label } = past.ending;
  const ending = label ? { ...past.ending, label: wordedCardText(label, past.body) } : past.ending;
  const strip = [past.taskKey, pastCardEndingWords({ ...past, ending }), pastTime(past.ending.at)]
    .filter(Boolean)
    .join(" · ");
  const endingCut = useCutWords(strip);
  // The find field stands where the ending's line was while it is open.
  const findField = useCardFindField();
  // The risk chart the card showed, at the title's top right as it stood
  // (docs/card-authoring.md "The risk chart").
  const asideRef = useRef<HTMLDivElement>(null);
  const risk = past.risk;
  const sentWords = anythingElseOf(past.answers);
  const carried = past.carried;
  const bodyRef = useCardReadingPlace(pastReadingPlaceId(past.id));
  const [refusedState, setRefusedState] = useState<{ pastId: string; href: string } | null>(null);
  const refusedLink = refusedState?.pastId === past.id ? refusedState.href : null;
  const noteRefusedLink = (href: string) => setRefusedState({ pastId: past.id, href });
  const clearRefusedLink = () => setRefusedState(null);
  // A card the app wrote itself is titled in the window's language (docs/i18n.md).
  const shownTitle = wordedTitle(past.title, past.body);
  const writer = past.author === "firstmate" ? cardModelWords(past) : undefined;
  return (
    <ResponseCard
      bodyRef={bodyRef}
      title={shownTitle}
      width={width}
      surface={surface}
      chrome={
        <>
          <div
            data-past-strip=""
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "12px 10px 0 16px",
              flexShrink: 0,
              minWidth: 0,
            }}
          >
            <span
              data-past-mark=""
              style={{
                ...microText,
                color: "var(--accent)",
                textTransform: "uppercase",
                flexShrink: 0,
              }}
            >
              {m.cardPastMark()}
            </span>
            {!findField && past.taskKey && <PastCardPriority past={past} />}
            {findField ?? (
              <span data-past-ending="" {...endingCut} style={{ ...microText, flex: 1 }}>
                {strip}
              </span>
            )}
            <CardCorner style={{ marginInlineStart: "auto" }} />
          </div>
          {writer && (
            <div style={{ padding: "var(--space-2) var(--space-4) 0" }}>
              <ModelChip label={writer} />
            </div>
          )}
          <div
            data-past-title=""
            style={{
              position: risk ? "relative" : undefined,
              padding: risk
                ? `8px calc(16px + ${riskChartBox().width}px + var(--space-4)) 0 16px`
                : "8px 16px 0",
              fontSize: "var(--text-lg)",
              fontWeight: 500,
              letterSpacing: "var(--tracking-display)",
              color: "var(--fg-1)",
              lineHeight: "var(--leading-tight)",
            }}
          >
            {risk ? (
              <span>
                <KeyedText text={shownTitle} />
              </span>
            ) : (
              <KeyedText text={shownTitle} />
            )}
            {risk && (
              <div
                ref={asideRef}
                data-card-aside=""
                style={{ position: "absolute", top: 8, insetInlineEnd: 16, zIndex: 1 }}
              >
                <RiskChart risk={risk} />
              </div>
            )}
          </div>
        </>
      }
      attachment={
        refusedLink !== null || past.files?.length ? (
          <>
            {refusedLink !== null && (
              <CardRefusedLink href={refusedLink} onDismiss={clearRefusedLink} />
            )}
            {past.files?.length ? <PastCardFiles past={past} /> : null}
          </>
        ) : undefined
      }
      // What the card's field sent with the choice under the buttons (INF-924): its words in one
      // quiet line, its notes as a sent reply draws them, its pictures small, or by name
      // when the home kept no link to them, and its text files as rows (`choice-attachments`);
      // nothing when it sent nothing.
      footer={
        sentWords !== undefined || carried ? (
          <div data-past-card-sent="" style={{ minWidth: 0 }}>
            <p
              data-past-card-words=""
              style={{
                margin: 0,
                fontSize: "var(--text-sm)",
                lineHeight: "var(--leading-body)",
                color: "var(--fg-3)",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
              }}
            >
              {sentWords !== undefined
                ? `${m.cardPastSentLead()} ${sentWords}`
                : m.cardPastSentLead()}
            </p>
            {carried?.notes?.map((note, at) => (
              <div
                key={JSON.stringify([note.key, note.start, note.span, placeKey(note.place)])}
                className="inf-sent-note"
                data-past-card-note=""
              >
                <NoteAnchor
                  cardId={past.id}
                  note={note}
                  mark={markNumbers(carried.notes ?? [])[at]}
                />
                <span>{note.comment || m.cardThreadNoComment()}</span>
              </div>
            ))}
            {carried?.sent ? (
              <SentPictureRow sent={carried.sent} />
            ) : carried?.pictures?.length ? (
              <p
                data-past-card-pictures=""
                style={{
                  margin: 0,
                  fontSize: "var(--text-sm)",
                  color: "var(--fg-3)",
                  overflowWrap: "anywhere",
                }}
              >
                {m.cardPastPictures({
                  count: carried.pictures.length,
                  names: formatList(carried.pictures),
                })}
              </p>
            ) : null}
            {carried?.files?.length ? <SentFileRow files={carried.files} /> : null}
          </div>
        ) : undefined
      }
      actions={
        past.actions.length > 0
          ? footerGroups(past.actions).map((group) => (
              <div
                key={group.key}
                style={{ display: "flex", gap: "var(--space-2)", flexWrap: "nowrap", minWidth: 0 }}
              >
                {group.actions.map((action) => {
                  const chosen = past.ending.how === "chose" && past.ending.actionId === action.id;
                  return (
                    <Button
                      key={action.id}
                      variant="secondary"
                      disabled
                      data-past-action={action.id}
                      data-past-chosen={chosen ? "" : undefined}
                      style={{
                        minWidth: 0,
                        maxWidth: "100%",
                        flexShrink: 1,
                        whiteSpace: "normal",
                        overflowWrap: "anywhere",
                        opacity: 1,
                        color: chosen ? "var(--fg-1)" : "var(--fg-3)",
                        borderColor: chosen ? "var(--accent)" : "var(--line-1)",
                      }}
                    >
                      {chosen
                        ? `✓ ${wordedCardText(action.label, past.body)}`
                        : wordedCardText(action.label, past.body)}
                    </Button>
                  );
                })}
              </div>
            ))
          : undefined
      }
    >
      <div data-past-card={past.id}>
        <HtmlCardBody
          body={past.body}
          {...afterMergeParts(past)}
          theme={theme}
          title={past.title}
          // Nothing a past body raises is declared, so the bridge refuses it.
          declaredActionIds={[]}
          width={size}
          maximized={maximized}
          {...(risk
            ? { inset: { from: asideRef, until: riskBodyInset(), gap: RISK_CHART_GAP } }
            : {})}
          onAction={noAction}
          onRefusedLink={noteRefusedLink}
          onOpenedLink={clearRefusedLink}
          onPicture={
            onPicture as
              | ((
                  set: { index: number; pictures: FramePicture[] },
                  opener: HTMLElement | null,
                ) => void)
              | undefined
          }
          {...(onDraft ? { onDraft } : {})}
          form={form}
          onDrawn={onDrawn}
          onInteraction={onInteraction}
        />
      </div>
    </ResponseCard>
  );
}

/**
 * The past card's thread beside it: its own micro-label head and the
 * messages, with no reply row and no close (design skill, "Past card").
 */
export function PastThreadColumn({ past, width }: { past: PastCard; width: number }) {
  return (
    <div
      data-card-thread={past.id}
      data-past-thread=""
      style={{
        boxSizing: "border-box",
        width,
        flex: "0 0 auto",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        borderInlineStart: "1px solid var(--line-2)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          minHeight: 28,
          padding: "14px 8px 8px 16px",
        }}
      >
        <MicroLabel>{m.cardThreadLabel()}</MicroLabel>
      </div>
      <MessageList messages={past.messages} />
    </div>
  );
}

/** A past card that could not be read, with Hide: the entry never traps the stage. */
export function PastCardUnreadable({
  width,
  loading,
  onDrawn,
}: {
  width: number | string;
  loading: boolean;
  /** The read settled as unreadable: this line is the entry's whole drawing. */
  onDrawn?: () => void;
}) {
  useLayoutEffect(() => {
    if (!loading) onDrawn?.();
  }, [loading, onDrawn]);
  return (
    <ResponseCard
      title={loading ? "" : m.cardPastUnreadable()}
      meta={m.cardPastMeta()}
      width={width}
      minHeight={120}
    >
      <div aria-busy={loading || undefined} style={{ minHeight: "var(--space-7)" }} />
    </ResponseCard>
  );
}
