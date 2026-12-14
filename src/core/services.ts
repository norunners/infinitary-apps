import { join, resolve } from "node:path";
import { settingFrom } from "@shared/envSettings";
import { installSshHostName, type KnownForgeHost } from "@shared/forge";
import { speakChoice } from "@shared/i18n/start";
import { parseOfferingKey } from "@shared/modelSlots";
import { runAntigravityMultiAccount, runComingSoonProviders } from "@shared/providers";
import type { ComputerSignIns } from "@shared/signIns";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { startHomeAccountCards } from "./accounts/homeAccountCards";
import { startHomeAccountUpkeep } from "./accounts/homeAccountUpkeep";
import { createOwnAccounts, kiroRootOf } from "./accounts/ownAccounts";
import { initAttachmentsDir } from "./attachments";
import { recoverAtBoot, tellFirstmateJobEnd } from "./bootRecovery";
import { startHomeBrowsers } from "./browser/homeBrowsers";
import { openTaskChannel } from "./browser/homeTaskBrowsers";
import { readClaudeWorkSettings, resolvePlacedClaudePolicyFixture } from "./claude/claudeAccess";
import { ClaudeAuthBackend } from "./claude/claudeAuth";
import { primeClaudeExecutable } from "./claude/claudeCli";
import { claudeCrewMode } from "./claude/claudePermissionMode";
import { defaultClaudeConfigDir } from "./claude/claudeQuota";
import { lateSavedResetCalls, type SavedResets, signOutCodexHome } from "./codex/savedResets";
import { type Computer, homeCopyKeeper, type SignInsNow } from "./computers/computers";
import { startHomeComputerPort } from "./computers/homeComputerPort";
import type { CoreServices } from "./coreServices";
import { CORRECTION_CASES, CORRECTION_QUESTIONS } from "./decisions/correctionConsumer";
import { startHomeQuestions } from "./decisions/homeQuestions";
import { startCorrections } from "./decisions/startCorrections";
import { startTaskTagger } from "./decisions/taskTagger";
import { CaptainPlaces } from "./devices/captainPlaces";
import { ownComputerName } from "./devices/computerName";
import { startHomeDevices } from "./devices/homeDevices";
import { homeSourceOf, starterBuild } from "./devices/sourceArchive";
import { createEventSeam } from "./eventSeam";
import type { CoreEventSink } from "./events";
import { startHomeFeedback } from "./feedback/feedbackHost";
import { homeCardFileReads } from "./files/cardFileReads";
import { startHomeFiles } from "./files/homeFiles";
import { startFirstLaunch } from "./firstLaunch";
import { startHomeForges } from "./forge/homeForges";
import { startHomeFreezeRecorder } from "./freeze/homeRecorder";
import { PassSteps, type StepRunner } from "./freeze/passSteps";
import { startHomeNotifier } from "./homeNotifier";
import { startHomeProjects } from "./homeProjects";
import { openHomeHooks } from "./hooks/openHomeHooks";
import type { HostCapabilities } from "./host";
import { captureLoginPath } from "./hostEnv";
import { HomeImages } from "./image/homeImages";
import type { IntegrationKeys } from "./integrations";
import { startHomeIntegrations } from "./integrations/homeIntegrations";
import { startHomeSavedOutsideData } from "./integrations/homeSavedOutsideData";
import { type JobExit, JobManager } from "./jobs/jobManager";
import { KiroAccountBackend } from "./kiro/kiroAccountBackend";
import { startHomeKnowledge } from "./knowledge/homeKnowledge";
import { SETTINGS_READ_GAP_TICKS } from "./models/accountStore";
import { startHomeObserve } from "./observe/homeObserve";
import { CardDrafts } from "./orchestrator/cardDrafts";
import type { CrewSupervisor } from "./orchestrator/crewSupervisor";
import type { FirstmateAgent } from "./orchestrator/firstmateAgent";
import { Flagship } from "./orchestrator/flagship";
import { startHomeAutomation } from "./orchestrator/homeAutomation";
import { startHomeChangeDelivery } from "./orchestrator/homeChangeDelivery";
import { startHomeCrew } from "./orchestrator/homeCrew";
import { startHomeFirstmate } from "./orchestrator/homeFirstmate";
import { LocalOrchestratorService } from "./orchestrator/localOrchestrator";
import { OfferAnswers } from "./orchestrator/offerAnswers";
import { Ticker, tickPeriodFor } from "./orchestrator/ticker";
import type { TypedWake } from "./orchestrator/wakes";
import { initOverflowDir } from "./overflow";
import { appPathsFor } from "./paths";
import { watchHomeLaunch } from "./personal/homeLaunchWatch";
import { startHomePersonal } from "./personal/homePersonal";
import { PanelOutsideData } from "./personal/panelOutsideData";
import { PersonalStore } from "./personal/personalStore";
import { appPiAccountBackend } from "./pi/appPiAccountBackend";
import { standInCatalog } from "./pi/modelRuntime";
import { PiAuthService } from "./pi/piAuth";
import { attachComputerNotices } from "./placed/computerNotices";
import { startHomeAutomaticPlacement } from "./placed/homeAutomaticPlacement";
import { startHomeFseventsd } from "./placed/homeFseventsd";
import { servePlacedToCrew } from "./placed/homePlacedCrew";
import { startHomePlacedSessions } from "./placed/homePlacedSessions";
import type { PlacedBrowsers } from "./placed/placedBrowsers";
import { shellGroupsOf } from "./placed/shellGroups";
import { startHomePlugins } from "./plugins/homePlugins";
import { createMediatedFetch } from "./plugins/mediatedFetch";
import { actionGateAtHome } from "./policy/actionGateAtHome";
import { policyOnComputer, SaidPolicies } from "./policy/computerPolicies";
import { crewApprovals } from "./policy/crewApprovals";
import { startLocalYes } from "./policy/localYesWiring";
import { createManagedPolicy, type ManagedPolicyOwner } from "./policy/managedPolicy";
import { POLICY_ADDRESS_FOLDER, policyUserAgent } from "./policy/policyAddress";
import { ShellPreferencesService } from "./preferences/shellPreferences";
import { type BudgetCopy, budgetCopiesOf, withBudgetRows } from "./quota/budgetRows";
import { startHomeCredits } from "./quota/homeCredits";
import { claudeLoginFoldersOf, startHomeQuota } from "./quota/homeQuota";
import { RecordReader } from "./recordReads/recordReader";
import { startHomeRouting } from "./routing/homeRouting";
import { PlacedWorkScores } from "./routing/placedWork";
import { startHomeRunbooks } from "./runbooks/homeRunbooks";
import { beginRunNote } from "./runNote";
import { openHomeWebSearch } from "./search/openHomeWebSearch";
import type { SecretBroker } from "./secrets/brokers";
import { startHomeSecrets } from "./secrets/homeSecrets";
import type { SecretsSettings } from "./secrets/settings";
import { readSelfSource, readSelfSourceIdentity, resolveSelfSourceDir } from "./selfSource/resolve";
import { SessionBinder } from "./session/binding";
import { JobEnds, type Told } from "./session/conversationRules";
import { startHomeSessionFactories } from "./session/homeSessionFactories";
import type { SessionFactories } from "./session/session";
import { startHomeSharing } from "./sharing/homeSharing";
import { SqlService } from "./sql/sqlService";
import { SettledBeforeAct } from "./standby/settled";
import { readStandIns } from "./standIns";
import { StartTimings } from "./startTimings";
import { ActivityStore } from "./storage/activityStore";
import { type CardResolution, CardStore } from "./storage/cardStore";
import { assertSavedDataCompatible, openCheckedDatabase } from "./storage/db";
import { DecisionStore } from "./storage/decisionStore";
import { usageReads } from "./storage/homeUsage";
import { FIRSTMATE_RECIPIENT, InboxStore } from "./storage/inboxStore";
import { JobStore } from "./storage/jobStore";
import { startHomeTailscale } from "./tailscale/homeTailscale";
import { CrewLiveText } from "./tasks/crewTranscript";
import { startHomeCrewRecords } from "./tasks/homeCrewRecords";
import { startHomeTaskFiles } from "./tasks/homeTaskFiles";
import { startHomeTaskProtocol } from "./tasks/homeTaskProtocol";
import { startHomeWorkPresentation } from "./tasks/homeWorkPresentation";
import { keptRunningAt } from "./tasks/keptRunning";
import { leftoverProgramsAt } from "./tasks/leftoverPrograms";
import { TaskService } from "./tasks/taskService";
import { startTerminalSteps } from "./terminalStep/startTerminalSteps";
import { DEV_STARTER_SETTING, readStarterSession } from "./update/devStarter";
import { startHomeUpdateChecker } from "./update/homeUpdateChecker";
import { homeOrgTelemetry } from "./usageReport/homeUsageReport";
import { adoptBundledGit } from "./workspace/bundledGit";
import { sshHostName } from "./workspace/sshHostName";

