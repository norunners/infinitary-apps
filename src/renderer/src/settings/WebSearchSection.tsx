import * as m from "@shared/i18n/messages.generated";
import {
  isSearchService,
  type SearchService,
  WEB_SEARCH_SOURCE_NAMES,
  type WebSearchAddProblem,
  type WebSearchRow,
  type WebSearchView,
} from "@shared/webSearch";
import { useEffect, useId, useState } from "react";
import { Button, SecretField, Switch } from "../design";
import {
  ROW_GAP,
  SECTION_GAP,
  SETTINGS_QUIET_TEXT,
  SectionLabel,
  SettingError,
  SettingRow,
} from "./settingRows";
import { useFocusAfter } from "./UsageConnectionRow";
import "./usageConnection.css";
import { useDeviceSignIns } from "./useDeviceSignIns";
import { useSettingSave } from "./useSettingSave";

/** Each row's name, what it spends and where its queries go. */
const ROW_WORDS: Record<
  WebSearchRow,
  { name: () => string; uses: () => string; where: () => string }
> = {
  codex: {
    // i18n-exempt: a product's own name
    name: () => "Codex",
    uses: () => m.settingsWebSearchCodexUses(),
    where: () => m.settingsWebSearchCodexWhere(),
  },
  claude: {
    // i18n-exempt: a product's own name
    name: () => "Claude",
    uses: () => m.settingsWebSearchClaudeUses(),
    where: () => m.settingsWebSearchClaudeWhere(),
  },
  brave: {
    name: () => WEB_SEARCH_SOURCE_NAMES.brave,
    uses: () => m.settingsWebSearchKeyUses(),
    where: () => m.settingsWebSearchBraveWhere(),
  },
  "exa-key": {
    name: () => WEB_SEARCH_SOURCE_NAMES["exa-key"],
    uses: () => m.settingsWebSearchKeyUses(),
    where: () => m.settingsWebSearchExaKeyWhere(),
  },
  exa: {
    name: () => m.settingsWebSearchExaName(),
    uses: () => m.settingsWebSearchExaUses(),
    where: () => m.settingsWebSearchExaWhere(),
  },
};

/** What each service's add button says. */
const ADD_WORDS: Record<SearchService, () => string> = {
  brave: () => WEB_SEARCH_SOURCE_NAMES.brave,
  "exa-key": () => m.settingsWebSearchAddExaKey(),
};

const PROBLEM_WORDS: Record<WebSearchAddProblem, () => string> = {
  empty: m.settingsWebSearchProblemEmpty,
  "no-secrets": m.settingsWebSearchProblemNoSecrets,
  "secrets-locked": m.settingsWebSearchProblemSecretsLocked,
};

const LIST = "[data-web-search-list]";

/**
 * The Web search list (docs/web-search.md): the sources crewmates search
 * with instead of opening a browser, each with a switch. A plan row shows
 * only while its plan is connected here or on a computer that runs work; Exa
 * Free always shows, last. The list is read again whenever those accounts
 * change (`accountsKey` here, `thereKey` on the computers). Saves queue in
 * order, so the switch stays enabled and keeps keyboard focus. A service the
 * person adds takes a key, kept in Secrets (docs/web-search.md, "Services you
 * add"); its Remove asks on its row.
 */
