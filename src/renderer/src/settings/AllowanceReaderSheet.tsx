import type { AccountView } from "@shared/accounts";
import {
  ALLOWANCE_READER_COMMAND_MAX,
  type AllowanceReaderCheck,
  type AllowanceReaderFailure,
} from "@shared/allowanceReader";
import { currentLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { docsPage } from "@shared/sitePages";
import { useId, useState } from "react";
import { create } from "zustand";
import type { RowMenuItem } from "../design";
import { Button, Input } from "../design";
import { SettingError } from "./settingRows";

/**
 * The allowance reader sheet (docs/quota.md, "An allowance reader"): under
 * a Claude Code access row, the command that asks the person's hub how much
 * allowance is left. Check now runs it once; Save shows the whole command
 * and only the person's press on Run it and save sets it.
 *
 * Which row's sheet is open lives in a store, so the row's menu item and
 * the command search entry, which runs from anywhere, open the same sheet.
 */
export const useReaderSheet = create<{ open: string | null; draft?: string; fill: number }>(() => ({
  open: null,
  fill: 0,
}));

/**
 * Opens an account's sheet. `draft` fills its command field for review - a
 * crewmate's card's reader (docs/quota.md, "Offering a reader") - and saves
 * nothing: only Run it and save does. Each fill counts up, so a later card's
 * command replaces the draft of a sheet already open, even on its approve
 * view or after an edit.
 */
export function openReaderSheet(accountId: string, draft?: string): void {
  useReaderSheet.setState((state) => ({
    open: accountId,
    draft,
    fill: draft === undefined ? state.fill : state.fill + 1,
  }));
}

export function closeReaderSheet(): void {
  useReaderSheet.setState({ open: null, draft: undefined });
}

/** The docs site's section on the JSON a reader prints, in the person's language. */
export function readerFormatPage(language: string): string {
  return docsPage("subscriptions-and-quota", "claude-code-access-through-a-hub", language);
}

/** The selector a command search entry puts focus on once the sheet draws. */
export const READER_SHEET_FIELD = "[data-reader-command]";

/** The row's menu item; `off` dims it, saying why, while that computer cannot take it yet. */
export function readerItem(accountId: string, off?: string): RowMenuItem {
  return {
    id: "allowance-reader",
    label: m.settingsSubscriptionsMenuReader(),
    detail: off ?? m.settingsSubscriptionsMenuReaderDetail(),
    ...(off ? { disabled: true } : {}),
    onSelect: () => openReaderSheet(accountId),
  };
}

/** Whether a row offers a reader: Claude Code access, the allowance Infinitary cannot read itself. */
export function offersReader(account: Pick<AccountView, "access">): boolean {
  return account.access !== undefined;
}

const FAILURE_WORDS: Record<AllowanceReaderFailure, () => string> = {
  reader_failed: m.settingsSubscriptionsReaderFailed,
  reader_timeout: m.settingsSubscriptionsReaderTimeout,
  reader_unreadable: m.settingsSubscriptionsReaderUnreadable,
};

/** What Check now read, in the row's words: each window and what is left, or why nothing. */
export function checkWords(check: AllowanceReaderCheck): string[] {
  if (!check.ok) return [FAILURE_WORDS[check.reason]()];
  if (check.windows.length === 0) return [m.settingsReaderNoWindows()];
  return check.windows.map((window) =>
    window.percentRemaining === undefined
      ? window.label
      : m.settingsReaderWindow({
          label: window.label,
          percent: String(Math.round(window.percentRemaining)),
        }),
  );
}

export type ReaderSheetActions = {
  check: (command: string) => Promise<AllowanceReaderCheck>;
  save: (command: string | null) => Promise<unknown>;
};

export function AllowanceReaderSheet({
  account,
  actions,
  draft,
}: {
  account: Pick<AccountView, "id" | "allowanceReader">;
  actions: ReaderSheetActions;
  /** A command to review in place of the saved one; nothing saves it but Run it and save. */
  draft?: string;
}) {
  const [command, setCommand] = useState(draft ?? account.allowanceReader ?? "");
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<{ command: string; words: string[] } | null>(null);
  const [approving, setApproving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = command.trim();
  const fieldId = useId();

  const fail = (caught: unknown) =>
    setError(caught instanceof Error ? caught.message : m.settingsSaveFailed());

  const checkNow = () => {
    if (!trimmed || checking) return;
    setChecking(true);
    setError(null);
    actions.check(trimmed).then(
      (check) => {
        setChecked({ command: trimmed, words: checkWords(check) });
        setChecking(false);
      },
      (caught: unknown) => {
        fail(caught);
        setChecking(false);
      },
    );
  };

  const save = (value: string | null) => {
    setSaving(true);
    setError(null);
    actions.save(value).then(
      () => {
        setSaving(false);
        closeReaderSheet();
      },
      (caught: unknown) => {
        fail(caught);
        setSaving(false);
      },
    );
  };

  return (
    <section
      className="fm-subs-reader"
      data-reader-sheet={account.id}
      aria-label={m.settingsReaderTitle()}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        if (approving) setApproving(false);
        else closeReaderSheet();
      }}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)", fontWeight: 600 }}>
        {m.settingsReaderTitle()}
      </div>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {m.settingsReaderIntro()}
      </div>
      <div>
        <Button
          variant="secondary"
          size="sm"
          data-reader-format=""
          onClick={() =>
            void window.infinitary.app
              .openExternal(readerFormatPage(currentLanguage()))
              .catch(() => {})
          }
        >
          {m.settingsReaderFormat()}
        </Button>
      </div>
      {approving ? (
        <>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
            {m.settingsReaderApprove()}
          </div>
          <pre
            data-reader-approve=""
            style={{
              margin: 0,
              padding: "6px 8px",
              fontFamily: "var(--font-mono)",
              fontSize: "var(--text-xs)",
              color: "var(--fg-1)",
              background: "var(--bg-2)",
              border: "1px solid var(--line-1)",
              borderRadius: "var(--radius-s)",
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {trimmed}
          </pre>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              variant="primary"
              size="sm"
              autoFocus
              pending={saving}
              data-reader-action="approve"
              onClick={() => save(trimmed)}
            >
              {m.settingsReaderApproveSave()}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-reader-action="back"
              onClick={() => setApproving(false)}
            >
              {m.settingsReaderBack()}
            </Button>
          </div>
        </>
      ) : (
        <form
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed) setApproving(true);
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <label htmlFor={fieldId} style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>
              {m.settingsReaderCommand()}
            </label>
            <Input
              id={fieldId}
              data-reader-command={account.id}
              value={command}
              onChange={(event) => {
                setCommand(event.target.value);
                setChecked(null);
              }}
              maxLength={ALLOWANCE_READER_COMMAND_MAX}
              spellCheck={false}
              autoFocus
              style={{ fontFamily: "var(--font-mono)" }}
            />
          </div>
          {checked && checked.command === trimmed && (
            <div
              role="status"
              data-reader-check=""
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 2,
                fontFamily: "var(--font-mono)",
                fontSize: "var(--text-xs)",
                color: "var(--fg-2)",
              }}
            >
              {checked.words.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              variant="secondary"
              size="sm"
              data-reader-action="check"
              onClick={checkNow}
              disabled={!trimmed}
              pending={checking}
              pendingLabel={m.settingsReaderChecking()}
            >
              {m.settingsReaderCheck()}
            </Button>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              disabled={!trimmed}
              data-reader-action="save"
            >
              {m.settingsReaderSave()}
            </Button>
            {account.allowanceReader !== undefined && (
              <Button
                variant="danger"
                size="sm"
                pending={saving}
                data-reader-action="remove"
                onClick={() => save(null)}
              >
                {m.settingsReaderRemove()}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              data-reader-action="cancel"
              onClick={closeReaderSheet}
            >
              {m.settingsReaderCancel()}
            </Button>
          </div>
        </form>
      )}
      <SettingError error={error} surface="allowance-reader" />
    </section>
  );
}