/**
 * The core composition root (daemon study D1,
 * data/fm3000-daemon-process-study-s1 section 4.5).
 *
 * Everything the app actually IS - the Firstmate agent, the supervisor and
 * the supervision session, the model sessions, the durable inbox, jobs, the
 * scheduler, quota, the account vault, routing, workspaces, the stores - is
 * built here, in plain Node. The only way out to the desktop shell is
 * `host` (src/core/host.ts); the only way back to a client is `emit`. That
 * is the whole reason src/core/ is import-fenced against Electron.
 */
export async function createServices(
  host: HostCapabilities,
  emit: CoreEventSink,
  // `paused`: a home stopped mid-move starts no timer, recovery or quota reading (docs/devices.md, "The stop").
  // `accepted`: told once the saved data is accepted, before anything starts; it may throw to start nothing.
  options: {
    computerLanguage?: string;
    paused?: boolean;
    accepted?: () => void;
    policy?: ManagedPolicyOwner;
  } = {},
): Promise<CoreServices> {
  const startTimings = new StartTimings();
  const paths = appPathsFor(host.app.userDataDir);
  // Refuse before account warming, shell probes, counters or any service writes.
  assertSavedDataCompatible(paths.userData);
  startTimings.mark("saved-data-check");
  options.accepted?.();
  // A message-length cap that truncates spills its full text here (2026-09-04
  // captain decision) rather than just dropping it - wire the app-scoped dir
  // before anything can call capWithOverflow.
  initOverflowDir(paths.overflowDir);
  initAttachmentsDir(paths.attachmentsDir);
  // Every development and end-to-end stand-in this run names, read once; a
  // packaged app reads none of them (standIns.ts).
  const standIns = readStandIns(host.app.packaged, process.env);
  if (standIns.comingSoonRuns) runComingSoonProviders(true);
  if (standIns.antigravityMultiAccount) runAntigravityMultiAccount(true);
  // The administrator's policy, read whole before any browser or listener
  // below starts, and followed from here on (docs/managed-policy.md).
  const policy =
    options.policy ??
    (await createManagedPolicy({
      standIns,
      address: {
        folder: join(paths.userData, POLICY_ADDRESS_FOLDER),
        userAgent: policyUserAgent(host.app.version),
      },
    }));
  const stopPolicyPush = policy.subscribe((current) => emit("inf:policy", current));
  const yesAtHome = startLocalYes({ paths, host, policy, emit, devices: () => devices });
  const saidPolicies = new SaidPolicies();
  // A journey's Claude Code policy, read where the organization's
  // server-managed settings would be (docs/harness-policies.md, "In a journey").
  const claudeWorkSettings = standIns.claudePolicy
    ? resolvePlacedClaudePolicyFixture(standIns.claudePolicy)
    : undefined;
  const devicePolicy = policyOnComputer(policy, saidPolicies);
  // Before the first Pi runtime below, so none of them asks the real pi.dev.
  if (standIns.piCatalogUrl) standInCatalog(standIns.piCatalogUrl);
  // The person's shell's search path, asked once (a run asked as its code
  // loaded, main/runCommand.ts): every child the core starts runs on it
  // (hostEnv.ts). Awaited below, before anything that can dispatch work.
  const loginPath = captureLoginPath();
  // The app's own git (git integration phase 2): every host git runs it and
  // a crewmate's shell finds it first, before anything below runs git.
  adoptBundledGit(host.app);
  const auth = await PiAuthService.create(paths);
  // Settled reads move the lists and the news; wired once the feed exists.
  let onCatalogSettled: () => void = () => {};
  // The registered account backends (broker phase 7). Pi serves everything
  // it can reach; a subscription it cannot reach gets its own first-party
  // client, and the vault owns the store matrix over both.
  // A pi.dev overlay that lands after a sign-in, or after the account-list
  // read it races, moves what an account serves just as a settled read does.
  const piBackend = appPiAccountBackend(paths.modelsPath, standIns, () => onCatalogSettled());
  // Learn where the machine's Claude Code is before anything asks (F14),
  // on the person's own search path once it is known, so the Claude chip
  // and the first health read never wait on it.
  void loginPath.then(() => primeClaudeExecutable());
  const renewalRecord = paths.claudeRenewalRecordPath;
  const claudeBackend = new ClaudeAuthBackend({ keychain: host.keychain, renewalRecord });
  const kiroBackend = new KiroAccountBackend();
  // A sign-in or sign-out first holds the Firstmate's seat off the account
  // it rewrites (W1 S9); late-bound because the agent is built below.
  let holdSeat: ((accountId: string) => Promise<() => void>) | undefined;
  // The store and the runtime catalog reads (docs/model-lists.md), built as
  // every computer that runs work builds its own. The rail protects the
  // slot record's starter and kept ids, read once a read lands, long after
  // the record exists below.
  const own = createOwnAccounts({
    paths,
    clientVersion: host.app.version,
    store: {
      pi: piBackend,
      backends: [claudeBackend, kiroBackend],
      holdSeat: async (accountId) => (await holdSeat?.(accountId)) ?? (() => {}),
      signOutCodex: (home) => signOutCodexHome(home, host.app.version),
      packaged: host.app.packaged,
      claudeConfigDir: () => defaultClaudeConfigDir(),
      rail: { protectedIds: (providerId) => slots.protectedIds(providerId) },
      onSettled: () => onCatalogSettled(),
      log: (line) => console.warn(`[models] ${line}`),
      info: (line) => console.info(`[models] ${line}`),
    },
    claude: { access: () => claudeBackend.access(), keychain: host.keychain, mayAsk: true },
  });
  const { vault, served, checkAccount, readStale, antigravity } = own;
  startTimings.mark("pi-accounts");
  await vault.warm();
  startTimings.mark("account-warm");
  await loginPath;
  startTimings.mark("shell-path");
  const claudeLoginFolders = () => claudeLoginFoldersOf(vault);
  // Checked at the top of this start, before anything could write to it.
  // Optional query index builds run after startCore returns (INF-9443, INF-9464).
  const db = openCheckedDatabase(paths.userData, undefined, { deferQueryIndexes: true });
  startTimings.mark("database-open");
  // The one decision ledger (P6): routing, account and whose-turn sort rows,
  // one writer.
  const ledger = new DecisionStore(db);
  // The `sql` read (plugin data surface, Phase B): a process of its own with
  // its own read-only connection, started on the first query. The database
  // path goes to it and to no plugin.
  const recordReader = new RecordReader(host.recordProcess, join(paths.userData, "firstmate.db"));
  const sql = new SqlService({
    spawner: host.sqlProcess,
    databasePath: join(paths.userData, "firstmate.db"),
    log: (message) => console.warn(`[infinitary] sql: ${message}`),
  });
  // The person's own-server hosts the app knows (GitHub Enterprise), read from the sign-ins below.
  let knownForgeHosts: () => KnownForgeHost[] = () => [];
  const knownHosts = () => knownForgeHosts();
  // Before any project's address is read: an ssh address through a host alias
  // of this computer's SSH config lives on the forge the alias names, a known
  // host included (docs/forge.md, "An SSH host alias").
  installSshHostName(sshHostName, knownHosts);
  const runbookSource = resolveSelfSourceDir({
    isPackaged: host.app.packaged,
    resourcesPath: host.app.resourcesDir,
    appPath: host.app.appDir,
  });
  const workspace = homeCopyKeeper(paths, knownHosts, (repoDir, taskId) =>
    branchWorkGoesInto(
      taskId ? tasks.get(taskId) : undefined,
      repos.list().find((repo) => resolve(repo.path) === resolve(repoDir)),
    ),
  );
  const { settings, pluginRecords, runbooks, repos, fseventsdWatched } = await startHomeRunbooks({
    db,
    host,
    paths,
    runbookSource,
    policy,
    knownHosts,
    startTimings,
  });
  // The app's own sign-ins and forges where projects live (docs/forge.md).
  // The wait before an act that cannot be taken back, which the copies on
  // other computers follow while they run (docs/devices.md, "Before an act
  // that cannot be undone").
  const settledBeforeAct = new SettledBeforeAct();
  const beforeAct = () => settledBeforeAct.settled();
  const forges = startHomeForges({
    host,
    paths,
    repos,
    push: (view) => emit("inf:forges", view),
    beforeAct,
  });
  startTimings.mark("forges");
  const forgeSignIns = forges.signIns;
  const forgeFor = forges.forgeFor;
  knownForgeHosts = () => forgeSignIns.knownHosts();
  // The host's one clock and one interval (P5, docs/architecture.md §17):
  // the watchdog, the idle ladder, the sweeps and the schedules register
  // on it, and the stores they compare against read its clock. Dev/e2e may
  // shorten its period, so a journey waiting on a pass need not wait out
  // the minute; a packaged build always ticks at the design's.
  let holdUpdates = (): (() => void) => () => {};
  const measurePass = (name: string, durationMs: number) =>
    console.info(`[ticker] ${name}: ${durationMs.toFixed(3)} ms synchronous`);
  // The freeze recorder times each pass and the work it sets off as steps
  // (docs/freeze-recorder.md, "The minute pass's steps").
  const passSteps = new PassSteps();
  const step: StepRunner = (name, run, options) => passSteps.run(name, run, options);
  const ticker = new Ticker({
    periodMs: tickPeriodFor(host.app.packaged, process.env),
    betweenPasses: () => new Promise((resolve) => setImmediate(resolve)),
    sweep: () => holdUpdates(),
    measured: measurePass,
    steps: passSteps,
  });
  // The one task writer (task-system P0): records, keys, timeline. The
  // dev boot assertion is strict off a packaged build.
  let readTaskFacts = <T>(read: () => T): T =>
    settings.readProjection(() => repos.readProjection(read));
  const tasks = new TaskService({
    db,
    repos,
    strict: !host.app.packaged,
    now: ticker.now,
    readFacts: (read) => readTaskFacts(read),
  });
  const cardStore = new CardStore(db);
  const preferences = new ShellPreferencesService(settings, emit);
  // Boot recovery and the inbox below word their turns in the captain's choice.
  await speakChoice(settings.getAppearance().language, options.computerLanguage);
  const sharing = startHomeSharing({ host, settings, emit, tasks, policy });
  const { launchWatch, enteredSafeMode, personalPanelsEnabled } = watchHomeLaunch({
    settings,
    standIns,
    preferences,
  });
  const activity = new ActivityStore(db);
  let closingResolutionOf: (taskId: string) => CardResolution | undefined = () => undefined;
  const knowledge = startHomeKnowledge({
    db,
    paths,
    repos,
    tasks,
    closingResolutionOf: (taskId) => closingResolutionOf(taskId),
    broadcastEvent: (event) => broadcastEvent(event),
    now: ticker.now,
  });
  // The durable inbox (design A): rows a dead process left in-flight go
  // back to pending before anything can drain - the boot half of
  // ack-after-handling (at-least-once; a rare duplicate over a silent loss).
  // Dev/e2e may shorten the grace between delivery attempts, so a journey
  // that quits mid-turn sees its redelivery without waiting it out; a
  // packaged build always uses the design's.
  const inbox = new InboxStore(db, {
    now: ticker.now,
    ...(standIns.inboxGraceMs !== undefined ? { graceMs: standIns.inboxGraceMs } : {}),
  });
  // Declare non-task owners before any boot sweep can interpret their rows as orphan task guidance.
  inbox.reserveServiceRecipient(CORRECTION_QUESTIONS);
  inbox.reserveServiceRecipient(CORRECTION_CASES);
  // A lane whose turn was running when this app last stopped without its
  // quit counts that end, and two in a row hold it (docs/inbox.md, "A turn
  // the app stops under twice").
  const runNote = beginRunNote(paths.userData, {
    log: (line) => console.warn(`[inbox] ${line}`),
  });
  const org = homeOrgTelemetry({
    paths,
    host,
    policy,
    runNote,
    tasks,
    standIns,
    backendOf: (accountId) => vault.backendIdOf(accountId),
  });
  // A lane whose turn runs on a computer that runs work stays in flight:
  // that turn went on without this process (docs/helper.md).
  inbox.resetInFlight(
    tasks
      .listActive()
      .filter((record) => record.deviceId)
      .map((record) => record.id),
    { unexpected: runNote.endedUnexpectedly },
  );
  // Retire only the obsolete typed composition request, not prose or other work.
  inbox.retireTypedWakes(FIRSTMATE_RECIPIENT, ["welcome"]);
  // The Crewmate tab's transcripts: what each crewmate is writing now, fed from the seam below.
  const crewLive = new CrewLiveText();
  let scheduleWorkPresentation: (trigger?: string) => void = () => {};
  let crewCountsPass: () => void = () => {};
  // Every event broadcast passes one seam (eventSeam.ts).
  const eventSeam = createEventSeam({ tasks, activity, sharing, crewLive, emit });
  const broadcastEvent = eventSeam.broadcastEvent;
  const modelLabel = (model: string) => slots.nameOf(parseOfferingKey(model));
  // The record's Activity, timeline and transcripts read what each crewmate did from its kept sessions.
  const crewRecords = startHomeCrewRecords({ paths, vault, tasks, cards: cardStore, modelLabel });
  const { crewmateTranscript, timeline } = crewRecords;
  const {
    taskProtocol,
    late: taskFacts,
    taskTime,
  } = startHomeTaskProtocol({
    tasks,
    paths,
    repos,
    cardStore,
    crewRecords,
    ledger,
    settings,
    searchClosed: host.recordProcess ? recordReader : undefined,
    modelLabel,
    step,
    currentStep: () => passSteps.current(),
    broadcastEvent,
    emit,
  });
  // Background jobs (R2): each end is told once (`JobEnds`), late-bound to the agent below.
  let tellJobEnd: (end: JobExit) => Told = () => "later";
  const jobRows = new JobStore(db);
  const jobEnds = new JobEnds({
    store: jobRows,
    tell: (end) => tellJobEnd(end),
    now: ticker.now,
    log: (line) => console.warn(`[jobs] ${line}`),
  });
  const shellGroups = shellGroupsOf(tasks);
  const jobs = new JobManager({
    rows: jobRows,
    onExit: (exit) => jobEnds.exited(exit),
    now: ticker.now,
    onChange: () => scheduleWorkPresentation("jobs"),
    shellGroups,
  });
  // A refresh can un-bench a quota-benched Firstmate; wired after creation.
  let onQuotaRefreshed: () => void = () => {};
  let reconcileFirstRun: () => void = () => {};
  let onCardsChanged: () => void = () => {};
  let onCardPlaced: (card: import("@shared/cards").Card) => void = () => {};
  let onCaptainTurnAccepted: () => void = () => {};
  const placedWork = new PlacedWorkScores(
    db,
    settings,
    host.recordProcess ? (input) => recordReader.placed(input) : undefined,
  );
  // A home connection's copies on computers that run work count against its
  // one budget and are routed there by it (docs/quota.md, "A spending budget").
  let budgetCopies: () => BudgetCopy[] = () => [];
  // Each computer that runs work, whose accounts follow the home's on the
  // first mate's allowance line (docs/quota.md, "Offering a reader").
  let workComputers: () => Computer[] = () => [];
  // The quota sensor, its catalog and the readings sessions push (docs/quota.md).
  const homeQuota = startHomeQuota({
    standIns,
    db,
    own,
    auth,
    broadcast: (snapshot) =>
      step("quota-snapshot", () => {
        placedWork.observe("home", snapshot);
        onQuotaRefreshed();
        reconcileFirstRun();
        emit("inf:quota", snapshot);
      }),
    allowanceReaderOffers: () => settings.allowanceReaderOffers(),
    step,
    copies: () => budgetCopies(),
    computers: () => workComputers(),
  });
  const quota = homeQuota.quota;
  const laidBudgets = (signIns: ComputerSignIns | null) =>
    withBudgetRows(signIns, homeQuota.budgetRowOf, (id) => vault.cutOff(id), ticker.now());
  antigravity.connect(vault, homeQuota.pushed, quota, homeQuota.noteCutOff, {
    served,
    accountsDir: paths.accountsDir,
  });
  const quotaCatalogModels = homeQuota.catalogModels;
  const { recordClaudeRateLimit, noteCutOff } = homeQuota;
  const savedQuota = quota.latest();
  if (savedQuota) placedWork.observe("home", savedQuota);
  // The crew's run-out card, once per spent allowance of an account (docs/quota.md
  // "Keep going on credits"); wired once the card stack exists.
  let onSpentAt: (piProviders: string[], deviceId?: string) => void = () => {};
  // Use saved resets on their own (docs/quota.md); wired with the saved-reset use.
  let onCreditsAt: (piProviders: string[], deviceId?: string) => void = () => {};
  let savedResetsSpent: (accountId: string) => void = () => {};
  let setKeepGoingOnCredits: CoreServices["setKeepGoingOnCredits"] = async () => {};
  // Using a saved Codex reset (docs/codex-client.md); wired once the computers' sign-ins exist.
  let savedResets: SavedResets | undefined;
  // A computer that runs work said its sign-ins: its accounts' credits lines and offers.
  let onDeviceCredits: (deviceId: string) => void = () => {};
  // The crew's approval mode on each computer (docs/managed-policy.md, "Approval modes").
  const crewApproval = crewApprovals({
    homePolicy: () => policy.current(),
    saidPolicy: (deviceId) => saidPolicies.of(deviceId),
    pick: () => settings.getCrewApprovalMode(),
  });
  const homeRouting = startHomeRouting({
    onSpentAt: (piProviders, deviceId) => onSpentAt(piProviders, deviceId),
    onCreditsAt: (piProviders, deviceId) => onCreditsAt(piProviders, deviceId),
    standIns,
    settings,
    vault,
    served,
    auth,
    quota,
    placedWork,
    ledger,
    tasks,
    // A resume or pick on a computer that runs work narrows its last report once per run of reads.
    readFacts: (read) => tasks.readProjection(read),
    ticker,
  });
  const { availableModels, slots, routableModels, router } = homeRouting;
  const homeFactories = startHomeSessionFactories({
    paths,
    version: host.app.version,
    clock: ticker,
    jobs,
    vault,
    served,
    antigravity,
    loginFolders: claudeLoginFolders,
    recordClaudeRateLimit: (accountId, reading) => recordClaudeRateLimit(accountId, reading),
    onLimitRefused: (accountId) => homeQuota.limitRefused(accountId),
    noteCutOff,
    addBypassCard: () => supervisor.cards.hostCards.addClaudeBypassCard(),
    ...(claudeWorkSettings ? { resolveWorkSettings: claudeWorkSettings } : {}),
  });
  const sessionFactories: SessionFactories = org.telemetry.factories(homeFactories);
  // A clean copy `pnpm dev`'s starter started names its commit (docs/alpha.md, "Updates from source").
  const starterDir = host.app.packaged ? undefined : settingFrom(process.env, DEV_STARTER_SETTING);
  const starter = starterDir ? readStarterSession(starterDir.trim()) : null;
  startTimings.mark("stores-quota");
  // The home's devices, each named where they are taken apart below (docs/devices.md).
  const homeDevices = await startHomeDevices({
    host,
    paths,
    standIns,
    policy,
    fseventsdWatched,
    keepsStable: (deviceId) => saidPolicies.of(deviceId)?.effective.updateChannel === "stable",
    tasks,
    emit,
    broadcastEvent,
    // A computer's Codex and Grok lists are judged by this Mac's rail.
    protectedIds: (providerId) => slots.protectedIds(providerId),
    laid: laidBudgets,
    // Late-bound: the board's presentation refresh is set up with the crew below.
    scheduleWorkPresentation: () => scheduleWorkPresentation("devices"),
    step,
    // The build this Mac runs, which each computer is matched to (docs/devices.md, "Matching the home's build").
    ...(starter ? { homeBuild: starterBuild(starter) } : {}),
  });
  startTimings.mark("devices");
  const {
    work: workDevices,
    loadLine,
    computerResources,
    computerLoads,
    pairing: devices,
    computerResourceFeed,
    sshConnections,
    resetFarewells,
    reachOf,
    remoteLogin,
    signIns: deviceSignIns,
  } = homeDevices;
  budgetCopies = () => deviceSignIns.view().flatMap((computer) => budgetCopiesOf(computer.signIns));
  const deviceById = (id: string) => devices.list().find((device) => device.id === id);
  // A phone that left the list drops its Diagnostics install ID
  // (docs/sharing.md, "A phone's events"); an unreadable list drops none.
  const keepPhones = () => {
    if (devices.readable()) sharing.keepPhones((deviceId) => devices.holds(deviceId));
  };
  keepPhones();
  devices.subscribe(keepPhones);
  const { tailscale, stopTailscalePolicy } = startHomeTailscale({
    policy,
    paths,
    host,
    devices,
    computerName: () => devices.names.own() ?? sourceComputer,
    emit,
  });
  readTaskFacts = (read) =>
    settings.readProjection(() =>
      repos.readProjection(() =>
        devices.readProjection(() =>
          deviceSignIns.readProjection(() => computerLoads.readProjection(read)),
        ),
      ),
    );
  // The browsers of tasks there, composed below with this Mac's own.
  let browsersThere: PlacedBrowsers | undefined;
  const homeOwn = openHomeHooks(settings, paths.userData, repos, ticker.now, policy);
  const placed = startHomePlacedSessions({
    tasks,
    paths,
    beforeAct,
    homeDevices,
    browsers: () => browsersThere,
    sessionFactories,
    repos,
    workspace,
    // The crew is not built yet; its repair path is needed only when a branch is refused.
    folderMissing: (repoId, taskId): string =>
      supervisor.inPlaceWork.folderMissing(repoId, "branch-home", tasks.get(taskId)),
    quotaCatalogModels,
    scheduleWorkPresentation: () => scheduleWorkPresentation("device-reach"),
    broadcastEvent,
    now: ticker.now,
    homePersonalSet: homeOwn.homePersonalSet,
    // A task there binds the account the one account rule picks there.
    selectors: () => homeRouting.selectors,
    policyOf: devicePolicy,
  });
  homeRouting.attachComputerSignIns(deviceSignIns);
  /**
   * A crewmate's account to its binding: the account's own Pi runtime, or
   * the machine's Claude login, by the account's provider. Direct injection
   * (broker phase 4): exactly one store in reach.
   */
  const crewBinder = new SessionBinder({
    kiroRootFor: (accountId) => kiroRootOf(vault, accountId),
    runtimeFor: (accountId) => vault.runtimeFor(accountId),
    baseRuntime: auth.modelRuntime,
  });
  const { usageRoutes, usageStore, costLimitStore, appCostLimitView, recordUsage, ...usage } =
    org.usage(db, crewmateTranscript, eventSeam, {
      appLimit: () => settings.getTaskCostLimit(),
      projectLimit: (repoId) => repos.get(repoId)?.costLimit,
      records: recordReader,
    });
  taskFacts.cost = usage.taskCostOf;
  const { notifier, someoneHere } = startHomeNotifier({
    host,
    settings,
    devices,
    relayUrl: standIns.pushRelayUrl,
    remoteAccessSignal: () => policy.remoteAccessSignal(["phones"]),
    tasks,
    repos,
    cardStore,
    board: () => taskProtocol.board(),
  });
  const sourceComputer = await ownComputerName({ packaged: host.app.packaged, env: process.env });
  const homeName = (): string => devices.names.own() ?? sourceComputer;
  const sourceLocation = {
    isPackaged: host.app.packaged,
    resourcesPath: host.app.resourcesDir,
    appPath: host.app.appDir,
    version: host.app.version,
    computer: sourceComputer,
    ...(starter && !starter.edited ? { sourceCommit: starter.commit } : {}),
  };
  const source = () => readSelfSource(sourceLocation);
  const selfSourceDir = runbookSource;
  const { workflowEvidence, batches, changeDelivery, githubGateway } = startHomeChangeDelivery({
    step,
    tasks,
    repos,
    forgeFor,
    accountForge: forges.accountForge,
    directions: knowledge.directions,
    placed,
    paths,
    workspace,
    runbooks,
    ticker,
    inbox,
    broadcastEvent,
    beforeAct,
    boardRows: () => taskProtocol.board().tasks,
    later: {
      supervisor: () => supervisor,
      firstmate: () => firstmateForSeat,
      projectContributions: () => projectContributions,
    },
  });
  // The panels' own saved data (one plugin vehicle, Phase A) and how long each holds outside words.
  const personalStore = new PersonalStore(db);
  const panelOutside = new PanelOutsideData(paths.integrationsDir, personalStore);
  // The app's own task commands, the inbox's among them (docs/axi-commands.md).
  const axiBinDir = host.app.packaged
    ? join(host.app.resourcesDir, "axi-bin")
    : join(host.app.appDir, "resources", "axi-bin");
  // Secrets is built after the crew it raises cards through; a sign-in's key
  // and the reporting connection's headers reach it through these keys.
  let integrationSecrets: SecretsSettings | undefined;
  const integrationBrokers: SecretBroker[] = [];
  const integrationKeys: IntegrationKeys = usageRoutes.keys({
    shown: () => host.secrets !== undefined,
    reference: async (label) => integrationSecrets?.reference(label),
    keepHidden: async (input) => integrationSecrets?.keepHidden(input),
    programKeys: async () => integrationSecrets?.programKeys(),
    forgetHidden: async (ref) => (await integrationSecrets?.forgetHidden(ref)) ?? false,
    registerBroker: (broker) => {
      if (integrationSecrets) integrationSecrets.registerBroker(broker);
      else integrationBrokers.push(broker);
    },
    use: async (input) =>
      (await integrationSecrets?.use(input)) ?? { state: "unavailable" as const },
  });
  // Integrations (docs/integrations.md): every binding, the inbox and the asks.
  const {
    integrations,
    inbox: integrationInbox,
    panelAsks,
    outsideReads,
    moveKeys: moveIntegrationKeys,
  } = startHomeIntegrations({
    host,
    paths,
    standIns,
    axiBinDir,
    forgeSignIns,
    keys: integrationKeys,
    gateway: githubGateway,
    tasks,
    panelOutside,
    crew: () => supervisor,
    decisions: () => decisions,
    deleteOutside: () => savedOutsideData.deleteNow(),
    policy: { home: policy, on: devicePolicy },
    now: ticker.now,
    emit,
    audit: (owner, call) => org.telemetry.audit(owner, call),
  });
  forges.attachIntegrations(() => integrations.changed());
  // Personal extensions: seed the workspace, compile what is there, watch it
  // (personal/homePersonal.ts); started before the supervisor because the
  // live build loop (Step 4) is the supervisor's delegate.
  const homePersonal = await startHomePersonal({
    host,
    paths,
    db,
    store: personalStore,
    repos,
    knowledge,
    skillsSourceDir: selfSourceDir,
    enabled: personalPanelsEnabled,
    tasks,
    preferences,
    sql,
    integrations,
    panelAsks,
    crew: () => supervisor,
    pluginRecords,
    runbooks,
    clock: ticker,
    emit,
  });
  const { personal, panelMounts } = homePersonal;
  startTimings.mark("personal-workspace");
  const { decisions, moveDecisionKeys, programQuestions, classifier } = startHomeQuestions({
    paths,
    standIns,
    settings,
    secrets: integrationKeys,
    vault,
    auth,
    routing: homeRouting,
    quota,
    sessionFactories,
    noteCutOff,
    recordUsage,
    broadcastEvent,
  });
  const { browserData, readBrowsers, browserDisabled } = startHomeBrowsers({
    host,
    paths,
    tasks,
    workDevices,
    devices,
    taskFacts,
    broadcastEvent,
    policy,
    saidPolicies,
    placed,
    emit,
    audit: org.telemetry,
  });
  browsersThere = browserData?.there;
  const taskCommands = await openTaskChannel({
    host,
    paths,
    axiBinDir,
    tasks,
    jobs,
    shellGroups,
    browsers: browserData,
    browserDisabled,
  });
  taskFacts.browserDisabled = browserDisabled;
  taskFacts.browser = (taskId) => readBrowsers()?.fact(taskId);
  startTimings.mark("task-channel");
  // Files on the captain's other computers, for every crewmate (docs/files.md).
  const files = startHomeFiles({
    paths,
    homeName,
    homeOwnName: sourceComputer,
    machines: placed,
    onThisMac: (deviceId) => devices.onThisMac(deviceId),
    work: workDevices,
    tasks,
    crew: () => supervisor,
    ...(host.setAsideProcess ? { setAsideProcess: host.setAsideProcess } : {}),
  });
  // A computer connected on an older Firstmate takes no new work: answered
  // by the devices list, which is made after the supervisor.
  const { takesNoWorkUntilUpdated } = homeDevices;
  const automaticPlacement = startHomeAutomaticPlacement({
    homeDevices,
    tasks,
    router,
    repos,
    quotaCatalogModels,
    slots,
    laid: laidBudgets,
    homeRouting,
    supervisor: () => supervisor,
    forgeSignIns,
    homeName,
    decisions,
    knowledge,
  });
  // What a closed task left running on this Mac stops at its close, before
  // its working copy and temporary folder go (docs/leftover-programs.md).
  const leftoverPrograms = leftoverProgramsAt(paths.crewmatesDir, placed.keptJobs, tasks);
  const leftBehind = leftoverPrograms.leftBehind(() => loadLine.snapshot().runs);
  // Where the captain's input comes from, for a crewmate's card that needs
  // them at a named computer (docs/devices.md, "Where the captain is").
  const captainPlaces = new CaptainPlaces({
    devices: () => devices.list(),
    homeName,
    now: ticker.now,
    onPhone: () => emit("inf:window:captain-on-phone", {}),
  });
  // What a /feedback report's command reads and keeps (docs/feedback.md).
  const feedbackHost = startHomeFeedback({
    host,
    computerName: sourceComputer,
    chosenName: () => devices.names.own(),
    computers: () => computers,
    vault,
    repos,
    forgeSignIns,
    accountForge: forges.accountForge,
    secrets: () => secrets,
    integrations,
    tasks,
    timeline,
    githubGateway,
  });
  const cardDrafts = new CardDrafts(db, (draft) => emit("inf:cards:draft", draft));
  // The search services the person adds with their own keys and the routed search (docs/web-search.md).
  const { webSearchKeys, webSearch } = openHomeWebSearch({
    keys: integrationKeys,
    settings,
    packaged: host.app.packaged,
    accounts: (providerId) => vault.list(providerId),
    sessions: sessionFactories,
    bindAccount: (accountId, providerId) => crewBinder.bindAccount(accountId, providerId),
    selectAccount: (taskId, providerId) => homeRouting.accounts.selectForSpawn(taskId, providerId),
    availableModels: () => routableModels(),
    catalog: () => quota.latestModels()?.models ?? [],
    // A task on a computer that runs work searches with a model its sign-ins serve.
    poolThere: async (deviceId, taskId) => {
      const pool = await placed.served(deviceId, false, taskId);
      return { available: slots.routable(pool.available).models, catalog: pool.catalog };
    },
    recordUsage,
  });
  // The crew's pictures from a Codex plan or Grok subscription, from the Image generation
  // list (docs/image-generation.md), reading each computer's accounts through the port once it
  // is built below.
  let imageSignIns: (machineId: string) => SignInsNow | null = () => null;
  const images = new HomeImages({
    choice: () => settings.getImageGeneration(),
    signIns: (machineId) => imageSignIns(machineId),
    workComputers: () => deviceSignIns.deviceIds(),
    sessions: sessionFactories,
    bindAccount: (accountId, providerId) => crewBinder.bindAccount(accountId, providerId),
    availableModels: () => routableModels(),
    catalog: () => quota.latestModels()?.models ?? [],
    recordUsage,
  });
  const actionGate = actionGateAtHome(tasks, crewApproval, crewRecords, decisions);
  const supervisor: CrewSupervisor = startHomeCrew({
    actionGate,
    webSearch,
    images,
    captainPlaces,
    decisions,
    tasks,
    automaticPlacement,
    host,
    programQuestions,
    slots,
    settings,
    ...homeOwn,
    runbooks,
    sourceLocation,
    sessionFactories,
    placed,
    takesNoWorkUntilUpdated,
    reachOf,
    homeDevices,
    crewBinder,
    vault,
    classifier,
    workspace,
    repos,
    timeline,
    taskTime,
    cardStore,
    knowledge,
    inbox,
    router,
    auth,
    selectors: homeRouting.selectors,
    recordReader,
    noteCutOff,
    costLimitStore,
    recordUsage,
    usageStore,
    paths,
    ticker,
    credentialHealth: own.health,
    forgeSignIns,
    jobs,
    jobEnds,
    computerLoads,
    ledger,
    changeDelivery,
    integrations,
    githubGateway,
    panelAsks,
    workflowEvidence,
    batches,
    forgeFor,
    leftoverPrograms,
    step,
    homePersonal,
    readBrowsers: () => browserData,
    browserDisabled,
    crewApproval,
    taskCommands,
    feedback: feedbackHost,
    leftBehind,
    loadLine,
    files,
    availableModels,
    quota,
    broadcastEvent,
    scheduleWorkPresentation: () => scheduleWorkPresentation("crew"),
    crewCountsPass: () => crewCountsPass(),
    notifier,
    cardDrafts,
    emit,
    onCardsChanged: () => onCardsChanged(),
    onCardPlaced: (card) => onCardPlaced(card),
    later: {
      projectContributions: () => projectContributions,
      secrets: () => secrets,
      secretBrings: () => secretBrings,
      fileRules: (repoId) => scheduler.fileRules(repoId),
      port: () => computerPort,
      firstmate: () => firstmate,
    },
  });
  taskFacts.runsOn = (record) => supervisor.placement.runsOnFact(record);
  taskFacts.place = (record) => supervisor.placement.taskPlace(record);
  taskFacts.computerMove = (record) => ({
    ...supervisor.moves.computerMoveFacts(record),
    ...supervisor.moves.modelSwitchFacts(record),
  });
  taskFacts.turnStartedAt = (record) => supervisor.facts.turnStartedAt(record.id);
  taskFacts.loadRuns = (record) => {
    const reading = computerLoads.read(record.deviceId ?? null);
    return reading?.status === "fresh"
      ? reading.runs.filter((run) => run.taskId === record.id)
      : [];
  };
  closingResolutionOf = (taskId) => supervisor.cards.newestResolutionForTask(taskId);
  taskFacts.cardStack = supervisor;
  const { secrets, secretBrings } = startHomeSecrets({
    host,
    paths,
    placed,
    beforeAct,
    supervisor,
    tasks,
    emit,
    homeName,
    deviceById,
    workDevices,
    devices,
    broadcastEvent,
  });
  integrationSecrets = secrets;
  for (const broker of integrationBrokers.splice(0)) secrets.registerBroker(broker);
  // A Google sign-in an earlier version kept in its own file, the keys an
  // earlier version kept on an MCP server's line, and a decision model's key
  // an earlier version kept in its own file move into Secrets now.
  void moveIntegrationKeys();
  void moveDecisionKeys();
  taskFacts.workPosture = (record) => supervisor.postures.workPosture(record);
  taskFacts.waitFacts = (record) => supervisor.postures.workWaitFacts(record);
  const presentation = startHomeWorkPresentation({
    tasks,
    taskProtocol,
    broadcastEvent,
    measurePass,
    step,
    passSteps,
    eventSeam,
    inbox,
    ticker,
  });
  const { workPresentation } = presentation;
  holdUpdates = presentation.holdUpdates;
  scheduleWorkPresentation = presentation.scheduleWorkPresentation;
  crewCountsPass = presentation.crewCountsPass;

  // The microphone note an earlier version raised on the first hold to talk
  // is a line under the input now (docs/composer.md, "Voice"); one still on
  // the stack comes down.
  supervisor.cards.hostCards.withdrawHostCard(
    "card-voice-mic-primer",
    "microphone line under the input",
  );
  // Seed the notifier with the restored stack: cards surviving a restart are
  // old news, and only cards born after this moment ping.
  notifier.observe(supervisor.cards.ended.stack());
  // The old name's warning card, once per folder (docs/integrations.md, "The inbox").
  integrationInbox.warnOldNameThrough((card) => supervisor.cards.hostCards.raiseHostCard(card));
  const { pluginInstaller, removePanel } = await startHomePlugins({
    pluginRecords,
    runbooks,
    paths,
    personalStore,
    supervisor,
    broadcastEvent,
    personal,
    preferences,
    tasks,
  });
  startTimings.mark("crew-plugins");
  const { projectContributions, projectSetups, projectChanges, teamQueueLeft } = startHomeProjects({
    repos,
    tasks,
    devices: () => devices.list(),
    forgeFor,
    supervisor,
    broadcastEvent,
    notify: (notice) => firstmateForSeat?.notifyOp(notice, "agent"),
    // The scheduler starts below; a move card is only asked for later.
    automationsAbout: (projectId) =>
      scheduler.rules().filter((rule) => rule.projectId === projectId).length,
    fileRulesOf: (repoId) => scheduler.fileRules(repoId).length,
  });
  // A sign-in where projects live, as the captain meets it (PR 1.2), and
  // the first read of every sign-in, below the UI.
  forges.attachCrew({
    supervisor,
    tasks,
    broadcastEvent,
    settings,
    resumeProjectSetups: (host) => projectSetups.resumeAfterSignIn(host),
  });
  // The quiet-crewmate watchdog (P4): a stalled turn surfaces instead of
  // spinning forever; escalation only, never an automatic interrupt.
  supervisor.watch.startWatchdog(ticker);
  servePlacedToCrew({ placed, supervisor, workDevices, ticker });
  // Your devices, Remove and Update, and each computer's setup and update
  // cards (docs/devices.md), now that the supervisor holds the stack.
  const { computers, setup: deviceSetup } = homeDevices.attachCrew({
    supervisor,
    placed,
    repos,
    ticker,
  });
  // The boot sweep (R1): overdue parked decisions return, and time gates
  // that passed while the app was closed dispatch once, now.
  void supervisor.watch.sweepGates(ticker.now());
  // A hold that waited for this Mac's app update ends once it is installed (INF-5578).
  supervisor.holdRules.appRan(null, host.app.version);
  // Fleet hygiene (interaction P0, WI-7): closed rows still holding a
  // worktree, and worktree directories no record explains, retire it with
  // their unlanded work saved first; leftover task branches are reported
  // as one feed line - never deleted.
  void supervisor.watch.reconcileFleetHygiene().catch((caught) => {
    console.warn("[fleet] reconciliation failed:", caught);
  });
  // Warm pool: returns a quit interrupted finish, and idle trees past the
  // pool's budget or age are retired (into the trash swept next).
  workspace.sweepPool();
  // Retired worktrees a quit left half-deleted finish deleting, below the UI.
  workspace.sweepTrash();
  // What a closed task left on disk goes on its owners' clocks (docs/task-retention.md).
  const keptFiles = startHomeTaskFiles(devices, homeName, {
    paths,
    tasks,
    placed,
    workspace,
    leftoverPrograms,
    workDevices,
    ticker,
    settings,
    outsideReads,
  });
  const flagship = new Flagship({
    vault,
    settings,
    quota,
    baseRuntime: auth.modelRuntime,
    // Every seat-binding decision is an account row on the one ledger.
    decisions: ledger,
  });
  // The dev-only local seat (roadmap 1.7, docs/local-orchestrator.md): an
  // unpackaged checkout may point the Firstmate - only the Firstmate - at a
  // local OpenAI-compatible endpoint. The resolver answers nothing for a
  // packaged build whatever the environment says, so the release carries
  // no way to re-point its orchestrator.
  // The row (Settings -> General, dev only) and the environment make the
  // same choice; a later write hands the Firstmate its new seat, and it
  // binds at an idle boundary like an explicit pin.
  let firstmateForSeat: FirstmateAgent | undefined;
  const localOrchestrator = new LocalOrchestratorService({
    isPackaged: host.app.packaged,
    env: process.env,
    paths,
    settings,
    broadcastEvent,
    onSeat: (seat) => firstmateForSeat?.setLocalOrchestrator(seat),
  });
  const localSeat = await localOrchestrator.boot();
  startTimings.mark("local-orchestrator");
  // Persistent cron prompts (R3) wake the first mate through the inbox, late-bound as it is built
  // below; the scheduler follows each delivery's row, and runbooks bring the heartbeat's rule.
  let notifyFirstmate: (wake: TypedWake, origin: "scheduled") => number | null = () => null;
  // One home record of declined app-raised offers, written only by SettingsStore (INF-9313 part 2).
  const offerAnswers = new OfferAnswers(settings, ticker.now);
  supervisor.hostOps.setDeclineOffer((arg) => {
    offerAnswers.recordFromArg(arg);
  });
  const { scheduleStore, eventScreenOffer, scheduler, projectFiles } = startHomeAutomation({
    db,
    decisions,
    supervisor,
    broadcastEvent,
    notifyFirstmate: (wake, origin) => notifyFirstmate(wake, origin),
    inbox,
    now: ticker.now,
    tasks,
    integrations,
    integrationInbox,
    runbooks,
    repos,
    defaultBranchHead: (repoDir, fetch) => workspace.projectFilesHead(repoDir, fetch),
    offerAnswers,
  });
  const decisionUses = { db, tasks, models: decisions, settings, ticker };
  const corrections = startCorrections({
    ...decisionUses,
    inbox,
    cards: cardStore,
    supervisor,
    knowledge,
    repos,
  });
  const tagging = startTaskTagger({ ...decisionUses, broadcastEvent });
  // The first mate's allowance line names every computer's accounts; the port is built after it.
  const firstmate = startHomeFirstmate({
    step,
    corrections,
    workDevices,
    computers,
    ownKeyAt: (address) => devices.ownKeyPlacedIn(address),
    homeComputerName: homeName,
    host,
    runbooks,
    paths,
    inbox,
    ticker,
    settings,
    onCaptainTurnAccepted: () => onCaptainTurnAccepted(),
    forges,
    integrations,
    secrets,
    sharing,
    auth,
    flagship,
    quota,
    antigravity,
    vault,
    setKeepGoingOnCredits: (...args) => setKeepGoingOnCredits(...args),
    ...lateSavedResetCalls(() => savedResets),
    savedResetsSpent: (accountId) => savedResetsSpent(accountId),
    broadcastEvent,
    sessionFactories,
    localSeat,
    routing: homeRouting,
    slots,
    homeQuota,
    repos,
    supervisor,
    tasks,
    batches,
    knowledge,
    scheduler,
    keptJobs: placed.keptJobs,
    selfSourceDir,
    source,
    sourceLocation,
    noteCutOff,
    recordUsage,
    ledger,
    preferences,
    personal,
    pluginInstaller,
    panelMounts,
    projectSetups,
    projectChanges,
  });
  firstmateForSeat = firstmate;
  notifyFirstmate = (wake, origin) => firstmate.notifyOp(wake, origin);
  homePersonal.attachFirstmate((wake) => firstmate.notifyOp(wake, "agent"));
  homeDevices.cardAdds.attach((wake) => firstmate.notifyOp(wake, "agent"));
  const terminalStepsUse = { homeName, tasks, supervisor, devices, workDevices, standIns };
  startTerminalSteps({ ...terminalStepsUse, tell: (wake) => firstmate.notifyOp(wake, "agent") });
  const observeFseventsd = startHomeFseventsd({
    homeName,
    app: host.app,
    watched: fseventsdWatched,
    supervisor,
    settings,
    standIns,
    homeDevices,
  });
  attachComputerNotices(homeDevices, {
    tasks,
    moves: supervisor.moves,
    cards: supervisor.cards,
    here: leftBehind,
    work: workDevices,
    notify: (wake) => notifyFirstmate(wake, "scheduled"),
    steer: (taskId, wake) => supervisor.steer.heavyRunQuiet(taskId, wake),
    inbox,
    observeDaemon: observeFseventsd,
    onHomeMac: (id) => homeDevices.pairing.onThisMac(id),
    broadcast: broadcastEvent,
  });
  // The freeze recorder, in alpha builds only (docs/freeze-recorder.md).
  let taskWriteCount = 0;
  tasks.onChange((change) => {
    if (!change.republish && !change.presentation) taskWriteCount += 1;
  });
  const freezeRecorder = startHomeFreezeRecorder({
    host,
    paths,
    build: () => readSelfSourceIdentity(sourceLocation),
    steps: passSteps,
    projects: () => repos.list(),
    notify: (wake) => notifyFirstmate(wake, "scheduled"),
    taskWrites: () => taskWriteCount,
  });
  holdSeat = (accountId) => firstmate.holdSeatFor(accountId);
  if (!options.paused) {
    scheduler.start(ticker);
    projectFiles.start(ticker);
  }
  const savedOutsideData = startHomeSavedOutsideData({
    paths,
    outsideReads,
    panelOutside,
    tasks,
    integrations,
    claudeLoginFolders,
    settings,
    firstmate,
    supervisor,
    placed,
    scheduleStore,
    inbox,
    ticker,
  });
  // Before boot recovery: its cut-off sweep reads accounts through it.
  const { providerViews, computerPort } = startHomeComputerPort({
    own,
    auth,
    claudeBackend,
    kiroBackend,
    forgeSignIns,
    homeQuota,
    settings,
    slots,
    firstmate,
    supervisor,
    emit,
    firstRun: () => firstLaunch.firstRun,
    now: ticker.now,
    tasks,
    workspace,
    policy,
    homeDevices,
    placedCopies: placed.copies,
    saidPolicies,
  });
  if (!options.paused) ticker.start();
  // R2 wakes: the agent through its inbox (origin the `agent` stamp), a crewmate's next turn.
  tellJobEnd = (end) =>
    end.ownerId === "firstmate"
      ? tellFirstmateJobEnd(end, {
          note: broadcastEvent,
          wake: (wake) => firstmate.notifyOp(wake, "agent"),
          taskTitle: (id) => tasks.get(id)?.title,
        })
      : supervisor.watch.deliverJobEnd(end);
  // Boot recovery (bootRecovery.ts): safe mode once, each job end the last run left, then the
  // cut-off, inbox and idle sweeps, and supervision-lane wakes go to the first mate.
  if (!options.paused)
    recoverAtBoot({
      enteredSafeMode,
      jobs: jobEnds,
      supervisor,
      inbox,
      now: ticker.now,
      broadcastEvent,
    });
  const { claudeCards, syncClaudeCards, syncSignInAgain } = startHomeAccountCards({
    deviceSignIns,
    computerPort,
    homeRouting,
    tasks,
    placed,
    supervisor,
    ticker,
    router,
    broadcastEvent,
    offerAnswers,
    vault,
    homeQuota,
    firstmate,
    scheduleWorkPresentation: (trigger) => scheduleWorkPresentation(trigger),
  });
  const accountUpkeep = startHomeAccountUpkeep({
    own,
    deviceSignIns,
    computerPort,
    slots,
    flagship,
    broadcastEvent,
    homeDevices,
    placedWork,
    onDeviceCredits: (deviceId) => onDeviceCredits(deviceId),
    scheduleWorkPresentation: (trigger) => scheduleWorkPresentation(trigger),
    supervisor,
    deviceSetup,
    syncClaudeCards,
    syncSignInAgain,
    claudeCards,
    ticker,
    quota,
    firstmate,
    reconcileFirstRun: () => reconcileFirstRun(),
    step,
  });
  workComputers = () => deviceSignIns.deviceIds().map((deviceId) => computerPort.at(deviceId));
  imageSignIns = (machineId) => computerPort.atMachine(machineId).signIns.now();
  firstmate.startDeliveryAtBoot();
  const credits = startHomeCredits({
    homeQuota,
    vault,
    quota,
    deviceSignIns,
    computerPort,
    cards: supervisor.cards.hostCards,
    models: decisions,
    version: host.app.version,
    broadcastEvent,
    offerAnswers,
  });
  setKeepGoingOnCredits = credits.setKeepGoingOnCredits;
  savedResets = credits.savedResets;
  onSpentAt = credits.onSpentAt;
  onCreditsAt = credits.onCreditsAt;
  savedResetsSpent = credits.savedResetsSpent;
  onDeviceCredits = credits.onDeviceCredits;
  const sweeps = accountUpkeep.startSweeps(credits);
  onQuotaRefreshed = sweeps.onQuotaRefreshed;
  onCatalogSettled = sweeps.onCatalogSettled;
  // The first launch and the startup note (firstLaunch.ts).
  const firstLaunch = startFirstLaunch({
    host,
    paths,
    standIns,
    settings,
    routing: { firstmateRoutableModels: homeRouting.firstmateRoutableModels, availableModels },
    flagship,
    localOrchestrator,
    vault,
    auth,
    firstmate,
    tasks,
    cards: cardStore,
    repos,
    hasConnections: () => integrations.hasConnections() || devices.mayHoldDevices(),
    supervisor,
    cardDrafts,
    sharing,
    deviceSetup,
    now: ticker.now,
    emit,
  });
  reconcileFirstRun = () => firstLaunch.reconcile();
  onCardsChanged = () => firstLaunch.cardsChanged();
  onCardPlaced = (card) => firstLaunch.cardPlaced(card);
  onCaptainTurnAccepted = () => firstLaunch.captainTurnAccepted();
  eventSeam.attachFirstLaunch((taskId) => firstLaunch.crewmateStarted(taskId));
  firstLaunch.begin();
  const stopAccountIntervals = sweeps.startIntervals();
  const observe = startHomeObserve({
    host,
    db,
    tasks,
    settings,
    repos,
    firstmate,
    crewmateTranscript,
    supervisor,
    eventSeam,
  });
  if (!options.paused) {
    quota.start();
    // The daily read of each phone's box of letters (docs/phone-push.md, "Letters").
    notifier.start();
  }
  const updateChecker = startHomeUpdateChecker({
    host,
    supervisor,
    policy,
  });
  startTimings.mark("firstmate-wiring");
  startTimings.finish();
  return {
    paths,
    someoneHere,
    recordDatabase: db,
    cardFiles: homeCardFileReads((cardId) => cardStore.get(cardId), paths, files),
    cardDrafts,
    captainPlaces,
    timeline,
    auth,
    vault,
    setKeepGoingOnCredits: (...args) => setKeepGoingOnCredits(...args),
    setBudget: (accountId, budget) => homeQuota.setBudget(accountId, budget),
    claudeSignInEnded: claudeCards.signInEnded,
    ...lateSavedResetCalls(() => savedResets),
    codexSignedIn: (accountId) => vault.codexSignedIn(accountId),
    flagship,
    scheduler,
    projectFiles,
    ticker,
    step,
    jobs,
    shellGroups,
    providerViews,
    computerPort,
    policy,
    localYes: yesAtHome.localYes,
    hooks: homeOwn.homeHooks,
    saidPolicies,
    claudePolicy: async () => {
      const read = await readClaudeWorkSettings(claudeWorkSettings).catch(() => undefined);
      return read ? claudeCrewMode(read) : null;
    },
    availableModels,
    slots,
    servedModels: served,
    decisions,
    eventScreenOffer,
    corrections,
    tagging,
    stopLivenessSweep: () => {
      stopPolicyPush();
      yesAtHome.stop();
      stopTailscalePolicy();
      if (!options.policy) policy.stop();
      stopAccountIntervals();
      // The daily read of each phone's box of letters (docs/phone-push.md, "Letters").
      notifier.stop();
      return usageRoutes.stop(() => usage.usageReporter.stop().then(() => org.telemetry.stop()));
    },
    stopWorkPresentation: () => workPresentation.dispose(),
    supervisor,
    tasks,
    taskProtocol,
    firstmate,
    firstRun: firstLaunch.firstRun,
    localOrchestrator,
    observe,
    crewLive,
    usage: { ...usageReads(usageStore, slots, recordReader), ...usageRoutes.reads },
    costLimit: {
      view: () => appCostLimitView(),
      set: async (limit) => {
        settings.setTaskCostLimit(limit);
        return appCostLimitView();
      },
    },
    pluginFetch: createMediatedFetch(),
    sql,
    recordReader,
    personal,
    removePanel,
    panelMounts,
    get browsers() {
      return readBrowsers();
    },
    ...(browserData ? { browserData } : {}),
    browserDisabled,
    ...(taskCommands ? { taskCommands } : {}),
    launchWatch,
    runNote,
    repos,
    projectSetups,
    projectContributions,
    projectChanges,
    teamQueueLeft,
    batches,
    workspace,
    forges: forgeSignIns,
    integrations,
    integrationInbox,
    secrets,
    secretBrings,
    savedOutsideData,
    keptFiles,
    devices,
    ownComputerName: sourceComputer,
    settledBeforeAct,
    computers,
    inviteDevice: homeDevices.inviteDevice,
    appBundle: () => homeDevices.appBundle,
    farBuild: homeDevices.farBuild,
    // The committed source a computer matched to this run from source builds.
    homeSource: () => (starter ? homeSourceOf(starter) : null),
    remoteLogin,
    cardAdds: homeDevices.cardAdds,
    nearbyMacs: homeDevices.nearbyMacs,
    homeAnnouncement: homeDevices.homeAnnouncement,
    stopPhoneDoor: homeDevices.stopPhoneDoor,
    tailscale,
    privacyWatch: homeDevices.privacyWatch,
    freezeRecorder,
    sshConnections,
    resetFarewells,
    workDevices,
    computerResources,
    computerResourceFeed,
    loadLine,
    computerLoads,
    automaticPlacement,
    placed,
    keptRunning: keptRunningAt(placed.keptJobs, workDevices, devices, homeName),
    leftovers: leftoverPrograms,
    deviceSignIns,
    webSearchKeys,
    images,
    forgeChanges: forges.changes,
    forgeProjects: forges.projects,
    forgeProjectsListed: forges.projectsListed,
    broadcastEvent,
    activityRun: eventSeam.activityRun,
    quota,
    // Opening Settings reads each account's list unless it was tried in the
    // last ten periods (ten minutes in a packaged app); nothing waits on it.
    allowanceOpened: () => {
      void readStale(SETTINGS_READ_GAP_TICKS * ticker.periodMs);
      return antigravity.opened();
    },
    checkModels: (accountId) => antigravity.checkModels(accountId, checkAccount),
    settings,
    notificationsSwitched: () => notifier.switched(),
    runbooks,
    preferences,
    sharing,
    activity,
    knowledge,
    updateChecker,
  };
}
