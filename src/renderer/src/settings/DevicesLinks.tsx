import { type AbilityChoice, type DeviceAbility, grantOf } from "@shared/deviceAbilities";
import { HERE } from "@shared/deviceNames";
import {
  type DeviceAddresses,
  type DeviceInvite,
  firewallWords,
  type HomeFirewall,
  LINK_SAY,
  parsePairingLink,
  phoneRouteWords,
} from "@shared/devices";
import { formatDate, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { phoneAppStores } from "@shared/sitePages";
import { TAILSCALE_CONSOLE_DNS_URL, type TailscaleStatus } from "@shared/tailscale";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Button, focusWithRing, Switch } from "../design";
import { useHereAs, useSaidAs } from "../devices/useFirstMatePlace";
import type { DevicesTabViewProps, LinkPanel, PhoneStep } from "./devicesState";
import {
  type DevicePanelMake,
  linkTimeLeft,
  PANEL_WORDS,
  WAYS_WORDS,
  wayCount,
} from "./devicesWords";
import { tailnetStanding } from "./deviceTailnet";
import { PhoneCode } from "./PhoneCode";
import { SectionLabel, SettingError, SettingRow } from "./settingRows";

/**
 * Links and commands in Settings -> Devices (design skill
 * `components/devices/DevicesTab`): the panel that holds an open one, says
 * it joined or expired; how other devices find this computer, with a Copy
 * for each; and what a home's firewall may keep out.
 */

/** The home's own firewall that may keep devices out: a Linux home's, or a Windows home's. */
export function homeFirewallOf(
  addresses: DeviceAddresses | null | undefined,
): HomeFirewall | undefined {
  return addresses?.firewall ?? addresses?.windowsFirewall;
}

export function panelForAnotherComputer(panel: LinkPanel | null): boolean {
  return panel?.state === "open" && panel.make !== "user-command";
}

/**
 * A home's firewall that may keep its other computers out (design
 * skill `components/devices/DevicesTab`, "A home's firewall"): two
 * lines in `--warn`, and the way to let them in.
 */
export function FirewallLine({
  firewall,
  under = "panel",
}: {
  firewall: HomeFirewall;
  under?: "panel" | "address";
}) {
  const here = useHereAs();
  const { lines, way } = firewallWords(firewall);
  return (
    <div
      className="fm-devices-firewall"
      data-device-firewall={firewall.name}
      data-under={under}
      role="note"
    >
      <div className="fm-devices-firewall-say">{here(lines.join(" "))}</div>
      <code className="fm-devices-firewall-way">{way}</code>
    </div>
  );
}

function wayState(count: number, on: boolean): { text: string; tone?: "busy" } {
  if (!on) return { text: WAYS_WORDS.off };
  if (count > 0) return { text: wayCount(count), tone: "busy" };
  return { text: WAYS_WORDS.ready };
}

