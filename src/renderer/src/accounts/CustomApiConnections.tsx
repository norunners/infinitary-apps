import type { AccountView } from "@shared/accounts";
import { CUSTOM_READS_PICTURES, CUSTOM_TOKEN_FAILURE, type CustomApiView } from "@shared/customApi";
import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { Badge, Button, StatusDot } from "../design";
import { BudgetLine, BudgetSheet, openBudgetSheet, useBudgetSheet } from "../settings/BudgetSheet";
import { SpendLine } from "./AccountSpend";
import { CustomAllowance, CustomReaderTag } from "./CustomAllowance";
import { CustomReasoningStatus } from "./CustomReasoningStatus";
import { CUSTOM_EXCEPTION_WORDS } from "./customApiFailures";
import {
  choicesForUseOn,
  type UseOnOffer,
  UseOnPanel,
  UseOnTag,
  useUseOnProjects,
} from "./UseOnPanel";
import "./customApi.css";
import { type AccountBudget, budgetCounts } from "@shared/budget";
import {
  type CustomApiFileView,
  type CustomHomeConnection,
  customHomeDefinition,
} from "@shared/customApiFile";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { type DeviceSignIns, signInPlace, wordedPlace } from "@shared/signIns";
import { useFirstMatePlace } from "../devices/useFirstMatePlace";
import { closeReaderSheet, useReaderSheet } from "../settings/AllowanceReaderSheet";
import { useDeviceSignIns } from "../settings/useDeviceSignIns";
import { CustomApiFileRow, FileApproval, FileConnectionRow, FileWarnings } from "./CustomApiFile";
import { type FirstmateModel, FirstmateRadio } from "./CustomApiFirstmate";
import { CustomApiDialog, CustomApiForm } from "./CustomApiForm";
import { CustomCheckedOnHome } from "./CustomCheckedOnHome";
import { type CustomApiClient, deviceCustomClient } from "./customApiClient";

/**
 * What each of the first mate's computer's own connections says now, by its
 * account id there, as a computer that runs work follows it. Read only while
 * `active`, such as while a computer has a connection approved from one of them.
 */
export function useHomeCustomDefinitions(active: boolean): Map<string, CustomHomeConnection> {
  const [definitions, setDefinitions] = useState(new Map<string, CustomHomeConnection>());
  useEffect(() => {
    if (!active) return;
    let live = true;
    const read = () =>
      void Promise.all([
        window.infinitary.accounts.custom.list(),
        window.infinitary.accounts.custom.file().catch(() => undefined),
      ])
        .then(([views, file]) => {
          if (!live) return;
          const next = new Map<string, CustomHomeConnection>();
          for (const view of views) {
            const definition = customHomeDefinition(view, file);
            if (view.accountId && definition) next.set(view.accountId, definition);
          }
          setDefinitions(next);
        })
        .catch(() => {});
    read();
    const timer = setInterval(read, 3000);
    const off = window.infinitary.models.onChanged(read);
    return () => {
      live = false;
      clearInterval(timer);
      off();
    };
  }, [active]);
  return definitions;
}

/**
 * One custom connection's block, wherever it is saved (INF-8661's plan,
 * part 5): its name and address with its tags and status, Edit (or Approve
 * again), Pause or Resume and Disconnect, then a line per model, what holds
 * it, how to use it and what the crew does with it. The first mate's own
 * computer adds a Firstmate column (`firstmate`); a computer that runs work
 * (`place`) saves its edits there, through `client`.
 */
