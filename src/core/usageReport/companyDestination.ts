import type { UsageReporting } from "@shared/usage";
import {
  type ResolveClaudeSettings,
  resolvePlacedClaudePolicyFixture,
  resolveSettings,
} from "../claude/claudeAccess";
import { claudeCostReportingAllowed } from "../claude/claudeCostPolicy";
import { hasClaudeReporting } from "../claude/claudeCostReports";
import { claudeLoginEmail, defaultClaudeConfigDir } from "../claude/claudeQuota";
import {
  type ClaudeCompanyReporting,
  companyHeaders,
  companyReportingFrom,
  isReportingKey,
  lastingRefusal,
  parseOtlpHeaders,
  readClaudeCompanyReporting,
  receiverStepsAside,
  recordCompanyAnswer,
} from "../claude/claudeReporting";
import { hostEnv } from "../hostEnv";
import { type ManagedTarget, toolDetailsOn } from "./orgTelemetry";
import type { UsageReportDestination } from "./usageReporter";

/**
 * The hosts the company setup reaches, by name: the report sends every
 * other model's work to `allWork`, and Claude's own records go there too.
 */
export type CompanyHosts = { allWork: readonly string[] };

/** A host compared by its name alone: one collector often listens on two ports. */
export function hostnameOf(address: string): string {
  try {
    return new URL(address.includes("://") ? address : `http://${address}`).hostname.toLowerCase();
  } catch {
    return address.toLowerCase();
  }
}

/** The company setup is read again at most this often, as the reporter asks on every heard event. */
const SETUP_REREAD_MS = 60_000;

export type CompanyDestinationDeps = {
  env(): NodeJS.ProcessEnv;
  /**
   * The administrator's managed setup: undefined when it sets no reporting,
   * null when it does but cannot be read here (a policy helper, or no OTLP).
   */
  managed(env: NodeJS.ProcessEnv): Promise<ClaudeCompanyReporting | null | undefined>;
  costReportingAllowed(): Promise<boolean>;
  read(env: NodeJS.ProcessEnv): Promise<ClaudeCompanyReporting | undefined>;
  /** The person's own Claude Code login's email, which Claude's records carry as `user.email`. */
  email(env: NodeJS.ProcessEnv): Promise<string | undefined>;
  /** When a send's answer came, for the collector's run of failures; the clock by default. */
  now?(): number;
  /**
   * Only the administrator's managed setup, never the person's own: a
   * computer that runs work sends its own errors and heartbeat to its own
   * managed setup, while the home alone sends usage.
   */
  managedOnly?: true;
  /**
   * The managed collector's run of failed sends of kept batches
   * (`OrgTelemetry.refusal`), which Settings → Usage's line warns of.
   */
  keptRefusal?(): UsageReporting["refusal"];
};

/**
 * The company's Claude Code reporting setup (`claudeReporting.ts`) as the
 * report's one "claude-code" destination: Claude's own records already reach
 * it through the receiver, so every other provider's calls go there under
 * Claude Code's names, with the setup's headers and resource attributes and
 * the person's Claude Code login email where Claude's records carry it.
 *
 * A managed setup comes first: Claude's own client reports there itself,
 * and every other provider's calls go there too. Otherwise the person's own
 * setup, unless the receiver steps aside (`receiverStepsAside`), the rule
 * Settings → Usage names its host by.
 * Each signal goes in the protocol the setup names for it, OTLP/HTTP with
 * JSON or protobuf or OTLP/gRPC, with its certificate files and time limit.
 * The line warns while the person's own setup's collector keeps refusing the
 * receiver's forward or the report (`lastingRefusal`), and while a managed
 * collector keeps failing to take the report's own kept batches (`keptRefusal`).
 * A managed setup's destination is kept (`kept`): its batches wait on disk
 * until the collector takes them, and only it gets errors and the heartbeat.
 */