export function WaysSection({
  addresses,
  devices,
  busy,
  onCopyWay,
  tailscale,
  tailscaleBusy,
  onToggleTailscale,
  onLogoutTailscale,
  onOpenExternal,
  tailnets,
  homePlace,
}: DevicesTabViewProps) {
  const here = useHereAs();
  if (!addresses) return null;
  const local = addresses.addresses.filter((entry) => entry.network === "local");
  const priv = addresses.addresses.filter((entry) => entry.network === "private");
  const tailscaleRunning = tailscale?.enabled === true && tailscale.state === "running";
  const none = local.length === 0 && priv.length === 0 && !tailscaleRunning;
  const herePlace = here(HERE.this);
  const fromView = herePlace !== HERE.this;
  const tailscaleRow = tailscale ? (
    <TailscaleWayRow
      tailscale={tailscale}
      busy={tailscaleBusy === true}
      onToggle={onToggleTailscale}
      onLogout={onLogoutTailscale}
      onOpenExternal={onOpenExternal}
      standing={tailnets ? tailnetStanding(tailnets.home, homePlace ?? herePlace) : undefined}
      {...(fromView
        ? {
            title: m.settingsDevicesTailscaleOnPlace({ place: herePlace }),
            switchLabel: m.settingsDevicesTailscaleSwitchOnPlace({ place: herePlace }),
            offSummary: m.settingsDevicesTailscaleOffPlace({ place: herePlace }),
            needsLoginSummary: m.settingsDevicesTailscaleNeedsLoginPlace({ place: herePlace }),
          }
        : {})}
    />
  ) : null;
  const localRow = (
    <WayRow
      on={local.length > 0}
      title={m.settingsDevicesLocalAddress()}
      detail={
        local.length > 0
          ? [
              ...local.map((entry) => entry.address),
              ...(addresses.name ? [addresses.name] : []),
            ].join(" · ")
          : undefined
      }
      line={local.length > 0 ? WAYS_WORDS.localLine : WAYS_WORDS.localOff}
      state={wayState(
        devices.filter((device) => device.reachedOn === "local").length,
        local.length > 0,
      )}
      way="local"
      key="local"
    />
  );
  const privateRow = (
    <WayRow
      on={priv.length > 0}
      title={priv.length > 0 ? m.settingsDevicesPreferredAddress() : WAYS_WORDS.privateOffTitle}
      detail={priv.map((entry) => entry.address).join(" · ") || undefined}
      line={priv.length > 0 ? WAYS_WORDS.privateLine : WAYS_WORDS.privateOff}
      state={wayState(
        devices.filter((device) => device.reachedOn === "private").length,
        priv.length > 0,
      )}
      way="private"
      key="private"
    />
  );
  return (
    <>
      {none ? (
        <>
          <SettingRow
            id="device-address"
            title={m.settingsDevicesAddressTitle()}
            description={here(WAYS_WORDS.noNetwork)}
            control={
              <span className="fm-devices-address">
                {/* Named only from a view; here it is one worded phrase, never English glued in. */}
                {here(HERE.this) === HERE.this
                  ? m.settingsDevicesAddressOnlyHere()
                  : m.settingsDevicesAddressOnly({ place: here(HERE.this) })}
              </span>
            }
          />
          {tailscaleRow}
        </>
      ) : (
        <div data-device-ways="">
          {priv.length > 0 && privateRow}
          {localRow}
          {priv.length === 0 && privateRow}
          {tailscaleRow}
          <WayRow
            on={false}
            title={WAYS_WORDS.internet}
            line={here(WAYS_WORDS.internetLine)}
            state={wayState(0, false)}
            way="internet"
          />
          <div className="fm-devices-ways-foot">
            <p>{WAYS_WORDS.foot}</p>
            <div className="fm-devices-ways-actions">
              <Button
                size="sm"
                variant="secondary"
                disabled={busy === "link"}
                onClick={() => onCopyWay("link")}
              >
                {WAYS_WORDS.copyLink}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy === "link"}
                onClick={() => onCopyWay("command")}
              >
                {WAYS_WORDS.copyCommand}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function TailscaleWayRow({
  tailscale,
  busy,
  onToggle,
  onLogout,
  onOpenExternal,
  title,
  switchLabel,
  offSummary,
  needsLoginSummary,
  unavailableSummary,
  standing,
}: {
  tailscale: TailscaleStatus;
  busy: boolean;
  onToggle?: (enabled: boolean) => void;
  onLogout?: () => void;
  onOpenExternal?: (url: string) => void;
  title?: string;
  switchLabel?: string;
  offSummary?: string;
  needsLoginSummary?: string;
  unavailableSummary?: string;
  /**
   * Where it stands on Tailscale beyond its own switch (docs/devices.md, "Who
   * is on Tailscale"): a gap in the warning color, or on through the Tailscale
   * app. Said in place of the off summary, and under a running one's facts.
   */
  standing?: { text: string; warn: boolean } | undefined;
}) {
  const running = tailscale.enabled && tailscale.state === "running";
  const detailParts: string[] = [];
  if (running) {
    if (tailscale.dnsName) detailParts.push(tailscale.dnsName);
    else if (tailscale.deviceName) detailParts.push(tailscale.deviceName);
    for (const ip of tailscale.ips) {
      if (!ip.includes(":")) detailParts.push(ip);
    }
  }
  const metaParts: string[] = [];
  if (running && tailscale.account) {
    metaParts.push(m.settingsDevicesTailscaleAccount({ account: tailscale.account }));
  }
  if (running && tailscale.keyExpiry) {
    const expiryDate = new Date(tailscale.keyExpiry);
    if (!Number.isNaN(expiryDate.getTime())) {
      metaParts.push(m.settingsDevicesTailscaleKeyExpiry({ when: formatDate(expiryDate) }));
    }
  }
  const magicOff = running && tailscale.magicDnsEnabled === false;
  const httpsOff = running && tailscale.httpsEnabled === false;
  const dnsWarning =
    magicOff && httpsOff
      ? m.settingsDevicesTailscaleMagicDnsAndHttpsOff()
      : magicOff
        ? m.settingsDevicesTailscaleMagicDnsOff()
        : httpsOff
          ? m.settingsDevicesTailscaleHttpsOff()
          : null;

  const unavailableText = unavailableSummary ?? m.settingsDevicesTailscaleUnavailable();
  let summary = !tailscale.available
    ? unavailableText
    : (offSummary ?? m.settingsDevicesTailscaleOff());
  if (tailscale.enabled) {
    if (tailscale.state === "starting") summary = m.settingsDevicesTailscaleStarting();
    else if (tailscale.state === "needs-login")
      summary = needsLoginSummary ?? m.settingsDevicesTailscaleNeedsLogin();
    else if (tailscale.state === "running") summary = metaParts.join(" · ");
    else if (tailscale.state === "error") {
      summary = tailscale.available ? m.settingsDevicesTailscaleError() : unavailableText;
    }
  }

  return (
    <div
      className="fm-devices-row"
      data-device-way="tailscale"
      data-on={running ? "yes" : "no"}
      data-tailscale-state={tailscale.state}
    >
      <span
        className="fm-devices-dot"
        data-tone={
          running && !standing?.warn
            ? "ok"
            : standing?.warn || tailscale.state === "needs-login" || tailscale.state === "error"
              ? "warn"
              : standing
                ? "ok"
                : undefined
        }
      />
      <span className="fm-devices-text">
        <span className="fm-devices-name">{title ?? m.settingsDevicesTailscaleTitle()}</span>
        {detailParts.length > 0 && (
          <span className="fm-devices-detail">{detailParts.join(" · ")}</span>
        )}
        {summary && !(standing && !tailscale.enabled) && (
          <span className="fm-devices-summary">{summary}</span>
        )}
        {standing && (!tailscale.enabled || running) && (
          <span
            className="fm-devices-summary"
            data-tailscale-standing={standing.warn ? "gap" : "on"}
            data-tone={standing.warn ? "warn" : undefined}
          >
            {standing.text}
          </span>
        )}
        {tailscale.state === "needs-login" && tailscale.authUrl && onOpenExternal && (
          <span className="fm-devices-tailscale-actions" data-tailscale-sign-in="">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (tailscale.authUrl) onOpenExternal(tailscale.authUrl);
              }}
            >
              {m.settingsDevicesTailscaleSignIn()}
            </Button>
          </span>
        )}
        {dnsWarning && (
          <span className="fm-devices-tailscale-warn" data-tailscale-dns-warning="">
            <span>{dnsWarning}</span>
            {onOpenExternal && (
              <span data-tailscale-console="">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onOpenExternal(TAILSCALE_CONSOLE_DNS_URL)}
                >
                  {m.settingsDevicesTailscaleConsoleLink()}
                </Button>
              </span>
            )}
          </span>
        )}
        {running && onLogout && (
          <span className="fm-devices-tailscale-actions" data-tailscale-sign-out="">
            <Button size="sm" variant="ghost" disabled={busy} onClick={onLogout}>
              {m.settingsDevicesTailscaleSignOut()}
            </Button>
          </span>
        )}
      </span>
      <Switch
        checked={tailscale.enabled}
        disabled={busy || (!tailscale.enabled && !tailscale.available)}
        aria-label={switchLabel ?? m.settingsDevicesTailscaleSwitchLabel()}
        onChange={(checked) => onToggle?.(checked)}
      />
    </div>
  );
}

