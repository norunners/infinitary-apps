/**
 * Renderer-only behavior: no native key hold, sign-in, permissions, restart,
 * containment, client boundary or worktree-settlement claim. These still use
 * real hidden Electron windows and isolated HOME/userData; only their lane is
 * shared. New suites default to the serial desktop lane until reviewed here.
 */
export const RENDERER_SUITES = [
  "crew-orbit.spec.ts",
  "activity-updates.spec.ts",
  "last-turn.spec.ts",
  "observe-windowing.spec.ts",
  "side-rails.spec.ts",
  "stack-visibility.spec.ts",
  "still-character.spec.ts",
  "subscriptions-instruments.spec.ts",
  "task-record-height.spec.ts",
  "ui-kit-panel.spec.ts",
].map((file) => `**/${file}`);

/**
 * Real application boundaries with private HOME, userData, repositories, client
 * stubs and listening ports. These retain the full app and all assertions;
 * process isolation, not a weaker mock, allows independent scenarios to overlap.
 * A file joins once a review finds it needs nothing one at a time and it passes
 * under the parallel lanes' load in a full Mac and Linux run (INF-741).
 * Voice, measured paint budgets, demo recordings and the files that read the
 * host's own load or window focus remain in the desktop lane (docs/testing.md).
 */
export const APPLICATION_SUITES = [
  // INF-1258: recent journeys with private fixtures; full Mac/Linux qualification.
  "copilot-sign-in.spec.ts",
  "crew-board-delta.spec.ts",
  "integrations-inbox.spec.ts",
  "macos-privacy.spec.ts",
  "move-task.spec.ts",
  "panel-header-alignment.spec.ts",
  "program-grouping.spec.ts",
  "program-run.spec.ts",
  "project-focus.spec.ts",
  "record-pointer.spec.ts",
  "reply-progress.spec.ts",
  "row-press-card-appears.spec.ts",
  "self-merge-note.spec.ts",
  "task-browser-form-reload.spec.ts",
  "task-browser-sign-ins.spec.ts",
  "task-browser-user-agent.spec.ts",
  "waiting-crewmate.spec.ts",

  "activity-runs.spec.ts",
  "add-project.spec.ts",
  "agents-reach.spec.ts",
  "allowance-pending-on-connect.spec.ts",
  "answer-delivery.spec.ts",
  "answer-task.spec.ts",
  "app-actions.spec.ts",
  "app-close.spec.ts",
  "automation-actions.spec.ts",
  "app-git.spec.ts",
  "appearance.spec.ts",
  "automation-panel.spec.ts",
  "automation-events.spec.ts",
  "autonomy.spec.ts",
  "cap-gate.spec.ts",
  "card-action-feedback.spec.ts",
  "card-body-file.spec.ts",
  "card-changes.spec.ts",
  "card-containment.spec.ts",
  "card-departure.spec.ts",
  "card-effect-gate.spec.ts",
  "card-evidence.spec.ts",
  "card-facts-link.spec.ts",
  "card-keyboard.spec.ts",
  "card-local-links.spec.ts",
  "card-maximize.spec.ts",
  "card-pictures.spec.ts",
  "card-questions.spec.ts",
  "card-reading-place.spec.ts",
  "card-reveal-interruption.spec.ts",
  "card-scripts.spec.ts",
  "card-sent-settings.spec.ts",
  "card-task-keys.spec.ts",
  "card-threads.spec.ts",
  "card-viewport-height.spec.ts",
  "check-refresh.spec.ts",
  "claude-seat-overflow.spec.ts",
  "claude-stopped-report.spec.ts",
  "closed-blockers.spec.ts",
  "computer-clusters.spec.ts",
  "create-panel-slot.spec.ts",
  "crew-hover.spec.ts",
  "crew-idle-helper.spec.ts",
  "crew-model-labels.spec.ts",
  "custom-api.spec.ts",
  "custom-context-compaction.spec.ts",
  "custom-usage.spec.ts",
  "device-setup.spec.ts",
  "device-sign-ins.spec.ts",
  "devices-reach-after-drop.spec.ts",
  "external-release.spec.ts",
  "focus-recovery.spec.ts",
  "forge-seam.spec.ts",
  "forge-signin.spec.ts",
  "forge-signin-health.spec.ts",
  "forge-signin-reads.spec.ts",
  "frame-focus.spec.ts",
  "frame-scrollbar-threshold.spec.ts",
  "gitlab-delivery.spec.ts",
  "gitlab-signin.spec.ts",
  "hero-shot.spec.ts",
  "holds-place.spec.ts",
  "honest-settles.spec.ts",
  "installed-devices.spec.ts",
  "integrations.spec.ts",
  "integrations-mcp.spec.ts",
  "installed-panel-containment.spec.ts",
  "installed-panels.spec.ts",
  "keyboard-regions.spec.ts",
  "keyboard-routing.spec.ts",
  "keyboard-settings.spec.ts",
  "knowledge-gate.spec.ts",
  "knowledge.spec.ts",
  "layout-invariants.spec.ts",
  "lesson-loop.spec.ts",
  "login-search-path.spec.ts",
  "model-lists.spec.ts",
  "model-reasoning.spec.ts",
  "observe-accounting.spec.ts",
  "observe-gate.spec.ts",
  "panel-cards.spec.ts",
  "panel-fractional-height.spec.ts",
  "panel-tasks.spec.ts",
  "past-card-show.spec.ts",
  "card-width.spec.ts",
  "check-repair.spec.ts",
  "claude-client-required.spec.ts",
  "claude-crew-cutoff.spec.ts",
  "claude-crew-turn.spec.ts",
  "claude-default-login.spec.ts",
  "claude-seat-cutoff.spec.ts",
  "claude-seat-instructions.spec.ts",
  "claude-seat.spec.ts",
  "closing-note.spec.ts",
  "decision-models.spec.ts",
  "dependency-wait.spec.ts",
  "dev-observe.spec.ts",
  "failed-turn.spec.ts",
  "file-drop.spec.ts",
  "filed-task-model.spec.ts",
  "finding-relay.spec.ts",
  "frame-answers.spec.ts",
  "frame-vehicle.spec.ts",
  "idle-ladder.spec.ts",
  "knowledge-browser.spec.ts",
  "knowledge-directions.spec.ts",
  "knowledge-panel-refresh.spec.ts",
  "knowledge-references.spec.ts",
  "local-orchestrator.spec.ts",
  "main-process-errors.spec.ts",
  "personal-panels.spec.ts",
  "personal-resources.spec.ts",
  "phase4-cards.spec.ts",
  "phase7-shellops.spec.ts",
  "project-add-safety.spec.ts",
  "project-setup-card.spec.ts",
  "quit-mid-turn.spec.ts",
  "rail-overflow.spec.ts",
  "record-activity.spec.ts",
  "region-shot.spec.ts",
  "release-menu.spec.ts",
  "request-merge.spec.ts",
  "required-action-row.spec.ts",
  "retrieval-routing.spec.ts",
  "runs-on.spec.ts",
  "saved-data-refusal.spec.ts",
  "multiline-composer.spec.ts",
  "needs-reauth.spec.ts",
  "notes.spec.ts",
  "older-profile.spec.ts",
  "older-profile-delivery.spec.ts",
  "ollama-context.spec.ts",
  "personal-panels-hardening.spec.ts",
  "personalize.spec.ts",
  "phase0-guardrails.spec.ts",
  "phase2-crewmate.spec.ts",
  "phase3-substrate.spec.ts",
  "phase5-model-catalog.spec.ts",
  "phase5-quota.spec.ts",
  "preferences.spec.ts",
  "program-constellation.spec.ts",
  "projects-folder.spec.ts",
  "quota-live-sensor.spec.ts",
  "record-controls.spec.ts",
  "record-linked-activity.spec.ts",
  "relayed-decision.spec.ts",
  "release-notes.spec.ts",
  "remove-project.spec.ts",
  "report-sort.spec.ts",
  "sequences-claude.spec.ts",
  "sequences.spec.ts",
  "settings-save-recovery.spec.ts",
  "source-start.spec.ts",
  "stage-reveals.spec.ts",
  "start-again.spec.ts",
  "suggest-tags.spec.ts",
  "task-board-moves.spec.ts",
  "task-board-pages.spec.ts",
  "task-browser-actions.spec.ts",
  "task-browser-diagnostics.spec.ts",
  "task-browser-file-request.spec.ts",
  "task-browser.spec.ts",
  "task-browser-handoff.spec.ts",
  "task-browser-saved-sign-ins.spec.ts",
  "task-browser-view.spec.ts",
  "task-browser-booking.spec.ts",
  "task-card-links.spec.ts",
  "task-card-retirement.spec.ts",
  "task-crewmate.spec.ts",
  "task-policies.spec.ts",
  "task-record-cards.spec.ts",
  "task-record-stack.spec.ts",
  "task-tag-check.spec.ts",
  "task-tags.spec.ts",
  "task-wait-reason.spec.ts",
  "tasks-earlier.spec.ts",
  "tasks-from-elsewhere.spec.ts",
  "tasks-search.spec.ts",
  "tasks-working-count.spec.ts",
  "usage.spec.ts",
  "view.spec.ts",
  "view-floor.spec.ts",
  "whats-new.spec.ts",
  "window-shot.spec.ts",
  "window-size.spec.ts",
  "window-wash.spec.ts",
  "work-posture.spec.ts",
  "rigor-reviewed.spec.ts",
  "rigor-standard.spec.ts",
  "review-carefully.spec.ts",
  "routing-escalation.spec.ts",
  // The work mode's journey, split in five by owner, keeps its lane.
  "run-work.spec.ts",
  "run-work-command.spec.ts",
  "run-work-update.spec.ts",
  "run-work-ssh.spec.ts",
  "run-work-tasks.spec.ts",
  "settle-effects.spec.ts",
  "sharing.spec.ts",
  "spawn-model.spec.ts",
  "task-followup.spec.ts",
  "task-pictures.spec.ts",
  "task-protocol.spec.ts",
  "task-record.spec.ts",
  "thread-waiting.spec.ts",
  "update-channels.spec.ts",
  "user-data-folder.spec.ts",
  "workspace-inference.spec.ts",
].map((file) => `**/${file}`);