export function companyDestination(deps: CompanyDestinationDeps): {
  destinations(): readonly UsageReportDestination[];
  /** The hosts the setup read last reaches, so the person's connection repeats none of it. */
  hosts(): CompanyHosts;
  refresh(): Promise<void>;
  reporting(): Promise<UsageReporting>;
  /** The managed setup's destination as read last, or null where none is set or it cannot be sent to. */
  managed(): ManagedTarget | null;
} {
  let held: readonly UsageReportDestination[] = [];
  let managedHeld: ManagedTarget | null = null;
  /** The person's own setup read last, whose collector the receiver passes Claude's records on to. */
  let ownSetup: ClaudeCompanyReporting | undefined;
  let readAt = Number.NEGATIVE_INFINITY;
  let reading: Promise<void> | undefined;

  const refresh = (): Promise<void> => {
    readAt = Date.now();
    reading ??= (async () => {
      const env = deps.env();
      const managed = await deps.managed(env).catch(() => null);
      const setup =
        managed !== undefined
          ? (managed ?? undefined)
          : !deps.managedOnly &&
              !receiverStepsAside(env) &&
              (await deps.costReportingAllowed().catch(() => false))
            ? await deps.read(env).catch(() => undefined)
            : undefined;
      const email = setup ? await deps.email(env).catch(() => undefined) : undefined;
      held = setup
        ? toDestination(setup, deps.env, email, deps.now ?? Date.now, managed !== undefined)
        : [];
      const kept = held[0];
      managedHeld =
        managed && kept ? { ...kept, toolDetails: toolDetailsOn(managed.clientEnv) } : null;
      ownSetup = managed === undefined ? setup : undefined;
    })().finally(() => {
      reading = undefined;
    });
    return reading;
  };

  return {
    destinations() {
      if (Date.now() - readAt >= SETUP_REREAD_MS) void refresh();
      return held;
    },
    refresh,
    hosts: () => ({
      allWork: held.flatMap((destination) => Object.values(destination.endpoints).map(hostnameOf)),
    }),
    /**
     * Settings → Usage's line: where the report sends every other model's
     * work, which Claude's own records reach too. `claudeOnly` stays in the
     * read for builds that still set it; every protocol a setup names now
     * takes the report, so it is never set here.
     */
    async reporting() {
      await refresh();
      const refusal = ownSetup
        ? lastingRefusal(ownSetup)
        : managedHeld
          ? deps.keptRefusal?.()
          : undefined;
      const endpoint = held[0]?.endpoints.logs ?? held[0]?.endpoints.metrics;
      const line: UsageReporting = { host: endpoint ? new URL(endpoint).host : null };
      const managedLine = managedHeld ? { managed: true as const } : {};
      return { ...line, ...managedLine, ...(refusal ? { refusal } : {}) };
    },
    managed: () => {
      if (Date.now() - readAt >= SETUP_REREAD_MS) void refresh();
      return managedHeld;
    },
  };
}

function toDestination(
  setup: ClaudeCompanyReporting,
  env: () => NodeJS.ProcessEnv,
  email: string | undefined,
  now: () => number,
  kept: boolean,
): UsageReportDestination[] {
  const endpoints: UsageReportDestination["endpoints"] = {};
  const protocols: NonNullable<UsageReportDestination["protocols"]> = {};
  const timeoutsMs: NonNullable<UsageReportDestination["timeoutsMs"]> = {};
  const certificates: NonNullable<UsageReportDestination["certificates"]> = {};
  for (const signal of ["logs", "metrics"] as const) {
    const found = setup.signals[signal];
    if (!found) continue;
    endpoints[signal] = found.endpoint;
    protocols[signal] = found.protocol;
    timeoutsMs[signal] = found.timeoutMs;
    if (found.tls) certificates[signal] = found.tls;
  }
  if (!endpoints.logs && !endpoints.metrics) return [];
  const serviceName = setup.clientEnv.OTEL_SERVICE_NAME?.trim();
  return [
    {
      id: "company-claude-code",
      format: "claude-code",
      endpoints,
      protocols,
      timeoutsMs,
      ...(Object.keys(certificates).length > 0 ? { certificates } : {}),
      headers: (signal) =>
        signal === "traces" ? Promise.resolve({}) : companyHeaders(setup, signal, env()),
      // OTLP's resource attribute list has the header list's shape.
      resource: {
        ...parseOtlpHeaders(setup.clientEnv.OTEL_RESOURCE_ATTRIBUTES),
        ...(serviceName ? { "service.name": serviceName } : {}),
      },
      ...(email ? { person: { "user.email": email } } : {}),
      // The report's answers count toward the collector's run of failures
      // beside the forward's, so a collector that keeps refusing warns in
      // Settings → Usage even while no Claude work runs.
      answered: (signal, failure) => {
        const to = signal === "traces" ? undefined : setup.signals[signal];
        if (to) recordCompanyAnswer(to.endpoint, failure, now(), () => {});
      },
      ...(kept ? { kept: true as const } : {}),
    },
  ];
}

