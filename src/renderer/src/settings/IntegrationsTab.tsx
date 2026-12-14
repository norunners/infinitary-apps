import type { AutomationList, AutomationRule } from "@shared/automation";
import { isServerIntegration } from "@shared/forgeKinds";
import type { ForgesView } from "@shared/forges";
import { formatDateTime, formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  INBOX_WORDS,
  INTEGRATION_EFFECT_WORDS,
  INTEGRATION_KIND_NAMES,
  INTEGRATION_NOTICES,
  INTEGRATION_SECRET_WORDS,
  INTEGRATIONS_BROWSER_SIGN_IN_WORDS,
  INTEGRATIONS_MCP_WORDS,
  INTEGRATIONS_SIGN_IN_HOST,
  INTEGRATIONS_WORDS,
  type IntegrationDoorView,
  type IntegrationKind,
  type IntegrationMcpAdd,
  type IntegrationNotice,
  type IntegrationPlacesView,
  type IntegrationSettingsPatch,
  type IntegrationSignInConsent,
  type IntegrationsView,
  type IntegrationView,
  integrationRenameWords,
  MCP_SIGN_IN_PICKS,
  NOTICE_ACCEPTED,
} from "@shared/integrations";
import type { KeptOutsideData } from "@shared/savedOutsideData";
import { SLACK_NAME } from "@shared/slack";
import { type FormEvent, Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { useCopyCode } from "../accounts/CopyCode";
import { useShellStore } from "../app/store";
import { Badge, Button, Input, Switch } from "../design";
import { focusWithRing } from "../design/focus";
import { useFirstMateName, useHereAs } from "../devices/useFirstMatePlace";
import {
  googleUpdateThereWords,
  isView,
  RETURN_PASTE_WORDS,
  type ViewMac,
} from "../devices/viewWords";
import { integrationEventLabel } from "./automationParts";
import { CommitsAs } from "./CommitsAs";
import { ComputerGroup } from "./ComputerGroup";
import { landOnForge } from "./forgeLanding";
import { IntegrationRow, type IntegrationRowPlace } from "./IntegrationRow";
import { splitIntegrations } from "./integrationSplit";
import "./integrations.css";
import { appReadExecutor } from "../plugins/reads/appExecutor";
import { DeviceForgeRows } from "./DeviceForgeRows";
import { ForgeSignInStep, HostChip, plusIcon, useForgeHostSignIn } from "./ForgeSection";
import { GoogleClientSetup, googleClientState, useGoogleReturnCheck } from "./GoogleClientSetup";
import { ActionPlaceKept, ActionPlaces, TaskYeses } from "./IntegrationPlaces";
import { ActionRule, AskerLine } from "./IntegrationRule";
import { McpAddForm, type McpFormWait, McpSignInWait, takeMcpFormAttempt } from "./McpAddForm";
import { McpCommandEditor } from "./McpCommandEditor";
import { OutsideDataRow } from "./OutsideDataRow";
import { PrivateSitesSection } from "./PrivateSitesSection";
import { SlackSetup } from "./SlackSetup";
import {
  LABEL_GAP,
  ROW_GAP,
  SECTION_GAP,
  SectionLabel,
  SettingError,
  SettingRow,
} from "./settingRows";
import "../accounts/connectChips.css";
import "./forges.css";

/**
 * Settings -> Integrations (docs/integrations.md; design skill
 * `components/integrations/IntegrationRow`): what the first mate and the
 * crew reach outside the person's projects, one row per connection signed
 * in as the person. A row's chevron opens its actions, each with what it
 * does and its rule, and a switch that turns it off; its menu checks the
 * sign-in now, pauses it, or signs out and removes it. The chips at the
 * foot connect a kind not yet connected, and add an MCP server: its form
 * takes a name and what the server runs, connects, and opens the new row
 * on the tools the server listed (INF-781, the captain's q7: trust the
 * server's list and show it after).
 *
 * GitHub is the first kind, and its sign-in is the forge's device flow
 * (`docs/forge.md`): this tab starts it, shows the code, and follows the
 * `inf:forges` push for how it ends, as Settings -> Projects did before the
 * sign-in moved here (INF-775, the captain's q2). Under the connections, each
 * other computer that runs work has its own GitHub row, for its own clones
 * and pushes, with its Sign in, its code and its Sign out
 * (`DeviceForgeRows.tsx`); Settings -> Projects holds no sign-in. Google signs in in the
 * person's browser (`integrations.signIn`), after its notice: what
 * Infinitary uses from Google and where it goes, which the
 * person accepts before anything is asked of Google (INF-949). While the
 * app waits for the browser to come back, an aside says so, opens the page
 * again or cancels, and the new row opens once it is back. The Infinitary
 * Inbox, Infinitary's own integration, has its own box under the
 * connections (the captain's reply on INF-1214, moved by INF-1474): what
 * it is and a switch, off until the person turns it on
 * (docs/integrations.md, "The inbox"); on, it shows the line a program
 * runs to send a note, a link for the short name, and whether a rule tells
 * the first mate, which turning the inbox on first adds and turns on (the
 * captain's word on INF-1214). The switch is the inbox's pause, and its
 * delete is in the Data section (INF-1567, the captain's direction C). The
 * Data section at the foot holds the deletes of what the first mate and
 * crew read, Delete Google content whether or not Google is
 * connected, and the inbox's notes while it is kept (the captain:
 * "maybe all data deletion stuff gets put into another "Data" section at
 * the bottom of the integrations tab"). Every change here goes through the
 * same channels the first mate's `app_change` lines reach.
 */

const EMPTY: IntegrationsView = { integrations: [], addable: [] };
const NO_FORGES: ForgesView = { signIns: [], hosts: [], flow: null, ended: null };

const NO_PLACES: IntegrationPlacesView = { places: [], tasks: [] };

export function IntegrationsTab() {
  const thisMac = useShellStore((s) => s.thisMac);
  const [view, setView] = useState<IntegrationsView>(EMPTY);
  const [forges, setForges] = useState<ForgesView>(NO_FORGES);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; trigger: HTMLButtonElement } | null>(null);
  const [starting, setStarting] = useState(false);
  const [adding, setAdding] = useState(false);
  const addChip = useRef<HTMLButtonElement>(null);
  const slackChip = useRef<HTMLButtonElement>(null);
  /** What the MCP form opens with - a pick, or a card's server - and whether it connects at once. */
  const [mcpPreset, setMcpPreset] = useState<{ server: IntegrationMcpAdd; go: boolean } | null>(
    null,
  );
  const mcpForm = useRef(0);
  /** Slack's setup takes the MCP form's place, with the name a card asked for (docs/integrations.md, "Slack"). */
  const [slackSetup, setSlackSetup] = useState<{ name?: string } | null>(null);
  /**
   * Where an MCP server's sign-in waits for the browser: the form that
   * connected, by its key and the server's name, or the row signing in
   * again, by its id.
   */
  const [mcpWait, setMcpWait] = useState<McpFormWait | string | null>(null);
  const mcpWaitNow = useRef(mcpWait);
  mcpWaitNow.current = mcpWait;
  const [error, setError] = useState<string | null>(null);
  /** The kind whose sign-in waits for the person's browser. */
  const [browser, setBrowser] = useState<IntegrationKind | null>(null);
  const browserRun = useRef(0);
  /** The kind whose notice is open, and what had the focus when it opened. */
  const [notice, setNotice] = useState<IntegrationKind | null>(null);
  const noticeFrom = useRef<HTMLElement | null>(null);
  /** Google's own-client setup is open (docs/integrations.md, "Google"). */
  const [setup, setSetup] = useState(false);
  const hostSignIn = useForgeHostSignIn();
  const pending = useShellStore((s) => s.pendingForgeSignIn);
  // The words from outside this build keeps for a while, deleted in the Data section below.
  const [kept, setKept] = useState<readonly KeptOutsideData[]>([]);
  // The rules on the inbox, so its box says whether one tells the first mate; null until read.
  const [inboxRules, setInboxRules] = useState<AutomationRule[] | null>(null);
  const firstMateName = useFirstMateName();
  const ids = useId();
  // Always allow here's places and open tasks' yeses, read again after every change of the
  // connections, since a rule change, Off or a replaced connection ends places.
  const [places, setPlaces] = useState<IntegrationPlacesView>(NO_PLACES);
  const connections = view.integrations;
  useEffect(() => {
    if (!loaded) return;
    if (!connections.length) {
      setPlaces(NO_PLACES);
      return;
    }
    let live = true;
    window.infinitary.integrations
      .places()
      .then((next) => live && setPlaces(next))
      // An older home has no such request; its Settings then lists no places, as it keeps none.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [connections, loaded]);

  useEffect(() => {
    let live = true;
    void Promise.all([window.infinitary.integrations.list(), window.infinitary.forges.list()]).then(
      ([next, nextForges]) => {
        if (!live) return;
        setView(next);
        setForges(nextForges);
        setLoaded(true);
      },
    );
    const offIntegrations = window.infinitary.integrations.onChange(setView);
    const offForges = window.infinitary.forges.onChange(setForges);
    return () => {
      live = false;
      offIntegrations();
      offForges();
    };
  }, []);

  useEffect(
    () =>
      appReadExecutor().subscribe(
        "automation.list",
        {},
        {
          onValue: (value) => {
            const list = value as AutomationList;
            // Unreadable is not empty: the box says nothing it cannot tell.
            if (list.state !== "ready") return;
            setInboxRules(
              list.rules.filter(
                (rule) => rule.spec.kind === "event" && rule.spec.integration === "inbox",
              ),
            );
          },
          onError: () => {},
        },
      ),
    [],
  );

  useEffect(() => {
    let live = true;
    void window.infinitary.retention
      .scope()
      .then(({ kept }) => {
        if (live) setKept(kept ?? []);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const signIn = useCallback(() => {
    setError(null);
    setStarting(true);
    void window.infinitary.forges
      .signIn(INTEGRATIONS_SIGN_IN_HOST)
      .catch(() => undefined)
      .finally(() => setStarting(false));
  }, []);

  // A sign-in in the browser: a second one ends the first, whose answer is
  // then nobody's, and so does Cancel.
  const signInInBrowser = useCallback(
    (kind: IntegrationKind, consent?: IntegrationSignInConsent) => {
      const run = ++browserRun.current;
      setError(null);
      setBrowser(kind);
      window.infinitary.integrations
        .signIn(kind, consent)
        .then(({ id, view: next }) => {
          if (browserRun.current !== run) return;
          setBrowser(null);
          setView(next);
          setEditing(null);
          setOpen(id);
        })
        .catch((caught: unknown) => {
          if (browserRun.current !== run) return;
          setBrowser(null);
          setError(caught instanceof Error ? caught.message : String(caught));
        });
    },
    [],
  );
  // A kind with a notice shows it first (INF-949): its page opens only on
  // the notice's accept, and Cancel, or leaving the tab, asks nothing.
  // `fromSetup` keeps the control that opened Google's setup as the one
  // Cancel returns to, since what has the focus by then is the setup's own.
  const startBrowserSignIn = useCallback(
    (kind: IntegrationKind, fromSetup = false) => {
      if (!INTEGRATION_NOTICES[kind]) {
        signInInBrowser(kind);
        return;
      }
      setError(null);
      if (!fromSetup)
        noticeFrom.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setNotice(kind);
    },
    [signInInBrowser],
  );
  const acceptNotice = (kind: IntegrationKind) => {
    setNotice(null);
    signInInBrowser(kind, NOTICE_ACCEPTED);
  };
  const cancelNotice = () => {
    setNotice(null);
    // Keeping a client replaces the control that opened its setup: the Set up
    // Google chip by the sign-in chip, a row's Set up again by its next step.
    const row = view.integrations.find((integration) => integration.kind === notice);
    const back = noticeFrom.current?.isConnected
      ? noticeFrom.current
      : row
        ? (document.querySelector<HTMLElement>(
            `[data-integration-row="${CSS.escape(row.id)}"] .fm-forges-action button`,
          ) ??
          document.querySelector<HTMLElement>(`[data-integration-toggle="${CSS.escape(row.id)}"]`))
        : document.querySelector<HTMLElement>(`[data-forge-chip="${notice}"]`);
    back?.focus();
  };
  // Google signs in only as the person's own client: with none kept, or one
  // Google refused, its sign-in is the setup, which goes on to the notice.
  const googleClient =
    view.integrations.find((row) => row.kind === "google")?.client ??
    view.addable.find((entry) => entry.kind === "google")?.client;
  const googleNeedsSetup =
    googleClient !== undefined &&
    ((!googleClient.kept && !googleClient.runClient) || googleClient.refused !== undefined);
  const openSetup = useCallback(() => {
    setError(null);
    setNotice(null);
    noticeFrom.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSetup(true);
  }, []);
  const beginSignIn = useCallback(
    (kind: IntegrationKind) => {
      if (kind === "google" && googleNeedsSetup) openSetup();
      else startBrowserSignIn(kind);
    },
    [googleNeedsSetup, openSetup, startBrowserSignIn],
  );
  const cancelSetup = () => {
    setSetup(false);
    noticeFrom.current?.focus();
  };
  const setupKept = (next: IntegrationsView) => {
    setView(next);
    setSetup(false);
    startBrowserSignIn("google", true);
  };
  // The page again, for the sign-in waiting now: a kind with a notice waits
  // only once its notice was accepted, so the accept still stands.
  const signInAgain = (kind: IntegrationKind) =>
    signInInBrowser(kind, INTEGRATION_NOTICES[kind] ? NOTICE_ACCEPTED : undefined);
  const cancelBrowser = () => {
    browserRun.current++;
    setBrowser(null);
    void window.infinitary.integrations.cancelSignIn().then(setView);
  };
  const openMcpForm = useCallback((preset: { server: IntegrationMcpAdd; go: boolean } | null) => {
    setError(null);
    // The form it replaces may still wait on its own sign-in, whose page
    // names another server: the new form offers Connect rather than the old
    // server's wait (INF-8837), and that attempt alone ends, never one
    // another window or a retry started since. An older home names no
    // attempt, so its sign-in goes on until the person ends it. A blank form
    // names no server yet, so the wait goes on until the person picks one.
    if (typeof mcpWaitNow.current === "object") setMcpWait(null);
    const attempt = preset ? takeMcpFormAttempt() : undefined;
    if (attempt)
      void window.infinitary.integrations.cancelSignIn({ attempt }).then(setView, () => undefined);
    mcpForm.current++;
    setMcpPreset(preset);
    setSlackSetup(null);
    setAdding(true);
  }, []);
  // Slack's setup opens in the form's place, with the form's own wait.
  const openSlackSetup = useCallback(
    (asked: { name?: string }) => {
      openMcpForm(null);
      setSlackSetup(asked);
    },
    [openMcpForm],
  );
  // A signed-out MCP server signs in again in the browser; its row waits meanwhile.
  const mcpSignInAgain = (id: string) => {
    setError(null);
    setMcpWait(id);
    window.infinitary.integrations
      .signInAgain(id)
      .then(setView)
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : String(caught)),
      )
      .finally(() => setMcpWait((current) => (current === id ? null : current)));
  };
  // Read at render, so a form's own callbacks keep its key after it is replaced.
  const mcpFormKey = mcpForm.current;
  // The panel acts on the attempt it shows; an older home names none.
  const shown = view.signingIn;
  const shownAttempt = shown?.attempt ? { attempt: shown.attempt } : undefined;
  const mcpSignInWait = mcpWait !== null && shown && (
    <McpSignInWait
      signingIn={shown}
      onAgain={() => change(() => window.infinitary.integrations.openSignInPage(shownAttempt))}
      onCancel={() => void window.infinitary.integrations.cancelSignIn(shownAttempt).then(setView)}
    />
  );
  // A form's wait shows only its own attempt's page.
  const formWait =
    typeof mcpWait === "object" &&
    mcpWait?.form === mcpFormKey &&
    shown &&
    (shown.attempt === undefined ? shown.name === mcpWait.name : shown.attempt === mcpWait.attempt)
      ? mcpSignInWait
      : null;

  const formSigningIn = (attempt: Omit<McpFormWait, "form"> | null) =>
    setMcpWait((current) =>
      attempt !== null
        ? { form: mcpFormKey, ...attempt }
        : typeof current === "object" && current?.form === mcpFormKey
          ? null
          : current,
    );
  const formAdded = (id: string) => {
    // A replaced form's late addition leaves the form that replaced it open.
    if (mcpForm.current !== mcpFormKey) return;
    setAdding(false);
    setEditing(null);
    setOpen(id);
  };
  const formCancel = () => {
    setAdding(false);
    (slackSetup ? slackChip : addChip).current?.focus();
  };

  // A card's MCP server (`settingsItem` "mcp?name=…&runs=…") opens the form
  // filled in; connecting stays the captain's press.
  const mcpArrival = useShellStore((s) =>
    s.settingsItem?.section === "integrations" && /^mcp(\?|$)/.test(s.settingsItem.item)
      ? s.settingsItem.item
      : null,
  );
  useEffect(() => {
    if (!mcpArrival || !loaded) return;
    useShellStore.getState().clearSettingsItem();
    const asked = new URLSearchParams(mcpArrival.slice("mcp".length));
    openMcpForm({
      server: { name: asked.get("name") ?? "", runs: asked.get("runs") ?? "" },
      go: false,
    });
  }, [mcpArrival, loaded, openMcpForm]);
  // A card's Slack (`settingsItem` "slack?name=…") opens Slack's setup; nothing starts before Connect.
  const slackArrival = useShellStore((s) =>
    s.settingsItem?.section === "integrations" && /^slack(\?|$)/.test(s.settingsItem.item)
      ? s.settingsItem.item
      : null,
  );
  useEffect(() => {
    if (!slackArrival || !loaded) return;
    useShellStore.getState().clearSettingsItem();
    const name = new URLSearchParams(slackArrival.slice("slack".length)).get("name");
    openSlackSetup(name ? { name } : {});
  }, [slackArrival, loaded, openSlackSetup]);

  // A card's "Sign in to GitHub" lands here with the sign-in to start, so
  // the code is on screen when the tab opens; a card's Google sign-in opens
  // Google's notice, or its setup while no client of the person's is kept,
  // and the notice's accept opens Google's page.
  useEffect(() => {
    if (!loaded || (pending !== "github.com" && pending !== "google")) return;
    if (pending === INTEGRATIONS_SIGN_IN_HOST) {
      useShellStore.getState().clearPendingForgeSignIn();
      landOnForge({ host: INTEGRATIONS_SIGN_IN_HOST });
      // A sign-in through GitHub CLI is signed in again in GitHub CLI; its row says so.
      const github = forges.signIns.find((row) => row.host === INTEGRATIONS_SIGN_IN_HOST);
      if (github?.way !== "cli") signIn();
      return;
    }
    useShellStore.getState().clearPendingForgeSignIn();
    const kind =
      view.addable.find((entry) => entry.kind === pending)?.kind ??
      view.integrations.find((row) => row.kind === pending)?.kind;
    if (kind) beginSignIn(kind);
  }, [pending, loaded, signIn, view, forges, beginSignIn]);

  // The inbox has nothing to wait for: it is on when the answer comes back.
  const turnOnInbox = () => {
    setError(null);
    window.infinitary.integrations
      .signIn("inbox")
      .then(({ view: next }) => setView(next))
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : String(caught)),
      );
  };
  const change = (run: () => Promise<IntegrationsView>) => {
    setError(null);
    run()
      .then(setView)
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : String(caught)),
      );
  };
  const configure = (id: string, patch: IntegrationSettingsPatch) =>
    change(() => window.infinitary.integrations.configure(id, patch));
  const googleRow = view.integrations.find((integration) => integration.kind === "google");
  const googleState = googleRow && googleClientState(googleRow.client, googleRow.health);
  const googleReturn = useGoogleReturnCheck(googleState, async () => {
    if (googleRow) setView(await window.infinitary.integrations.check(googleRow.id));
  });

  const github = forges.signIns.find((row) => row.host === INTEGRATIONS_SIGN_IN_HOST);
  const flowHere = (forges.flow ?? forges.ended)?.host === INTEGRATIONS_SIGN_IN_HOST;
  const aside = flowHere && (
    <ForgeSignInStep
      view={{
        ...forges,
        hosts: [{ host: INTEGRATIONS_SIGN_IN_HOST, name: "GitHub" }, ...forges.hosts],
      }}
      onRetry={signIn}
      githubCli={forges.githubCli === true}
    />
  );
  // On a computer that controls a first mate, a return this computer could
  // not catch is pasted instead (docs/view.md, "A sign-in that returns to the
  // first mate's computer").
  const uncaught =
    isView(thisMac) && thisMac.signInReturn && !thisMac.signInReturn.caught
      ? { mac: thisMac, id: thisMac.signInReturn.id }
      : null;
  const browserAside = browser && (
    <div className="fm-connect-aside fm-forges-aside" data-integration-signing-in={browser}>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {INTEGRATIONS_BROWSER_SIGN_IN_WORDS.waiting(INTEGRATION_KIND_NAMES[browser])}
      </div>
      {browser === "google" && googleClient?.kept && (
        <div
          data-integration-sign-in-hint=""
          style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)" }}
        >
          {m.integrationsGoogleSignInHint()}
        </div>
      )}
      {uncaught && (
        <ReturnPaste
          key={uncaught.id}
          mac={uncaught.mac}
          id={uncaught.id}
          name={INTEGRATION_KIND_NAMES[browser]}
        />
      )}
      <div className="fm-forges-aside-actions">
        <Button variant="secondary" size="sm" onClick={() => signInAgain(browser)}>
          {INTEGRATIONS_BROWSER_SIGN_IN_WORDS.again}
        </Button>
        <Button variant="ghost" size="sm" onClick={cancelBrowser}>
          {INTEGRATIONS_BROWSER_SIGN_IN_WORDS.cancel}
        </Button>
      </div>
    </div>
  );
  const noticeWords = notice && INTEGRATION_NOTICES[notice];
  const noticeAside = notice && noticeWords && (
    <IntegrationNoticeAside
      kind={notice}
      notice={noticeWords}
      {...(notice === "google" && isView(thisMac) && thisMac.returnsNeedUpdateThere
        ? { there: googleUpdateThereWords(thisMac) }
        : {})}
      onAccept={() => acceptNotice(notice)}
      onCancel={cancelNotice}
    />
  );

  const setupAside = setup && (
    <GoogleClientSetup
      refused={googleClient?.refused !== undefined}
      onKept={setupKept}
      onCancel={cancelSetup}
    />
  );

  const { codeHosts, connections: others, inbox } = splitIntegrations(view.integrations);
  // The first mate's computer as its group and its rows name it: this computer here, its name on a computer that controls it.
  const homeName = firstMateName ?? m.placeThisComputer();
  const homeWhere = m.placeOn({ computer: homeName });
  const hostNames = [...new Set(codeHosts.map((integration) => integration.name))];
  const githubAddable = view.addable.find((entry) => entry.kind === "github");

  const connectionBlock = (integration: IntegrationView, place: IntegrationRowPlace) => {
    const client = integration.kind === "google" ? googleState : undefined;
    const forge =
      integration.host || integration.kind === "github"
        ? forges.signIns.find((row) => row.host === (integration.host ?? INTEGRATIONS_SIGN_IN_HOST))
        : undefined;
    return (
      <div key={integration.id} {...(forge ? { "data-forge-block": "" } : {})}>
        <IntegrationRow
          integration={integration}
          place={place}
          client={client}
          onClient={
            (client?.next === "open" || client?.next === "turn-on") && client.link
              ? () => {
                  googleReturn.pressed();
                  void window.infinitary.app.openExternal(client.link ?? "");
                }
              : client?.next === "sign-in-again"
                ? () => beginSignIn(integration.kind)
                : openSetup
          }
          way={forge?.way}
          clientChecking={client !== undefined && googleReturn.checking}
          open={open === integration.id}
          busy={
            integration.kind === "github"
              ? starting
              : integration.kind === "mcp"
                ? mcpWait === integration.id
                : browser === integration.kind
          }
          onToggle={() => {
            setEditing(null);
            setOpen((current) => (current === integration.id ? null : integration.id));
          }}
          onEditCommand={
            integration.runsRevision && integration.runs && editing?.id !== integration.id
              ? (trigger) => {
                  setEditing({ id: integration.id, trigger });
                  setOpen(integration.id);
                }
              : undefined
          }
          onSignIn={
            integration.kind === "github"
              ? signIn
              : integration.kind === "mcp"
                ? () => mcpSignInAgain(integration.id)
                : integration.host
                  ? () => hostSignIn.connect(integration.host ?? "")
                  : () => beginSignIn(integration.kind)
          }
          onCheck={() => change(() => window.infinitary.integrations.check(integration.id))}
          onPause={(paused) => configure(integration.id, { paused })}
          onRemove={() => change(() => window.infinitary.integrations.remove(integration.id))}
        />
        {(integration.held || integration.blocked) && (
          <p className="fm-integrations-renamed" data-integration-held={integration.id}>
            {!integration.blocked
              ? m.integrationsMcpHeldDetail()
              : integration.kind === "google"
                ? m.integrationsGoogleBlockedDetail()
                : m.integrationsMcpBlockedDetail()}
          </p>
        )}
        {integration.renamed && (
          <p className="fm-integrations-renamed" data-integration-renamed={integration.id}>
            {integrationRenameWords(integration.renamed)}
          </p>
        )}
        {client && (
          <p className="fm-integrations-renamed" data-integration-client-detail={integration.id}>
            {googleReturn.detail ?? client.detail}
          </p>
        )}
        {integration.kind === "google" && (
          <p
            className="fm-integrations-renamed"
            role="status"
            aria-live="polite"
            data-integration-client-cleared={integration.id}
          >
            {googleReturn.cleared}
          </p>
        )}
        {open === integration.id &&
          editing?.id === integration.id &&
          integration.runsRevision &&
          integration.runs && (
            <McpCommandEditor
              runs={integration.runs}
              revision={integration.runsRevision}
              onClose={() => {
                setEditing(null);
                focusWithRing(editing.trigger);
              }}
              onSave={async (runs, expected) => {
                const next = await window.infinitary.integrations.configure(integration.id, {
                  runs,
                  expected,
                });
                if (!next.refreshPending) setView(next);
                setError(next.refreshPending ? m.integrationsMcpEditRefreshPending() : null);
              }}
            />
          )}
        {open === integration.id && (
          <IntegrationActions
            integration={integration}
            places={places}
            onForget={(action, scope) => {
              setError(null);
              window.infinitary.integrations
                .forgetPlace(integration.id, action, scope)
                .then(setPlaces)
                .catch((caught: unknown) =>
                  setError(caught instanceof Error ? caught.message : String(caught)),
                );
            }}
            onRule={(name, allowed) =>
              change(() =>
                window.infinitary.integrations.rule(
                  integration.id,
                  name,
                  allowed,
                  integration.runsRevision,
                ),
              )
            }
            onAction={(name, enabled) =>
              configure(integration.id, { actions: { [name]: enabled } })
            }
          />
        )}
        {open === integration.id &&
          integration.kind === "mcp" &&
          integration.runs &&
          editing?.id !== integration.id && (
            // The whole command, which the row's line never draws: it can hold a key's name or a path.
            <p className="fm-integrations-runs inf-mono" data-integration-runs={integration.id}>
              {integration.runs}
            </p>
          )}
        {open === integration.id && integration.secrets && (
          <IntegrationKeys
            integration={integration}
            onSave={(slot, value) =>
              change(() => window.infinitary.integrations.secret(integration.id, slot, value))
            }
          />
        )}
        {forge && <CommitsAs connection={forge} hostName={integration.name} where={homeWhere} />}
        {integration.host && hostSignIn.asideFor(integration.host)}
        {integration.kind === "github" && aside}
        {integration.kind === "google" && setupAside}
        {notice === integration.kind && noticeAside}
        {browser === integration.kind && browserAside}
        {mcpWait === integration.id && mcpSignInWait && (
          <div className="fm-connect-aside fm-forges-aside">{mcpSignInWait}</div>
        )}
      </div>
    );
  };

  const homeFoot = (githubAddable ||
    hostSignIn.hasChips ||
    hostSignIn.footOpen ||
    (!github && aside)) && (
    <>
      {(githubAddable || hostSignIn.hasChips) && (
        <div className="fm-connect-chips" data-connect-chips="foot">
          {githubAddable && (
            <span data-integration-add="github" style={{ display: "contents" }}>
              <HostChip
                host={{ host: INTEGRATIONS_SIGN_IN_HOST, name: githubAddable.name }}
                busy={starting || forges.flow?.host === INTEGRATIONS_SIGN_IN_HOST}
                onConnect={signIn}
              />
            </span>
          )}
          {hostSignIn.chips}
        </div>
      )}
      {hostSignIn.foot}
      {!github && aside}
    </>
  );

  const connectionKinds = view.addable.filter(
    (entry) =>
      !isServerIntegration(entry.kind) && entry.kind !== "inbox" && entry.kind !== "github",
  );
  const mcpAddable = view.addable.some((entry) => entry.kind === "mcp");
  const connectionsFootOpen =
    connectionKinds.length > 0 ||
    adding ||
    (setup && !googleRow) ||
    (notice !== null && !view.integrations.some((row) => row.kind === notice)) ||
    (browser !== null && !view.integrations.some((row) => row.kind === browser));

  return (
    <section
      data-integrations=""
      style={{ display: "flex", flexDirection: "column", gap: ROW_GAP }}
    >
      <div>
        <div style={{ fontSize: "var(--text-md)", color: "var(--fg-1)", fontWeight: 500 }}>
          {INTEGRATIONS_WORDS.title}
        </div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-3)", marginTop: LABEL_GAP }}>
          {INTEGRATIONS_WORDS.intro}
        </div>
      </div>
      <SettingError error={error} />
      {/* Each computer's own sign-ins where projects live, the first mate's computer first (docs/forge.md, "A computer's own sign-in"). */}
      <section
        className="fm-forges-box"
        data-integrations-list=""
        data-forge-places=""
        aria-labelledby={`${ids}-places`}
      >
        <div className="fm-private-sites-head">
          <div id={`${ids}-places`} className="fm-integrations-inbox-title">
            {m.settingsIntegrationsPlacesTitle()}
          </div>
          <p className="fm-integrations-door-lead">{m.settingsIntegrationsPlacesLead()}</p>
        </div>
        <ComputerGroup
          id="home"
          label={homeName}
          line={
            hostNames.length > 0
              ? m.settingsIntegrationsHomeLine({
                  count: hostNames.length,
                  hosts: formatList(hostNames),
                })
              : m.settingsIntegrationsHomeLineNone()
          }
          foot={homeFoot}
        >
          {codeHosts.map((integration) =>
            connectionBlock(integration, { codeHost: true, where: homeWhere }),
          )}
        </ComputerGroup>
        <DeviceForgeRows />
      </section>
      <section
        className="fm-forges-box"
        data-integrations-connections=""
        aria-labelledby={`${ids}-connections`}
      >
        <div className="fm-private-sites-head">
          <div id={`${ids}-connections`} className="fm-integrations-inbox-title">
            {m.settingsIntegrationsConnectionsTitle()}
          </div>
          <p className="fm-integrations-door-lead">{m.settingsIntegrationsConnectionsLead()}</p>
        </div>
        {loaded && codeHosts.length === 0 && others.length === 0 && (
          <div className="fm-forges-quiet" data-integrations-quiet="">
            {INTEGRATIONS_WORDS.quiet}
          </div>
        )}
        {others.map((integration) => connectionBlock(integration, { where: homeWhere }))}
        {connectionsFootOpen && (
          <div className="fm-forges-add">
            {connectionKinds.length > 0 && (
              <div className="fm-connect-chips" data-connect-chips="connections">
                {connectionKinds.map((kind) => (
                  <span
                    key={kind.kind}
                    data-integration-add={kind.kind}
                    style={{ display: "contents" }}
                  >
                    {kind.kind === "mcp" ? (
                      <button
                        ref={addChip}
                        type="button"
                        className="fm-connect-chip"
                        aria-label={INTEGRATIONS_MCP_WORDS.title}
                        aria-expanded={adding && slackSetup === null}
                        onClick={() => openMcpForm(null)}
                      >
                        {plusIcon}
                        <span>{INTEGRATIONS_MCP_WORDS.add}</span>
                      </button>
                    ) : kind.kind === "google" && googleNeedsSetup ? (
                      <button
                        type="button"
                        className="fm-connect-chip"
                        data-forge-chip={kind.kind}
                        aria-expanded={setup}
                        disabled={browser === kind.kind}
                        onClick={openSetup}
                      >
                        {plusIcon}
                        <span>{kind.name}</span>
                      </button>
                    ) : (
                      <HostChip
                        host={{ host: kind.kind, name: kind.name }}
                        busy={browser === kind.kind}
                        onConnect={() => beginSignIn(kind.kind)}
                      />
                    )}
                  </span>
                ))}
                {mcpAddable &&
                  MCP_SIGN_IN_PICKS.filter(
                    (pick) =>
                      !view.integrations.some(
                        (row) => row.kind === "mcp" && row.runs === pick.runs,
                      ),
                  ).map((pick) => (
                    <button
                      key={pick.runs}
                      type="button"
                      className="fm-connect-chip"
                      data-integration-mcp-pick={pick.name}
                      aria-label={m.integrationsMcpAdd({ name: pick.name })}
                      onClick={() => openMcpForm({ server: pick, go: true })}
                    >
                      {plusIcon}
                      <span>{pick.name}</span>
                    </button>
                  ))}
                {/* Slack signs in only with the team's own app; a second workspace adds another row. */}
                {mcpAddable && (!isView(thisMac) || thisMac.mcpOwnApps === true) && (
                  <button
                    ref={slackChip}
                    type="button"
                    className="fm-connect-chip"
                    data-integration-slack=""
                    aria-label={m.integrationsMcpAdd({ name: SLACK_NAME })}
                    aria-expanded={adding && slackSetup !== null}
                    onClick={() => openSlackSetup({})}
                  >
                    {plusIcon}
                    <span>{SLACK_NAME}</span>
                  </button>
                )}
              </div>
            )}
            {adding && slackSetup && (
              <SlackSetup
                key={mcpForm.current}
                name={slackSetup.name}
                attempts={!isView(thisMac) || thisMac.signInAttempts === true}
                waiting={formWait}
                onSigningIn={formSigningIn}
                onAdded={formAdded}
                onCancel={formCancel}
              />
            )}
            {adding && !slackSetup && (
              <McpAddForm
                key={mcpForm.current}
                preset={mcpPreset}
                attempts={!isView(thisMac) || thisMac.signInAttempts === true}
                ownApps={!isView(thisMac) || thisMac.mcpOwnApps === true}
                waiting={formWait}
                onSigningIn={formSigningIn}
                onAdded={formAdded}
                onCancel={formCancel}
              />
            )}
            {!googleRow && setupAside}
            {notice && !view.integrations.some((row) => row.kind === notice) && noticeAside}
            {browser && !view.integrations.some((row) => row.kind === browser) && browserAside}
          </div>
        )}
      </section>
      <InboxSection
        inbox={inbox}
        rules={inboxRules}
        loaded={loaded}
        onTurn={(on) => {
          // The switch is the inbox's pause once it is kept (INF-1567).
          if (inbox) configure(inbox.id, { paused: !on });
          else if (on) turnOnInbox();
        }}
        onLink={() => change(() => window.infinitary.integrations.linkInbox())}
      />
      {/* What task browsers may reach beyond public websites (docs/task-browser.md). */}
      <PrivateSitesSection />
      {(kept.length > 0 || inbox) && (
        // A section is 32 above, and the tab's column already spaces each child by 12.
        <div data-integrations-data="" style={{ marginTop: `calc(${SECTION_GAP} - ${ROW_GAP})` }}>
          <SectionLabel>{INTEGRATIONS_WORDS.data}</SectionLabel>
          <OutsideDataRow kept={kept} />
          {inbox && (
            <InboxDeleteRow
              onDelete={() =>
                window.infinitary.integrations.remove(inbox.id).then((next) => setView(next))
              }
            />
          )}
        </div>
      )}
    </section>
  );
}