function WayRow({
  on,
  title,
  detail,
  line,
  state,
  way,
}: {
  on: boolean;
  title: string;
  detail?: string;
  line: string;
  state: { text: string; tone?: "busy" };
  way: string;
}) {
  return (
    <div className="fm-devices-row" data-device-way={way} data-on={on ? "yes" : "no"}>
      <span className="fm-devices-dot" data-tone={on ? "ok" : undefined} />
      <span className="fm-devices-text">
        <span className="fm-devices-name">{title}</span>
        {detail && <span className="fm-devices-detail">{detail}</span>}
        <span className="fm-devices-summary">{line}</span>
      </span>
      <span className="fm-devices-state" data-tone={state.tone}>
        {state.text}
      </span>
    </div>
  );
}

/** The panel an Add press waits for: an open link or command by its own id, or the phone's first step. */
function panelShown(panel: LinkPanel | null): string | null {
  if (panel?.state === "app") return "app";
  if (panel?.state === "open") return panel.invite.id;
  return null;
}

/**
 * The Add presses in the tab's foot, and the two other ways under + A
 * computer, open their panel at the top of the tab (docs/devices.md), which a
 * scrolled tab holds out of view. Once the panel a press asked for is drawn,
 * this brings it into view and moves focus to its first control: the phone's
 * step row, or Copy link or Copy command. The ring follows the press: the
 * pressed button shows it only when a key pressed it, and it is read at the
 * press because making a link disables that button, which drops its focus.
 */