/**
 * The production source: the app's environment, the managed policy and the
 * person's setup. `managedSettings`, a development stand-in only, names a
 * file read as the managed tier's settings (`resolvePlacedClaudePolicyFixture`).
 */
export function companyUsageDestinations(
  options: Pick<CompanyDestinationDeps, "managedOnly" | "keptRefusal"> & {
    managedSettings?: string;
  } = {},
): ReturnType<typeof companyDestination> {
  const resolve = options.managedSettings
    ? resolvePlacedClaudePolicyFixture(options.managedSettings)
    : resolveSettings;
  return companyDestination({
    env: () => hostEnv(),
    managed: (env) => readManagedReporting(env, resolve),
    costReportingAllowed: () => claudeCostReportingAllowed(),
    read: (env) => readClaudeCompanyReporting(env),
    email: (env) => claudeLoginEmail(defaultClaudeConfigDir(env), env),
    ...(options.managedOnly ? { managedOnly: true as const } : {}),
    ...(options.keptRefusal ? { keptRefusal: options.keptRefusal } : {}),
  });
}

/**
 * The reporting setup an administrator manages for the whole computer, as
 * Claude Code lays it over the environment it starts in. Read from the
 * managed tier only, as `claudeCostReportingAllowed` reads it.
 */
export async function readManagedReporting(
  launch: NodeJS.ProcessEnv,
  resolve: ResolveClaudeSettings = resolveSettings,
): Promise<ClaudeCompanyReporting | null | undefined> {
  let resolved: Awaited<ReturnType<ResolveClaudeSettings>>;
  try {
    resolved = await resolve({ settingSources: [] });
  } catch {
    return null;
  }
  const keys: Record<string, string> = {};
  for (const [key, value] of Object.entries(launch))
    if (isReportingKey(key) && value !== undefined) keys[key] = value;
  let managed = false;
  let helper: string | undefined;
  for (const tier of resolved.sources) {
    if (tier.source !== "managed") continue;
    const settings = tier.settings as {
      env?: Record<string, unknown>;
      otelHeadersHelper?: unknown;
      policyHelper?: unknown;
    };
    // What a policy helper prints at Claude's startup is never known here.
    if (settings.policyHelper !== undefined) return null;
    const env = settings.env && typeof settings.env === "object" ? settings.env : {};
    const strings: Record<string, string> = {};
    for (const [key, value] of Object.entries(env))
      if (typeof value === "string" || typeof value === "number") strings[key] = String(value);
    if (!hasClaudeReporting(strings)) continue;
    managed = true;
    for (const [key, value] of Object.entries(strings)) if (isReportingKey(key)) keys[key] = value;
    if (typeof settings.otelHeadersHelper === "string" && settings.otelHeadersHelper.trim())
      helper = settings.otelHeadersHelper.trim();
  }
  if (!managed) return undefined;
  return companyReportingFrom(keys, helper) ?? null;
}