/**
 * A kind's notice before its sign-in (INF-949; design skill
 * `components/integrations/IntegrationRow`): what it uses and where it
 * goes, then Accept, which starts the sign-in, beside Cancel, which asks
 * nothing. It takes the focus when it opens, so it is read from the top
 * and Tab reaches Accept; it never closes by itself.
 */
function IntegrationNoticeAside({
  kind,
  notice,
  there,
  onAccept,
  onCancel,
}: {
  kind: IntegrationKind;
  notice: IntegrationNotice;
  /**
   * On a computer that controls a first mate too old to take this sign-in
   * from here: the update it needs, in place of the accept.
   */
  there?: string;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div className="fm-connect-aside fm-forges-aside">
      <section
        ref={box}
        tabIndex={-1}
        className="fm-integrations-notice"
        data-integration-notice={kind}
        aria-labelledby={`${ids}-title`}
      >
        <div id={`${ids}-title`} className="fm-integrations-notice-title">
          {notice.title}
        </div>
        <p className="fm-integrations-notice-lead">{notice.lead}</p>
        {there && (
          <p className="fm-integrations-notice-lead" data-integration-notice-there="">
            {there}
          </p>
        )}
        {notice.groups.map((group, index) => (
          <div key={group.heading} className="fm-integrations-notice-group">
            <div id={`${ids}-${index}`} className="fm-integrations-notice-head">
              {group.heading}
            </div>
            <ul aria-labelledby={`${ids}-${index}`}>
              {group.items.map((item) => (
                <li key={item.text}>
                  {item.name && <span className="fm-integrations-notice-name">{item.name}</span>}
                  {item.text}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="fm-integrations-notice-closing">{notice.closing}</p>
        <div className="fm-forges-aside-actions">
          <Button variant="primary" size="sm" onClick={onAccept} disabled={there !== undefined}>
            {notice.accept}
          </Button>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {notice.cancel}
          </Button>
        </div>
      </section>
    </div>
  );
}

/**
 * The address the browser ended on, pasted, for a sign-in whose return this
 * computer could not catch: sent to the first mate's computer, which hands
 * it to the waiting sign-in; its refusal shows under the field.
 */
function ReturnPaste({ mac, id, name }: { mac: ViewMac; id: string; name: string }) {
  const [typed, setTyped] = useState("");
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!typed.trim()) return;
    setSending(true);
    setRefusal(null);
    window.infinitary.integrations
      .signInReturn(id, typed.trim())
      .then(({ status }) => {
        if (status !== 200) setRefusal(RETURN_PASTE_WORDS.refused);
      })
      .catch((caught: unknown) =>
        setRefusal(caught instanceof Error ? caught.message : String(caught)),
      )
      .finally(() => setSending(false));
  };
  return (
    <form data-integration-return-paste="" onSubmit={send}>
      <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
        {RETURN_PASTE_WORDS.lead(name)}
      </div>
      <div
        style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}
      >
        <div style={{ flex: 1, minWidth: 200 }}>
          <Input
            mono
            value={typed}
            placeholder={RETURN_PASTE_WORDS.placeholder}
            onChange={(event) => setTyped(event.target.value)}
            aria-label={RETURN_PASTE_WORDS.label(name)}
          />
        </div>
        <Button variant="primary" size="sm" type="submit" disabled={!typed.trim() || sending}>
          {RETURN_PASTE_WORDS.send(mac)}
        </Button>
      </div>
      {refusal && (
        <div
          role="alert"
          style={{ fontSize: "var(--text-sm)", color: "var(--danger)", marginTop: 8 }}
        >
          {refusal}
        </div>
      )}
    </form>
  );
}

/**
 * An open row's actions: what each does, its rule, and its switch; then
 * what it can tell - an MCP server's "A resource changed" - which a rule
 * in Automation listens to.
 */
function IntegrationActions({
  integration,
  places,
  onForget,
  onAction,
  onRule,
}: {
  integration: IntegrationView;
  places: IntegrationPlacesView;
  onForget: (action: string, scope: string) => void;
  onAction: (name: string, enabled: boolean) => void;
  onRule: (name: string, allowed: boolean) => void;
}) {
  const asker = integration.asker;
  return (
    <>
      <AskerLine integration={integration} />
      <ul
        className="fm-integrations-actions"
        aria-label={m.settingsIntegrationsActionsLabel({ name: integration.name })}
        data-integration-actions={integration.id}
      >
        {integration.actions.map((action) => (
          <Fragment key={action.name}>
            <li data-integration-action={action.name}>
              <span className="fm-integrations-action-label">
                {action.label}
                {action.blocked && (
                  <span
                    className="fm-integrations-action-blocked"
                    data-integration-action-blocked={action.name}
                  >
                    {m.integrationsMcpBlocked()}
                  </span>
                )}
              </span>
              <Badge tone="outline">{INTEGRATION_EFFECT_WORDS[action.effect]}</Badge>
              <ActionRule action={action} asker={asker} onRule={onRule} />
              <Switch
                checked={action.enabled}
                aria-label={`${action.label} on`}
                onChange={(enabled) => onAction(action.name, enabled)}
              />
            </li>
            <ActionPlaceKept action={action} asker={asker} />
            <ActionPlaces
              integration={integration}
              action={action.name}
              places={places.places}
              onForget={onForget}
            />
          </Fragment>
        ))}
        {integration.events?.map((event) => (
          <li key={`event-${event.name}`} data-integration-event={event.name}>
            <span className="fm-integrations-action-label">
              {integrationEventLabel(integration, event)}
            </span>
            <Badge tone="outline">{INTEGRATIONS_MCP_WORDS.events}</Badge>
            <span />
            <span />
          </li>
        ))}
      </ul>
      <TaskYeses integration={integration} tasks={places.tasks} />
    </>
  );
}

/**
 * The box of the captain's own command, `infinitary-axi`, in the inbox's
 * place (docs/axi-commands.md, "Infinitary from your terminal"; INF-1894),
 * kept as the inbox's box was (docs/integrations.md, "The inbox"; the
 * captain's reply on INF-1214: "it should be its own section, and default
 * it's off, and we tell the user what it is, and that they can turn it
 * on"): its name, what it is and a switch, then, while it is on, the line
 * to copy, one note, and whether a rule tells the first mate. The switch is
 * the connection's pause (INF-1567, direction C): off, the notes and the key
 * stay and scripts get an error.
 */
function InboxSection({
  inbox,
  rules,
  loaded,
  onTurn,
  onLink,
}: {
  inbox: IntegrationView | undefined;
  rules: readonly AutomationRule[] | null;
  loaded: boolean;
  onTurn: (on: boolean) => void;
  onLink: () => void;
}) {
  const firstMateName = useFirstMateName();
  const on = inbox !== undefined && !inbox.paused;
  const box = useRef<HTMLDivElement>(null);
  // A card or a panel that named the Inbox (`settingsItem` "inbox"): its
  // switch takes the keyboard, and turning it on stays the captain's click.
  const arrival = useShellStore(
    (s) => s.settingsItem?.section === "integrations" && s.settingsItem.item === "inbox",
  );
  useEffect(() => {
    if (!arrival || !loaded) return;
    useShellStore.getState().clearSettingsItem();
    const toggle = box.current?.querySelector<HTMLElement>('[role="switch"]');
    if (!toggle) return;
    toggle.scrollIntoView?.({ block: "nearest" });
    focusWithRing(toggle);
  }, [arrival, loaded]);
  return (
    <div
      ref={box}
      className="fm-forges-box fm-integrations-inbox"
      // Its place in the shared list (src/shared/settingsPlaces.ts), which a card lands on.
      data-setting="inbox"
      data-inbox-section={on ? "on" : "off"}
    >
      <div className="fm-integrations-inbox-head">
        <div>
          <div className="fm-integrations-inbox-title">{INBOX_WORDS.title}</div>
          <p className="fm-integrations-door-lead">
            {firstMateName === null
              ? INBOX_WORDS.intro
              : m.settingsIntegrationsCommandIntro({ computer: firstMateName })}
          </p>
        </div>
        <Switch checked={on} disabled={!loaded} aria-label={INBOX_WORDS.toggle} onChange={onTurn} />
      </div>
      {loaded && !on && (
        <p className="fm-integrations-door-note" data-inbox-off={inbox ? "kept" : "new"}>
          {inbox ? `${INBOX_WORDS.offKept} ${INBOX_WORDS.off}` : INBOX_WORDS.off}
        </p>
      )}
      {on && inbox.door && <InboxDoorPanel door={inbox.door} rules={rules} onLink={onLink} />}
    </div>
  );
}

/**
 * Whether a rule tells the first mate of a note (INF-1567, the captain's
 * q4: "the box then never says told at once when it is false"): a
 * turned-on rule listens; else one paused in Automation, named; else none.
 */
function inboxRuleLine(rules: readonly AutomationRule[]): {
  state: "told" | "paused" | "none";
  words: string;
} {
  if (rules.some((rule) => rule.state === "enabled" && rule.stopped === undefined))
    return { state: "told", words: INBOX_WORDS.told };
  const paused = rules.find((rule) => rule.state === "paused");
  if (paused)
    return { state: "paused", words: INBOX_WORDS.rulePaused(paused.name ?? INBOX_WORDS.ruleName) };
  return { state: "none", words: INBOX_WORDS.noRule };
}

/**
 * The inbox's open part (docs/integrations.md, "The inbox"; INF-1474, the
 * captain's wording B, shown whole on their reply to INF-1475): the line a
 * program runs, in full and copied with one press, and one note; then the
 * short name's link where the folder takes one or already holds it (the
 * captain's q4: nothing where it cannot be made); then whether a rule
 * tells the first mate, and what off does (INF-1567).
 */
function InboxDoorPanel({
  door,
  rules,
  onLink,
}: {
  door: IntegrationDoorView;
  rules: readonly AutomationRule[] | null;
  onLink: () => void;
}) {
  const { state, copy, status } = useCopyCode(door.line, true);
  const { link } = door;
  const rule = rules && inboxRuleLine(rules);
  return (
    <div className="fm-integrations-door" data-inbox-door={link.state}>
      <div className="fm-integrations-door-line">
        <code data-inbox-line="">{door.line}</code>
        <span>
          <Button
            variant="secondary"
            size="sm"
            pending={state === "copying"}
            pendingLabel={m.settingsIntegrationsCopying()}
            onClick={() => void copy()}
          >
            {INBOX_WORDS.copy}
          </Button>
          {status}
        </span>
      </div>
      <p className="fm-integrations-door-note" data-inbox-example-note="">
        {INBOX_WORDS.exampleNote}
      </p>
      {(link.state === "linked" || link.state === "offered") && (
        <div className="fm-integrations-door-link" data-inbox-link={link.state}>
          <span>
            {link.state === "linked"
              ? INBOX_WORDS.linked(link.path)
              : INBOX_WORDS.offered(link.path.slice(0, link.path.lastIndexOf("/")))}
          </span>
          {link.state === "offered" && (
            <Button variant="secondary" size="sm" onClick={onLink}>
              {INBOX_WORDS.link}
            </Button>
          )}
        </div>
      )}
      <p className="fm-integrations-door-note" data-inbox-setup="">
        {INBOX_WORDS.setup(link.state === "linked")}
      </p>
      {door.oldName && (
        <p className="fm-integrations-door-note" data-inbox-old-name="">
          {INBOX_WORDS.oldName(
            formatDateTime(door.oldName.at, { dateStyle: "medium", timeStyle: "short" }),
            door.oldName.cwd,
          )}
        </p>
      )}
      <p className="fm-integrations-door-lead" data-inbox-rule={rule?.state ?? "unread"}>
        {rule ? `${rule.words} ` : ""}
        {INBOX_WORDS.offKeeps}
      </p>
    </div>
  );
}

/**
 * The inbox's delete, in the Data section (INF-1567, direction C): every
 * note the person's scripts sent and the inbox's key go, and the inbox is
 * off. Armed on the first press and run on the second, as the Gmail and
 * Calendar content's delete is.
 */
function InboxDeleteRow({ onDelete }: { onDelete: () => Promise<void> }) {
  const [armed, setArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = () => {
    if (deleting) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setDeleting(true);
    setError(null);
    onDelete()
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : String(caught)),
      )
      .finally(() => {
        setDeleting(false);
        setArmed(false);
      });
  };
  return (
    <SettingRow
      id="delete-inbox-notes"
      title={INBOX_WORDS.deleteTitle}
      description={INBOX_WORDS.deleteLead}
      error={error}
      control={
        <Button
          variant={armed ? "danger" : "ghost"}
          size="sm"
          onClick={remove}
          pending={deleting}
          pendingLabel={INBOX_WORDS.pending}
        >
          {armed ? INBOX_WORDS.confirm : INBOX_WORDS.delete}
        </Button>
      }
    />
  );
}

/**
 * An open row's keys (docs/integrations.md, "Keys"): each slot its kind
 * declares, whether a value is kept, and a write-only field. The field
 * starts empty every time, and no call this component makes ever returns
 * a kept value.
 */
function IntegrationKeys({
  integration,
  onSave,
}: {
  integration: IntegrationView;
  onSave: (slot: string, value: string | null) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const words = INTEGRATION_SECRET_WORDS;
  const here = useHereAs();
  return (
    <div className="fm-integrations-keys" data-integration-keys={integration.id}>
      <div className="fm-integrations-keys-head">{words.heading}</div>
      <ul aria-label={`${integration.name} ${words.heading.toLowerCase()}`}>
        {(integration.secrets ?? []).map((slot) => {
          const draft = drafts[slot.name] ?? "";
          const save = () => {
            if (!draft.trim()) return;
            onSave(slot.name, draft);
            setDrafts((all) => ({ ...all, [slot.name]: "" }));
          };
          return (
            <li key={slot.name} data-integration-key={slot.name} data-kept={slot.kept}>
              <span className="fm-integrations-action-label">{slot.label}</span>
              <span className="fm-forges-state" data-tone={slot.kept ? undefined : "danger"}>
                {slot.kept ? here(words.kept) : words.missing}
              </span>
              <form
                className="fm-integrations-key-entry"
                onSubmit={(event) => {
                  event.preventDefault();
                  save();
                }}
              >
                <Input
                  type="password"
                  mono
                  autoComplete="off"
                  aria-label={slot.label}
                  placeholder={words.placeholder}
                  value={draft}
                  onChange={(event) =>
                    setDrafts((all) => ({ ...all, [slot.name]: event.target.value }))
                  }
                />
                <Button variant="primary" size="sm" disabled={!draft.trim()} onClick={save}>
                  {slot.kept ? words.replace : words.save}
                </Button>
                {slot.kept && (
                  <Button variant="ghost" size="sm" onClick={() => onSave(slot.name, null)}>
                    {words.remove}
                  </Button>
                )}
              </form>
            </li>
          );
        })}
      </ul>
      <p className="fm-integrations-keys-note">{here(words.stays)}</p>
    </div>
  );
}