export function usePanelReveal({
  panel,
  busy,
  onMake,
  onPhoneStep,
}: Pick<DevicesTabViewProps, "panel" | "busy" | "onMake" | "onPhoneStep">) {
  const tab = useRef<HTMLDivElement>(null);
  const shown = panelShown(panel);
  const [asked, setAsked] = useState<{ from: string | null; ring: boolean } | null>(null);
  useEffect(() => {
    if (!asked) return;
    // Still making the one asked for: the panel shown is the one from before the press.
    if (busy === "link" && shown === asked.from) return;
    setAsked(null);
    const drawn = shown
      ? tab.current?.querySelector<HTMLElement>(":scope > .fm-devices-panel")
      : null;
    if (!drawn) return;
    drawn.scrollIntoView({ block: "nearest" });
    const first = drawn.querySelector<HTMLElement>(
      '[data-phone-steps] [tabindex="0"], [data-device-copy-line] button',
    );
    if (!first) return;
    if (asked.ring) focusWithRing(first, { preventScroll: true });
    else {
      const quiet: FocusOptions & { focusVisible: boolean } = {
        preventScroll: true,
        focusVisible: false,
      };
      first.focus(quiet);
    }
  }, [asked, shown, busy]);
  const ask = () =>
    setAsked({ from: shown, ring: document.activeElement?.matches(":focus-visible") === true });
  return {
    tab,
    onMake: (what: DevicePanelMake, abilities?: AbilityChoice) => {
      ask();
      onMake(what, abilities);
    },
    onPhoneStep: (step: PhoneStep) => {
      ask();
      onPhoneStep(step);
    },
  };
}

