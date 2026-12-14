import * as m from "@shared/i18n/messages.generated";
import type { Slot } from "@shared/modelSlots";
import type { ModelSwitchView, SwitchMiss, SwitchOptions } from "@shared/modelSwitch";
import { useCallback, useRef, useState } from "react";
import { type CascadeItem, MenuCascade } from "../design/core/MenuCascade";
import type { RowMenuItem } from "../design/core/MenuPanel";
import { SlotBadge, SlotBars, slotWords } from "../design/quota/SlotBadge";

/** Why a model cannot take the task now, in the menu's words. */
const MISS_WORDS: Record<SwitchMiss, () => string> = {
  provider: () => m.recordModelMenuMissProvider(),
  unserved: () => m.recordModelMenuMissUnserved(),
  kept: () => m.recordModelMenuMissKept(),
  unplaced: () => m.recordModelMenuMissUnplaced(),
  spent: () => m.recordModelMenuMissSpent(),
  pictures: () => m.recordModelMenuMissPictures(),
  context: () => m.recordModelMenuMissContext(),
};

export type ModelPick = { model: string } | { level: Slot };

/**
 * The menu's items from what the host listed (`inf:task:switch-options`):
 * one row per Difficulty level, its badge's bars beside its word and a
 * check on the level chosen, each opening Auto, which names the app's pick
 * there now, then each model placed there, the running one tagged Running,
 * a check on the one chosen and a dim one saying why it cannot take the
 * task. `tier` is the level the task runs at, which a choice that names no
 * level means.
 */
export function modelMenuItems(
  options: Extract<SwitchOptions, { ok: true }>,
  tier: Slot | null,
  pick: (to: ModelPick) => void,
): CascadeItem[] {
  const level = options.chosen.level ?? tier;
  const named = options.chosen.model;
  return options.levels.map((each) => {
    const here = level === each.level;
    const models: RowMenuItem[] = each.models.map((model) => {
      const chosen = here && named === model.key;
      return {
        id: `model:${each.level}:${model.key}`,
        label: model.name,
        chosen,
        trailing: (
          <span
            data-menu-model-tag={options.running === model.key ? "running" : "provider"}
            style={{
              fontSize: "var(--text-xs)",
              color: options.running === model.key ? "var(--accent)" : "var(--fg-3)",
            }}
          >
            {options.running === model.key ? m.recordModelMenuRunning() : model.provider}
          </span>
        ),
        ...(model.miss ? { disabled: true, detail: MISS_WORDS[model.miss]() } : {}),
        // The task's current choice changes nothing: its pick only closes the menu.
        ...(chosen ? {} : { onSelect: () => pick({ model: model.key }) }),
      };
    });
    return {
      id: `level:${each.level}`,
      label: slotWords(each.level),
      leading: <SlotBars slot={each.level} />,
      chosen: here,
      submenu: {
        label: m.recordModelMenuLevel({ level: slotWords(each.level) }),
        items: [
          {
            id: `auto:${each.level}`,
            label: m.recordModelMenuAuto(),
            chosen: here && named === undefined,
            ...(each.auto
              ? { detail: m.recordModelMenuAutoPick({ model: each.auto.name }) }
              : { disabled: true, detail: m.recordModelMenuAutoNone() }),
            ...(here && named === undefined ? {} : { onSelect: () => pick({ level: each.level }) }),
          },
          ...(models.length > 0 ? [{ separator: true as const }, ...models] : []),
        ],
      },
    };
  });
}

/**
 * The record's Model value (docs/task-record.md, "The model menu"): the
 * model the task runs on, or while a switch waits the running model, dim,
 * an arrow and the pick. For started work that may switch it is a button
 * that opens the model menu, and `task.switch-model` presses it; a pick asks
 * the host's switch as the captain, which waits for a running turn to end.
 */