export function WebSearchSection({ accountsKey }: { accountsKey: string }) {
  const save = useSettingSave(() => window.infinitary.settings.getWebSearch());
  const thereKey = useDeviceSignIns()
    .flatMap((device) => device.signIns?.accounts ?? [])
    .map((account) => `${account.providerId}:${account.id}:${account.enabled ? 1 : 0}`)
    .join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the keys are the reason to read again
  useEffect(() => {
    void save.refresh();
  }, [save.refresh, accountsKey, thereKey]);
  const rows = save.value?.rows ?? [];
  const addable = save.value?.addable ?? [];
  const [armed, setArmed] = useState<SearchService | null>(null);
  const [adding, setAdding] = useState<SearchService | null>(null);
  const focusAfter = useFocusAfter(() => document.querySelector(LIST), [save.value, armed, adding]);
  const removed = (service: SearchService) => {
    void save
      .save(() =>
        window.infinitary.settings.removeWebSearchService(service).catch(() => {
          throw new Error(m.settingsWebSearchSaveFailed());
        }),
      )
      .then((done) => {
        setArmed(null);
        // The next service's Remove, or the add button the removal brought back.
        if (done) focusAfter(`[data-web-search-add="${service}"]`);
      });
  };
  return (
    // A section of its own between Models and the rows under it: the board
    // spaces its blocks by a row's gap, so the rest of a section's gap is added here.
    <section
      data-web-search-list=""
      style={{
        display: "flex",
        flexDirection: "column",
        marginBlock: `calc(${SECTION_GAP} - ${ROW_GAP})`,
      }}
    >
      <SectionLabel>{m.settingsWebSearchHeading()}</SectionLabel>
      <p
        style={{
          margin: 0,
          marginBottom: ROW_GAP,
          fontSize: "var(--text-sm)",
          color: SETTINGS_QUIET_TEXT,
        }}
      >
        {m.settingsWebSearchIntro()}
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}>
        {rows.map((row, index) => {
          const words = ROW_WORDS[row.id];
          const name = words.name();
          return (
            <SettingRow
              key={row.id}
              id={`web-search-${row.id}`}
              // One error line, under the last row, so a failed save shows once.
              error={index === rows.length - 1 ? save.error : null}
              title={name}
              description={`${words.uses()} · ${words.where()}`}
              detail={
                isSearchService(row.id) ? (
                  <ServiceDetail
                    service={row.id}
                    refused={row.refused === true}
                    armed={armed === row.id}
                    onRemove={() => removed(row.id as SearchService)}
                    onKeep={() => {
                      setArmed(null);
                      focusAfter(`[data-web-search-remove="${row.id}"]`);
                    }}
                  />
                ) : undefined
              }
              control={
                <div className="fm-usage-conn-acts">
                  {isSearchService(row.id) && armed !== row.id ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      data-web-search-remove={row.id}
                      aria-label={m.settingsWebSearchRemoveService({ service: name })}
                      onClick={() => {
                        setArmed(row.id as SearchService);
                        focusAfter(`[data-web-search-confirm="${row.id}"]`);
                      }}
                    >
                      {m.settingsWebSearchRemove()}
                    </Button>
                  ) : null}
                  <Switch
                    aria-label={m.settingsWebSearchAllow({ source: name })}
                    checked={row.allowed}
                    onChange={(allowed) =>
                      void save.save(() =>
                        window.infinitary.settings.setWebSearch(row.id, allowed).catch(() => {
                          throw new Error(m.settingsWebSearchSaveFailed());
                        }),
                      )
                    }
                  />
                </div>
              }
            />
          );
        })}
      </div>
      {addable.length > 0 || adding ? (
        <div data-web-search-add-area="" style={{ marginTop: "var(--space-3)" }}>
          <div
            style={{
              fontSize: "var(--text-sm)",
              color: SETTINGS_QUIET_TEXT,
              marginBottom: "var(--space-2)",
            }}
          >
            {m.settingsWebSearchAddHeading()}
          </div>
          {adding ? (
            <AddServiceForm
              service={adding}
              onClose={() => {
                const service = adding;
                setAdding(null);
                focusAfter(`[data-web-search-add="${service}"]`);
              }}
              onAdded={(view) => {
                const service = adding;
                save.apply(view);
                setAdding(null);
                focusAfter(`[data-web-search-remove="${service}"]`);
              }}
            />
          ) : (
            <div className="fm-usage-conn-acts">
              {addable.map((service) => (
                <Button
                  key={service}
                  variant="secondary"
                  size="sm"
                  data-web-search-add={service}
                  onClick={() => {
                    setArmed(null);
                    setAdding(service);
                  }}
                >
                  {`+ ${ADD_WORDS[service]()}`}
                </Button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** An added service's row detail: its refused key, or the question its Remove asks. */
function ServiceDetail({
  service,
  refused,
  armed,
  onRemove,
  onKeep,
}: {
  service: SearchService;
  refused: boolean;
  armed: boolean;
  onRemove: () => void;
  onKeep: () => void;
}) {
  const name = WEB_SEARCH_SOURCE_NAMES[service];
  if (!refused && !armed) return null;
  return (
    <>
      {refused ? (
        <div
          data-web-search-refused={service}
          style={{ marginTop: "var(--space-1)", fontSize: "var(--text-sm)", color: "var(--warn)" }}
        >
          {m.settingsWebSearchRefused({ service: name })}
        </div>
      ) : null}
      {armed ? (
        <div className="fm-usage-conn-remove">
          <p>{m.settingsWebSearchRemoveWarning({ service: name })}</p>
          <div className="fm-usage-conn-acts">
            <Button
              variant="secondary"
              size="sm"
              data-web-search-confirm={service}
              onClick={onRemove}
            >
              {m.settingsWebSearchRemoveConfirm()}
            </Button>
            <Button variant="ghost" size="sm" onClick={onKeep}>
              {m.settingsWebSearchKeep()}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * The key for a service being added, in a hidden field with no reveal: the
 * window sends it once, to be kept in Secrets, and never reads it back.
 * Escape cancels.
 */
function AddServiceForm({
  service,
  onClose,
  onAdded,
}: {
  service: SearchService;
  onClose: () => void;
  onAdded: (view: WebSearchView) => void;
}) {
  const id = useId();
  const name = WEB_SEARCH_SOURCE_NAMES[service];
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const add = () => {
    setSaving(true);
    setProblem(null);
    void window.infinitary.settings
      .addWebSearchService(service, key)
      .then((added) => {
        if (added.added) onAdded(added.view);
        else setProblem(PROBLEM_WORDS[added.problem]());
      })
      .catch(() => setProblem(m.settingsWebSearchAddFailed()))
      .finally(() => setSaving(false));
  };
  return (
    <form
      className="fm-usage-conn-form"
      data-web-search-form={service}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // The settings window closes on Escape too; here it only closes the form.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="fm-usage-conn-field">
        <label htmlFor={`${id}-key`}>{m.settingsWebSearchKeyField({ service: name })}</label>
        <SecretField
          id={`${id}-key`}
          value={key}
          onValue={setKey}
          autoFocus
          spellCheck={false}
          autoComplete="off"
        />
        <span className="fm-usage-conn-hint">{m.settingsWebSearchKeyHint({ service: name })}</span>
      </div>
      <SettingError error={problem} surface="web-search-add" />
      <div className="fm-usage-conn-acts">
        <Button type="submit" variant="primary" size="sm" disabled={saving || !key.trim()}>
          {m.settingsWebSearchAdd()}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {m.settingsWebSearchCancel()}
        </Button>
      </div>
    </form>
  );
}