export function LinkPanelView({
  panel,
  now,
  busy,
  addresses,
  onStop,
  onDone,
  onMake,
  onPhoneStep,
}: DevicesTabViewProps) {
  const here = useHereAs();
  const saidHere = useSaidAs();
  if (!panel) return null;
  if (panel.state === "joined")
    return (
      <div className="fm-devices-panel" data-panel-state="joined" role="status">
        <span className="fm-devices-dot" data-tone="ok" />
        <div style={{ flex: 1 }}>
          <div style={{ color: "var(--fg-1)" }}>
            {panel.said ? saidHere(panel.said) : here(panel.line)}
          </div>
          {panel.work && (
            <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
              {m.settingsDevicesJoinedGiveProject()}
            </div>
          )}
        </div>
        <Button variant="ghost" size="sm" onClick={onDone}>
          {m.settingsDevicesDone()}
        </Button>
      </div>
    );
  if (panel.state === "expired")
    return (
      <div className="fm-devices-panel" data-panel-state="expired" role="status">
        <div style={{ flex: 1 }}>
          <div style={{ color: "var(--fg-1)" }}>
            {panel.make === "phone"
              ? m.settingsDevicesExpiredPhone()
              : PANEL_WORDS[panel.make].thing === "command"
                ? m.settingsDevicesExpiredCommand()
                : m.settingsDevicesExpiredLink()}
          </div>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
            {panel.make === "phone"
              ? m.settingsDevicesExpiredPhoneReady()
              : m.settingsDevicesExpiredComputerReady()}
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy === "link"}
          onClick={() => onMake(panel.make, panel.can ? grantOf(panel.can) : undefined)}
        >
          {m.settingsDevicesMakeNewOne()}
        </Button>
      </div>
    );
  if (panel.state === "app" || panel.make === "phone")
    return (
      <PhonePanel
        panel={panel}
        now={now}
        busy={busy}
        firewall={homeFirewallOf(addresses)}
        onStop={onStop}
        onDone={onDone}
        onPhoneStep={onPhoneStep}
      />
    );
  return (
    <OpenLink
      key={panel.invite.id}
      invite={panel.invite}
      make={panel.make}
      now={now}
      startCopied={panel.copied === true}
      firewall={panelForAnotherComputer(panel) ? homeFirewallOf(addresses) : undefined}
      onStop={onStop}
    />
  );
}

type OpenLinkProps = {
  invite: DeviceInvite;
  make: DevicePanelMake;
  now: number;
  firewall: HomeFirewall | undefined;
  /** The section's Copy button already copied it, so the panel opens reading Copied. */
  startCopied?: boolean;
  onStop: () => void;
};

function OpenLink(props: OpenLinkProps) {
  const words = PANEL_WORDS[props.make];
  return (
    <div className="fm-devices-panel" data-panel-state="open" data-panel-holds={words.thing}>
      <SectionLabel>{words.label}</SectionLabel>
      <LinkBody {...props} />
    </div>
  );
}

/**
 * A phone's panel (components/devices/PhoneView): two steps, one code at a
 * time. Getting the app shows a code the phone's camera opens the App Store
 * listing with; joining shows the one-use link's code. The step row stays
 * mounted across both, so the arrows keep focus as the step changes.
 */