/**
 * Journeys whose far computer is this one: they reach it over its own SSH
 * server, or run the command for another computer on it. On Linux that far
 * computer needs an SSH server, which a compute Mac's arm64 Linux guest
 * lacks. So a journey request's Linux part that holds one (scripts/journey-budget.ts), and the full sweep's Linux group of
 * each lane that holds them all (FAR_LINUX_GROUP, scripts/journey-groups.ts),
 * run where LINUX_RUNNER sends them, never on the journeys kind's queue
 * (docs/testing.md, "Each Linux job's kind").
 */
export const FAR_LINUX_JOURNEYS = [
  "devices-address.spec.ts",
  "devices-reach-after-drop.spec.ts",
  "devices-ssh.spec.ts",
  "join-by-address.spec.ts",
  "run-work-command.spec.ts",
  "run-work-ssh.spec.ts",
];

/**
 * Desktop journeys that GitHub's Mac, a three-processor guest, runs too close
 * to a fixed line; where the desktop lane splits across GitHub's Macs, these
 * run in its last group, on the project's Mac (scripts/journey-groups.ts,
 * docs/testing.md, "Journey groups by measured time").
 * - The freeze journey grades the main thread's own processor time, which
 *   GitHub's Mac about doubles: it reached its 250 ms line on about one batch
 *   run in three with no app change (batch #796).
 * - The others took at least nine tenths of their 60-second test limit there
 *   in a trial or batch, against about half of it on the project's Mac; the
 *   quiet messages journey reached the limit in batch #805. A serial desktop
 *   journey on a guest that is not overloaded gets no load-clock allowance.
 * An outside contributor's pull request reaches none of the project's Macs, so
 * its run leaves that group to the batch its merge click puts it in
 * (contributors.yml).
 */
export const PROJECT_MAC_JOURNEYS = [
  "agent-hover-sidebar.spec.ts",
  "ambient-music.spec.ts",
  "bedrock-provider.spec.ts",
  "main-thread-freeze.spec.ts",
  "quiet-messages.spec.ts",
];

/** Shared by execution and INF-658's measured Mac placement. */
export const E2E_MAX_WORKERS = 10;

export const E2E_PROJECTS = [
  // Focused stylesheet composition, outside user-journey specs.
  { name: "styles", testDir: "tests/renderer", teardown: "desktop" },
  { name: "renderer", testMatch: RENDERER_SUITES, teardown: "desktop" },
  { name: "application", testMatch: APPLICATION_SUITES, teardown: "desktop" },
  {
    name: "desktop",
    testIgnore: [...RENDERER_SUITES, ...APPLICATION_SUITES],
    workers: 1,
    // A teardown lane runs after the parallel lanes even when one fails. This
    // keeps voice, paint budgets and demo recordings on a quiet host without
    // skipping the boundary workload on failure.
    // New suites conservatively enter this serial lane.
  },
];