export function RecordModelValue({
  taskId,
  model,
  tier,
  modelSwitch,
  switchable,
}: {
  taskId: string;
  model: string;
  tier: Slot | null;
  modelSwitch: ModelSwitchView | undefined;
  switchable: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<SwitchOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useRef(0);

  const show = useCallback(() => {
    setOpen(true);
    setError(null);
    setOptions(null);
    const ask = ++read.current;
    window.infinitary.task
      .switchOptions(taskId)
      .then((answer) => {
        if (read.current === ask) setOptions(answer);
      })
      .catch((caught: unknown) => {
        if (read.current === ask)
          setOptions({
            ok: false,
            text: caught instanceof Error ? caught.message : String(caught),
          });
      });
  }, [taskId]);

  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);

  const pick = (to: ModelPick) => {
    window.infinitary.task
      .switchModel(taskId, to)
      .then((answer) => {
        if (!answer.ok) setError(answer.text);
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : String(caught));
      });
  };

  const waiting = modelSwitch?.state === "waiting";
  const to = modelSwitch?.to ?? m.crewmateModelSwitchAnother();
  const words = !modelSwitch ? (
    <span data-task-fact="model" title={model}>
      {model}
    </span>
  ) : waiting ? (
    <span
      data-task-fact="model"
      data-record-model-switch="waiting"
      title={`${modelSwitch.running} → ${to}`}
    >
      <span style={{ color: "var(--fg-3)" }}>{modelSwitch.running}</span>
      <span aria-hidden="true" style={{ color: "var(--fg-3)", margin: "0 var(--space-1)" }}>
        →
      </span>
      {to}
    </span>
  ) : (
    <span data-task-fact="model" data-record-model-switch="switching" title={to}>
      {to}
    </span>
  );
  const label = !modelSwitch
    ? m.recordModelMenuTrigger({ model })
    : waiting
      ? m.recordModelMenuTriggerWaiting({ running: modelSwitch.running, to })
      : m.recordModelMenuTriggerSwitching({ to });

  if (!switchable) return words;

  const items: CascadeItem[] =
    options === null
      ? [{ id: "reading", label: m.recordModelMenuReading(), disabled: true }]
      : options.ok
        ? modelMenuItems(options, tier, pick)
        : [
            {
              id: "unread",
              label: m.recordModelMenuUnread(),
              detail: options.text,
              disabled: true,
            },
          ];

  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
      <button
        ref={trigger}
        type="button"
        className="model-menu"
        data-record-model-menu=""
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            show();
          }
        }}
      >
        {words}
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ flexShrink: 0, color: "var(--fg-3)" }}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <MenuCascade
        open={open}
        label={m.recordModelMenuLabel()}
        items={items}
        trigger={trigger}
        onClose={close}
      />
      {error && (
        <span
          role="alert"
          data-record-model-menu-error=""
          style={{
            color: "var(--danger)",
            fontSize: "var(--text-xs)",
            whiteSpace: "normal",
            maxWidth: 320,
          }}
        >
          {error}
        </span>
      )}
    </span>
  );
}

/**
 * The record's Difficulty value while a switch waits for a level other than
 * the one the task runs at: the running level's badge, dim, an arrow and the
 * level it goes to; while the switch runs, the level it goes to.
 */
export function RecordTierValue({
  tier,
  modelSwitch,
}: {
  tier: Slot;
  modelSwitch: ModelSwitchView | undefined;
}) {
  const level = modelSwitch?.level;
  if (!modelSwitch || !level || level === tier) return <SlotBadge slot={tier} />;
  if (modelSwitch.state === "switching") return <SlotBadge slot={level} />;
  return (
    <span
      data-record-tier-switch=""
      role="img"
      aria-label={m.recordModelMenuTierWaiting({ running: slotWords(tier), to: slotWords(level) })}
      style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-1)" }}
    >
      <SlotBadge slot={tier} style={{ opacity: 0.5 }} />
      <span aria-hidden="true" style={{ color: "var(--fg-3)" }}>
        →
      </span>
      <SlotBadge slot={level} />
    </span>
  );
}