function PhonePanel({
  panel,
  now,
  busy,
  firewall,
  onStop,
  onDone,
  onPhoneStep,
}: {
  panel: Extract<LinkPanel, { state: "app" | "open" }>;
  now: number;
  busy: DevicesTabViewProps["busy"];
  firewall: HomeFirewall | undefined;
  onStop: () => void;
  onDone: () => void;
  onPhoneStep: (step: PhoneStep) => void;
}) {
  const step: PhoneStep = panel.state === "app" ? "app" : "join";
  const id = useId();
  return (
    <div
      className="fm-devices-panel"
      data-panel-state={panel.state}
      data-panel-holds="link"
      data-phone-step={step}
    >
      <SectionLabel>{PANEL_WORDS.phone.label}</SectionLabel>
      <PhoneSteps
        step={step}
        panelId={id}
        busy={busy === "link"}
        onStep={(next) => {
          if (next !== step && busy !== "link") onPhoneStep(next);
        }}
      />
      <div role="tabpanel" id={id} aria-labelledby={`${id}-${step}`}>
        {panel.state === "app" ? (
          <>
            <PhoneStores />
            <div className="fm-devices-panel-foot">
              <Button size="sm" disabled={busy === "link"} onClick={() => onPhoneStep("join")}>
                {m.settingsDevicesPanelPhoneHaveApp()}
              </Button>
              <Button variant="ghost" size="sm" onClick={onDone}>
                {m.settingsDevicesCancel()}
              </Button>
            </div>
          </>
        ) : (
          <LinkBody
            key={panel.invite.id}
            invite={panel.invite}
            make="phone"
            now={now}
            startCopied={panel.copied === true}
            firewall={firewall}
            onStop={onStop}
          />
        )}
      </div>
    </div>
  );
}

/** The name under each store's code: a product name in every language. */
// i18n-exempt: store product names, written the same in every language
const STORE_NAMES = { "app-store": "App Store", "google-play": "Google Play" } as const;

/**
 * Get the app's codes, one per store that lists Infinitary (`phoneAppStores`):
 * the App Store's alone says it in the step's sentence, and with Google Play
 * beside it each code carries its store's name.
 */
export function PhoneStores({
  stores = phoneAppStores(),
}: {
  stores?: ReturnType<typeof phoneAppStores>;
}) {
  if (stores.length === 1)
    return (
      <>
        <div className="fm-devices-panel-say">{m.settingsDevicesPanelPhoneAppScan()}</div>
        <PhoneCode link={stores[0]?.page ?? ""} label={m.settingsDevicesPhoneAppCodeLabel()} />
      </>
    );
  return (
    <>
      <div className="fm-devices-panel-say">{m.settingsDevicesPanelPhoneAppScanStores()}</div>
      <div className="fm-devices-stores">
        {stores.map(({ store, page }) => (
          <figure key={store} className="fm-devices-store" data-phone-store={store}>
            <PhoneCode
              link={page}
              label={
                store === "app-store"
                  ? m.settingsDevicesPhoneAppCodeLabel()
                  : m.settingsDevicesPhonePlayCodeLabel()
              }
            />
            <figcaption>{STORE_NAMES[store]}</figcaption>
          </figure>
        ))}
      </div>
    </>
  );
}

/**
 * The phone panel's step row: one tablist and one Tab stop, as a task
 * card's tab strip is (docs/keyboard.md); the arrows move to the other step
 * and show it, and a step behind the current one reads done.
 */