export function CustomConnection({
  view,
  account,
  quotaRow,
  place,
  client,
  fromHome,
  replaced = false,
  held,
  heldLine,
  tag,
  approveAgain,
  onEdit,
  onSaved,
  onSetEnabled,
  pauseOff,
  useOn,
  disconnect,
  firstmate,
  crewUse,
  budget,
  children,
}: {
  view: CustomApiView;
  /** Its account where it is saved, and that computer's allowance row for it. */
  account?: AccountView;
  quotaRow?: QuotaProviderView;
  /** A computer that runs work it is saved on; absent for the first mate's own computer. */
  place?: { who: string; on: string };
  client?: CustomApiClient;
  /** The connection it follows, which its edit form starts from. */
  fromHome?: { name: string; definition: CustomHomeConnection };
  /** Approved again as a new connection, the same one already runs; this one only waits to be disconnected. */
  replaced?: boolean;
  /** A change where it comes from holds it until approved again: it runs nothing. */
  held: boolean;
  heldLine?: React.ReactNode;
  /** Where it comes from: the connection file, or the first mate's computer. */
  tag?: React.ReactNode;
  /** Its source changed and can be approved again, in Edit's place. */
  approveAgain: boolean;
  /** Edits it another way than its own form, such as the file's approval. */
  onEdit?: () => void;
  onSaved?: () => void;
  onSetEnabled: (enabled: boolean) => void;
  /** Why Pause is off while that computer's Infinitary cannot take it yet. */
  pauseOff?: string;
  /** Its Use on as that computer said it, and how to change it (docs/subscriptions-tab.md, "Use on"). */
  useOn?: { current: readonly string[] | undefined; offer: UseOnOffer };
  disconnect: { warning: string; label: string; run: () => void };
  /** The first mate's own computer's Firstmate choice for one model. */
  firstmate?: (model: CustomApiView["models"][number], running: boolean) => React.ReactNode;
  crewUse: string;
  /**
   * Saves or removes its spending budget (docs/custom-api.md, "A spending
   * budget"): the first mate's computer's own connections only.
   */
  budget?: (budget: AccountBudget | null) => Promise<unknown>;
  /** Lines of its own after its models, such as the file's warnings and the home's Use on <computer> buttons that copy it to another computer. */
  children?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  /** The model whose Name and price Edit opens on, from the month line's Add prices. */
  const [pricing, setPricing] = useState<string>();
  const [armed, setArmed] = useState(false);
  const [useOnOpen, setUseOnOpen] = useState(false);
  const budgetOpen = useBudgetSheet((state) => state.open === view.accountId);
  const home = useFirstMatePlace();
  const accountId = view.accountId ?? "";
  const checked = view.models.length > 0 && view.models.every((model) => model.checked);
  const running = view.enabled && !held;
  const ready = running && checked;
  const edit =
    onEdit ??
    (() => {
      setPricing(undefined);
      setEditing(true);
    });
  const unpriced = view.models.filter((model) => model.unpriced);
  // A reader, when set, wins over a budget, so a connection with one offers none.
  const offersBudget = budget !== undefined && Boolean(accountId) && !view.allowanceReader;
  const counts = budgetCounts(view.models);
  const budgetRefusal =
    counts === "unpriced"
      ? m.settingsBudgetNeedsPrices({
          models: unpriced.map((model) => model.name ?? model.id).join(", "),
        })
      : counts === "free"
        ? m.settingsBudgetAllFree()
        : undefined;
  // Prices a file or the first mate's computer sets are locked in Edit, so only a connection's own form offers them.
  const pricesHere = !onEdit && !approveAgain && !replaced && !fromHome && !view.file && !view.home;
  const modelWord = (model: CustomApiView["models"][number]) =>
    model.checked
      ? running
        ? m.accountsCustomApiStatusReady()
        : m.accountsCustomApiStatusChecked()
      : m.accountsCustomApiStatusNotChecked();
  return (
    <section className="fm-custom-conn" data-custom-account={accountId}>
      <div className="fm-custom-conn-head">
        <h3>{view.label}</h3>
        <span className="fm-custom-mono fm-custom-address">{view.baseUrl}</span>
        {view.baseUrl.startsWith("http:") && (
          <span className="fm-custom-tag" data-tone="warn">
            {m.accountsCustomApiUnencrypted()}
          </span>
        )}
        {view.tokenCommand && (
          <span className="fm-custom-tag">{m.accountsCustomApiTokenCommand()}</span>
        )}
        <CustomReaderTag view={view} />
        {view.addressException && (
          <span className="fm-custom-tag" data-tone="warn">
            {CUSTOM_EXCEPTION_WORDS.tag}
          </span>
        )}
        {tag}
        {useOn && <UseOnTag useOn={useOn.current} projects={useOn.offer.projects} />}
        <span
          className="fm-custom-tag"
          data-tone={view.tokenCommandFailed ? "danger" : ready ? "ok" : "idle"}
        >
          {view.tokenCommandFailed
            ? CUSTOM_TOKEN_FAILURE.status
            : ready
              ? m.accountsCustomApiStatusReady()
              : running
                ? m.accountsCustomApiStatusNotChecked()
                : checked
                  ? m.accountsCustomApiStatusPaused()
                  : m.accountsCustomApiStatusPausedNotChecked()}
        </span>
        <span className="fm-custom-acts">
          {replaced ? null : approveAgain ? (
            <Button variant="secondary" size="sm" onClick={edit}>
              {m.accountsCustomApiFileApproveAgain()}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={edit}>
              {m.accountsCustomApiEdit()}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            off={Boolean(pauseOff) || (!view.enabled && !checked)}
            note={
              pauseOff ??
              (!view.enabled && !checked ? m.accountsCustomApiResumeNeedsCheck() : undefined)
            }
            onClick={() => onSetEnabled(!view.enabled)}
          >
            {view.enabled ? m.accountsCustomApiPause() : m.accountsCustomApiResume()}
          </Button>
          {useOn && (
            <Button
              variant="ghost"
              size="sm"
              off={Boolean(useOn.offer.off)}
              note={useOn.offer.off}
              onClick={() => setUseOnOpen(true)}
            >
              {m.settingsSubscriptionsMenuUseOn()}
            </Button>
          )}
          {offersBudget && (
            <Button
              variant="ghost"
              size="sm"
              data-custom-budget-open=""
              onClick={() => openBudgetSheet(accountId)}
            >
              {m.accountsCustomApiBudget()}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setArmed(true)}>
            {m.accountsCustomApiDisconnect()}
          </Button>
        </span>
      </div>
      {budgetOpen && offersBudget && budget && (
        <BudgetSheet
          account={{
            id: accountId,
            label: view.label,
            ...(account?.budget ? { budget: account.budget } : {}),
          }}
          save={budget}
          {...(budgetRefusal ? { refusal: budgetRefusal } : {})}
        />
      )}
      {useOnOpen && useOn && (
        <UseOnPanel
          account={view.label}
          useOn={useOn.current}
          offer={useOn.offer}
          onClose={() => setUseOnOpen(false)}
        />
      )}
      {view.tokenCommandFailed && (
        <p role="alert" className="fm-custom-field-error">
          {CUSTOM_TOKEN_FAILURE.row}
        </p>
      )}
      <CustomAllowance view={view} account={account} row={quotaRow} />
      {offersBudget && account?.budget && (
        <BudgetLine className="fm-custom-allowance-note" budget={account.budget} row={quotaRow} />
      )}
      {!view.allowanceReader && accountId && (
        <SpendLine
          className="fm-custom-allowance-note"
          accountId={accountId}
          unpricedModels={unpriced.map((model) => model.name ?? model.id)}
          {...(pricesHere && unpriced[0]
            ? {
                onAddPrices: () => {
                  setPricing(unpriced[0]?.id);
                  setEditing(true);
                },
              }
            : {})}
        />
      )}
      <div className="fm-custom-lrow fm-custom-lcols" aria-hidden="true">
        <span>{m.accountsCustomApiColumnModel()}</span>
        <span>{m.accountsCustomApiColumnStatus()}</span>
        {firstmate && <span>{m.accountsCustomApiColumnFirstmate()}</span>}
      </div>
      {view.models.map((model) => (
        <div className="fm-custom-lrow" key={model.id} data-custom-model={model.id}>
          <span className="fm-custom-model-cell">
            <span className="fm-custom-mono fm-custom-model-id">{model.id}</span>
            <CustomReasoningStatus
              way={model.checked ? model.statedReasoning?.discovered : undefined}
              unseen={model.statedReasoning?.unseen}
              reasonsOnItsOwn={model.reasonsOnItsOwn}
              checkedFind={model.checked && model.reasoningChoice === "find"}
            />
            {model.checkedOnHome && <CustomCheckedOnHome home={home.this} />}
          </span>
          <span className="fm-custom-status">
            <StatusDot
              tone={model.checked ? (running ? "ok" : "idle") : "ring"}
              label={modelWord(model)}
              nativeTitle={false}
            />
            {modelWord(model)}
            {model.readsPictures && <Badge tone="accent">{CUSTOM_READS_PICTURES}</Badge>}
          </span>
          {firstmate?.(model, running)}
        </div>
      ))}
      {heldLine}
      {children}
      {held ? null : !checked ? (
        <p className="fm-custom-lock">{m.accountsCustomApiCheckBeforeUse()}</p>
      ) : !view.enabled ? (
        <p className="fm-custom-lock">{m.accountsCustomApiPausedHint()}</p>
      ) : null}
      <p className="fm-custom-lock">{crewUse}</p>
      {armed && (
        <div className="fm-custom-disconnect">
          <p>{disconnect.warning}</p>
          <div className="fm-custom-acts">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                disconnect.run();
                setArmed(false);
              }}
            >
              {disconnect.label}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setArmed(false)}>
              {m.accountsCustomApiKeepConnection()}
            </Button>
          </div>
        </div>
      )}
      {editing && (
        <CustomApiDialog
          label={m.accountsCustomApiEditTitle({ name: view.label })}
          onClose={() => {
            setEditing(false);
            onSaved?.();
          }}
        >
          <CustomApiForm
            original={view}
            {...(pricing ? { openPrice: pricing } : {})}
            {...(fromHome ? { fromHome } : {})}
            {...(client ? { client } : {})}
            {...(place ? { place } : {})}
            {...(offersBudget && !fromHome && !place
              ? { budget: { current: account?.budget, save: budget } }
              : {})}
            onClose={() => {
              setEditing(false);
              onSaved?.();
            }}
            {...(onSaved ? { onSaved } : {})}
          />
        </CustomApiDialog>
      )}
    </section>
  );
}

/**
 * One connection saved on a computer that runs work, as its group draws it:
 * the one block (`CustomConnection`), held by a change at the first mate's
 * computer it was approved from, and saved there.
 */
export function ComputerCustomConnection({
  view,
  account,
  quotaRow,
  views,
  homeDefinition,
  client,
  place,
  onDisconnect,
  onSetEnabled,
  pauseOff,
  useOn,
}: {
  view: CustomApiView;
  /** Its account on that computer, and that computer's allowance row for it. */
  account?: AccountView;
  quotaRow?: QuotaProviderView;
  /** Every connection saved there, for the one that replaced this one. */
  views: readonly CustomApiView[];
  homeDefinition?: CustomHomeConnection;
  client: CustomApiClient;
  place: { who: string; on: string };
  onDisconnect: (accountId: string) => Promise<unknown>;
  onSetEnabled: (accountId: string, enabled: boolean) => Promise<unknown>;
  pauseOff?: string;
  /** Its Use on as that computer said it, and how to change it (docs/subscriptions-tab.md, "Use on"). */
  useOn?: { current: readonly string[] | undefined; offer: UseOnOffer };
}) {
  const home = useFirstMatePlace().this;
  // A refusal from that computer shows under its block, as this computer's own do.
  const [error, setError] = useState("");
  const failed = (fallback: string) => (caught: unknown) =>
    setError(caught instanceof Error ? caught.message : fallback);
  const accountId = view.accountId ?? "";
  // A change at the home to its address, protocol or headers holds it there until approved again.
  const held = Boolean(view.home && view.home.state !== "current");
  const replaced =
    view.home?.state === "changed" &&
    views.some(
      (other) =>
        other !== view && other.home?.name === view.home?.name && other.home?.state === "current",
    );
  return (
    <CustomConnection
      view={view}
      {...(account ? { account } : {})}
      {...(quotaRow ? { quotaRow } : {})}
      place={place}
      client={client}
      {...(view.home && homeDefinition
        ? { fromHome: { name: view.home.name, definition: homeDefinition } }
        : {})}
      replaced={replaced}
      held={held}
      heldLine={
        view.home?.state === "changed" ? (
          <p className="fm-custom-lock" data-custom-home-held>
            {replaced
              ? m.accountsCustomApiHomeReplaced({ home, who: place.who })
              : m.accountsCustomApiHomeChanged({ home, who: place.who })}
          </p>
        ) : view.home?.state === "missing" ? (
          <p className="fm-custom-lock" data-custom-home-held>
            {m.accountsCustomApiHomeGone({ home, who: place.who })}
          </p>
        ) : null
      }
      tag={
        view.home ? (
          <span className="fm-custom-tag" data-custom-home-tag>
            {m.accountsCustomApiHomeTag({ home })}
          </span>
        ) : null
      }
      approveAgain={view.home?.state === "changed" && Boolean(homeDefinition)}
      onSetEnabled={(enabled) => {
        setError("");
        void onSetEnabled(accountId, enabled).catch(failed(m.accountsCustomApiChangeFailed()));
      }}
      {...(pauseOff ? { pauseOff } : {})}
      {...(useOn ? { useOn } : {})}
      disconnect={{
        warning: m.accountsCustomApiDisconnectRemote({ who: place.who, here: HERE.This }),
        label: m.accountsCustomApiDisconnect(),
        run: () => {
          setError("");
          void onDisconnect(accountId).catch(failed(m.accountsCustomApiDisconnectFailed()));
        },
      }}
      crewUse={m.accountsCustomApiCrewUseRemote({ who: place.who })}
    >
      {error && (
        <p role="alert" className="fm-custom-field-error" data-custom-error="">
          {error}
        </p>
      )}
    </CustomConnection>
  );
}

/** The Settings list: one block per connection, one line per model. */
export function CustomApiAccountsSection() {
  const [views, setViews] = useState<CustomApiView[]>([]);
  const [accounts, setAccounts] = useState<Record<string, AccountView>>({});
  // Allowance its reader read, for a connection with one (docs/custom-api.md, "An allowance reader").
  const [snapshot, setSnapshot] = useState<QuotaSnapshotView | null>(null);
  const useOnProjects = useUseOnProjects();
  const [chosen, setChosen] = useState<FirstmateModel>(null);
  // A choice in flight is shown at once; the poll does not put the old one back meanwhile.
  const choosing = useRef(false);
  const [editing, setEditing] = useState<CustomApiView>();
  const [editingReaderDraft, setEditingReaderDraft] = useState<{ draft?: string; fill: number }>();
  const handledReader = useRef<{ accountId: string; fill: number } | null>(null);
  const readerOpen = useReaderSheet((state) => state.open);
  const readerDraft = useReaderSheet((state) => state.draft);
  const readerFill = useReaderSheet((state) => state.fill);
  const [approving, setApproving] = useState<CustomApiView>();
  // One of these connections being used on a computer that runs work.
  const [using, setUsing] = useState<{
    view: CustomApiView;
    definition: CustomHomeConnection;
    device: DeviceSignIns;
  }>();
  const computers = useDeviceSignIns();
  const [file, setFile] = useState<CustomApiFileView>();
  const [error, setError] = useState("");
  const refresh = useCallback(() => {
    void useShellStore.getState().loadFirstRun();
    void Promise.all([
      window.infinitary.accounts.custom.list(),
      window.infinitary.accounts.list(),
      window.infinitary.settings.getFirstmateModel(),
    ])
      .then(([custom, accounts, selected]) => {
        setViews(custom);
        setAccounts(Object.fromEntries(accounts.map((account) => [account.id, account])));
        if (!choosing.current) setChosen(selected);
      })
      .catch(() => setError(m.accountsCustomApiListFailed()));
    window.infinitary.quota.snapshot().then(setSnapshot, () => {});
    // On its own: a home too old to read a connection file still lists every connection.
    window.infinitary.accounts.custom.file().then(setFile, () => setFile(undefined));
  }, []);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3000);
    // A connection saved from Add appears at once, not at the next poll.
    const off = window.infinitary.models.onChanged(refresh);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [refresh]);
  useEffect(() => {
    if (!readerOpen) {
      handledReader.current = null;
      return;
    }
    if (
      handledReader.current?.accountId === readerOpen &&
      handledReader.current.fill === readerFill
    )
      return;
    const target = views.find((view) => view.accountId === readerOpen && view.tokenCommand);
    if (!target || target.file?.state === "changed") return;
    handledReader.current = { accountId: readerOpen, fill: readerFill };
    setEditing(target);
    setEditingReaderDraft({ draft: readerDraft, fill: readerFill });
  }, [readerOpen, readerDraft, readerFill, views]);
  const closeEditing = () => {
    if (editing && useReaderSheet.getState().open === editing.accountId) closeReaderSheet();
    handledReader.current = null;
    setEditing(undefined);
    setEditingReaderDraft(undefined);
    refresh();
  };
  const failed = (fallback: string) => (caught: unknown) =>
    setError(caught instanceof Error ? caught.message : fallback);
  const fileConnection = (view: CustomApiView) =>
    view.file && file?.connections.find((entry) => entry.name === view.file?.name);
  // The file's connections no saved one follows yet.
  const pending =
    file?.connections.filter(
      (entry) =>
        !views.some((view) => view.file?.name === entry.name && view.file.state !== "missing"),
    ) ?? [];
  return (
    <div className="fm-custom-list" data-custom-api-accounts>
      <CustomApiFileRow
        file={file}
        onChanged={(next) => {
          setFile(next);
          refresh();
        }}
      />
      {views.map((view) => {
        const accountId = view.accountId ?? "";
        const account = accounts[accountId];
        const provider = account?.providerId ?? "";
        const quotaRow = snapshot?.providers.find((row) => row.accountId === accountId);
        // A change in the file to its address, protocol or headers holds it until approved again.
        const held = Boolean(view.file && view.file.state !== "current");
        const fromFile = fileConnection(view);
        // Approved again as a new connection, the same entry already runs; this one only waits to be disconnected.
        const replaced =
          view.file?.state === "changed" &&
          views.some(
            (other) =>
              other !== view &&
              other.file?.name === view.file?.name &&
              other.file?.state === "current",
          );
        return (
          <CustomConnection
            key={accountId}
            view={view}
            {...(account ? { account } : {})}
            {...(quotaRow ? { quotaRow } : {})}
            replaced={replaced}
            held={held}
            heldLine={
              view.file?.state === "changed" ? (
                <p className="fm-custom-lock" data-custom-file-held>
                  {replaced ? m.accountsCustomApiFileReplaced() : m.accountsCustomApiFileChanged()}
                </p>
              ) : view.file?.state === "missing" ? (
                <p className="fm-custom-lock" data-custom-file-held>
                  {m.accountsCustomApiFileGone()}
                </p>
              ) : null
            }
            tag={
              view.file ? (
                <span className="fm-custom-tag" data-custom-file-tag>
                  {m.accountsCustomApiFileTag()}
                </span>
              ) : null
            }
            approveAgain={view.file?.state === "changed" && Boolean(fromFile?.definition)}
            {...(fromFile?.definition ? { onEdit: () => setApproving(view) } : {})}
            onSaved={refresh}
            onSetEnabled={(enabled) =>
              void window.infinitary.accounts
                .setEnabled(accountId, enabled)
                .then(refresh)
                .catch(failed(m.accountsCustomApiChangeFailed()))
            }
            disconnect={{
              warning: m.accountsCustomApiDisconnectWarning(),
              label: m.accountsCustomApiStopAndDisconnect(),
              run: () =>
                void window.infinitary.accounts
                  .remove(accountId)
                  .then(refresh)
                  .catch(failed(m.accountsCustomApiDisconnectFailed())),
            }}
            firstmate={(model, running) => {
              const usable = Boolean(provider) && running && model.checked;
              const isChosen = chosen?.provider === provider && chosen.id === model.id;
              return (
                <FirstmateRadio
                  model={model.id}
                  chosen={isChosen}
                  off={
                    held
                      ? m.accountsCustomApiFileApproveToUse()
                      : usable
                        ? undefined
                        : model.checked
                          ? m.accountsCustomApiResumeToUse()
                          : m.accountsCustomApiCheckModelFirst()
                  }
                  onChoose={() => {
                    const before = chosen;
                    choosing.current = true;
                    setChosen({ provider, id: model.id });
                    void window.infinitary.settings
                      .setFirstmateModel({ provider, id: model.id })
                      .then(setChosen, (caught: unknown) => {
                        setChosen(before);
                        failed(m.accountsCustomApiChooseFailed())(caught);
                      })
                      .finally(() => {
                        choosing.current = false;
                        refresh();
                      });
                  }}
                />
              );
            }}
            crewUse={m.accountsCustomApiCrewUse()}
            {...(accountId
              ? {
                  budget: (budget: AccountBudget | null) =>
                    window.infinitary.accounts.setBudget(accountId, budget).then(refresh),
                }
              : {})}
            useOn={{
              current: account?.useOn,
              offer: {
                projects: choicesForUseOn(useOnProjects, account?.useOn),
                onSave: (projects) =>
                  window.infinitary.accounts.setUseOn(accountId, projects).then(refresh),
              },
            }}
          >
            {fromFile && <FileWarnings connection={fromFile} approved />}
            {(() => {
              const definition = held ? undefined : customHomeDefinition(view, file);
              // Each computer in reach that takes it and does not follow it yet.
              const offered = definition
                ? computers.filter(
                    (device) =>
                      device.customFromHome &&
                      device.reach === "in-reach" &&
                      device.signIns &&
                      !device.signIns.custom?.some(
                        (there) => there.home?.name === accountId && there.home.state !== "missing",
                      ),
                  )
                : [];
              return definition && offered.length > 0 ? (
                <p className="fm-custom-lock fm-custom-acts" data-custom-use-there>
                  {offered.map((device) => (
                    <Button
                      key={device.deviceId}
                      variant="ghost"
                      size="sm"
                      onClick={() => setUsing({ view, definition, device })}
                    >
                      {m.accountsCustomApiUseOn({ on: wordedPlace(signInPlace(device)).where })}
                    </Button>
                  ))}
                </p>
              ) : null;
            })()}
          </CustomConnection>
        );
      })}
      {pending.map((connection) => (
        <FileConnectionRow key={connection.name} connection={connection} onSaved={refresh} />
      ))}
      {approving &&
        (() => {
          const connection = fileConnection(approving);
          return connection ? (
            <FileApproval
              connection={connection}
              original={approving}
              onClose={() => {
                setApproving(undefined);
                refresh();
              }}
              onSaved={refresh}
            />
          ) : null;
        })()}
      {using &&
        (() => {
          const place = wordedPlace(signInPlace(using.device));
          const close = () => {
            setUsing(undefined);
            refresh();
          };
          return (
            <CustomApiDialog
              label={m.accountsCustomApiUseTitle({ name: using.definition.label, on: place.where })}
              onClose={close}
            >
              <CustomApiForm
                fromHome={{ name: using.view.accountId ?? "", definition: using.definition }}
                client={deviceCustomClient(using.device.deviceId)}
                place={{ who: place.who, on: place.where }}
                onClose={close}
              />
            </CustomApiDialog>
          );
        })()}
      {editing && (
        <CustomApiDialog
          label={m.accountsCustomApiEditTitle({ name: editing.label })}
          onClose={closeEditing}
        >
          <CustomApiForm
            key={`${editing.accountId ?? editing.label}-${editingReaderDraft?.fill ?? 0}`}
            original={editing}
            readerDraft={editingReaderDraft?.draft}
            onClose={closeEditing}
            onSaved={refresh}
          />
        </CustomApiDialog>
      )}
      {error && (
        <p role="alert" className="fm-custom-field-error">
          {error}
        </p>
      )}
    </div>
  );
}