function PhoneSteps({
  step,
  panelId,
  busy,
  onStep,
}: {
  step: PhoneStep;
  panelId: string;
  busy: boolean;
  onStep: (step: PhoneStep) => void;
}) {
  const steps: { id: PhoneStep; label: string }[] = [
    { id: "app", label: m.settingsDevicesPanelPhoneStepApp() },
    { id: "join", label: m.settingsDevicesPanelPhoneStepJoin() },
  ];
  const at = steps.findIndex((each) => each.id === step);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Right-to-left languages draw the first step on the right, so the arrows follow the drawing.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    const to =
      event.key === forward || event.key === "ArrowDown" || event.key === "End"
        ? steps.length - 1
        : event.key === back || event.key === "ArrowUp" || event.key === "Home"
          ? 0
          : null;
    if (to === null) return;
    event.preventDefault();
    const button = buttons.current[to];
    if (button) focusWithRing(button);
    const target = steps[to];
    if (target) onStep(target.id);
  };
  return (
    <div
      role="tablist"
      aria-label={m.settingsDevicesPanelPhoneSteps()}
      className="fm-devices-steps"
      data-phone-steps=""
      onKeyDown={onKeyDown}
    >
      {steps.map((each, index) => {
        const done = index < at;
        return (
          <Fragment key={each.id}>
            {index > 0 && <span className="fm-devices-step-rule" aria-hidden="true" />}
            <button
              ref={(node) => {
                buttons.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`${panelId}-${each.id}`}
              aria-controls={panelId}
              aria-selected={each.id === step}
              aria-busy={busy && each.id !== step ? true : undefined}
              tabIndex={each.id === step ? 0 : -1}
              className="fm-devices-step"
              data-step={each.id}
              data-done={done ? "" : undefined}
              onClick={() => onStep(each.id)}
            >
              <span className="fm-devices-step-mark" aria-hidden="true">
                {done ? (
                  <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                    <path
                      d="M2.5 6.2 5 8.5 9.5 3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  formatNumber(index + 1)
                )}
              </span>
              {each.label}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

/** The one part a link made with a switch off grants (docs/devices.md, "Choosing what it can do"). */
export function canOf(link: string): DeviceAbility | undefined {
  try {
    return parsePairingLink(link).can;
  } catch {
    return undefined;
  }
}

/**
 * A link's or a computer's command's words when + A computer's form turned a
 * switch off: what the computer will do, in place of the link's line that it
 * controls and takes work.
 */
function onlyPanelSay(make: DevicePanelMake, link: string): string[] | null {
  const can = canOf(link);
  if (!can || (make !== "link" && make !== "command")) return null;
  const only =
    can === "work" ? m.settingsDevicesPanelWorkOnly() : m.settingsDevicesPanelControlOnly();
  return make === "link" ? [only, LINK_SAY.computer[1]] : [only, ...PANEL_WORDS.command.say];
}

/** An open link's or command's words, code, Copy, clock and Stop it. */
function LinkBody({ invite, make, now, firewall, startCopied, onStop }: OpenLinkProps) {
  const here = useHereAs();
  const words = PANEL_WORDS[make];
  const text = invite.command?.text ?? invite.link;
  const [copied, copyText] = useCopied(startCopied);
  const copy = () => copyText(text);
  const say = onlyPanelSay(make, invite.link) ?? words.say;
  return (
    <>
      <div className="fm-devices-panel-say" data-device-panel-can={canOf(invite.link)}>
        {here(say.join(" "))}
      </div>
      {make === "phone" && (
        <>
          <div className="fm-devices-panel-say">{here(phoneRouteWords(invite.link))}</div>
          <PhoneCode link={invite.link} />
        </>
      )}
      {firewall && <FirewallLine firewall={firewall} />}
      <div className="fm-devices-panel-line" data-device-copy-line="">
        <code className="fm-devices-link" data-device-link="">
          {text}
        </code>
        <Button size="sm" onClick={() => void copy()}>
          {copied === "copied" ? m.settingsDevicesCopied() : words.copy}
        </Button>
      </div>
      <div className="fm-devices-panel-foot">
        <span className="fm-devices-count">
          {m.settingsDevicesWorksOnce({ left: linkTimeLeft(invite.expiresAt, now) })}
        </span>
        <Button variant="ghost" size="sm" onClick={onStop}>
          {m.settingsDevicesStopIt()}
        </Button>
      </div>
      {copied === "failed" && (
        <SettingError
          error={
            words.thing === "command"
              ? m.settingsDevicesCopyCommandFailed()
              : m.settingsDevicesCopyLinkFailed()
          }
        />
      )}
    </>
  );
}

/**
 * A Copy button's state: Copied for a moment after the copy, or failed when
 * the clipboard refused it, which stays so the person copies it themselves.
 */
export function useCopied(
  startCopied = false,
): ["copied" | "failed" | null, (text: string) => Promise<void>] {
  const [copied, setCopied] = useState<"copied" | "failed" | null>(startCopied ? "copied" : null);
  useEffect(() => {
    if (copied !== "copied") return;
    const reset = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(reset);
  }, [copied]);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  };
  return [copied, copy];
}
