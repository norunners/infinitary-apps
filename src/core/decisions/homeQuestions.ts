import type { FmEvent } from "@shared/events";
import type { PiAuthService } from "../pi/piAuth";
import { startProgramQuestions } from "../program/programQuestions";
import type { QuotaService } from "../quota/quotaService";
import { DecisionKindClassifier } from "../routing/decisionKindClassifier";
import type { HomeRouting } from "../routing/homeRouting";
import type { SessionFactories } from "../session/session";
import { startHomeDecisions } from "./homeDecisions";

type DecisionOptions = Parameters<typeof startHomeDecisions>[0];
type ProgramOptions = Parameters<typeof startProgramQuestions>[0];

/**
 * The home's typed, bounded questions (docs/decision-models.md): the decision
 * models any module asks, a program's own questions and the spawn classifier.
 */
export function startHomeQuestions({
  paths,
  standIns,
  settings,
  secrets,
  vault,
  auth,
  routing,
  quota,
  sessionFactories,
  noteCutOff,
  recordUsage,
  broadcastEvent,
}: {
  paths: DecisionOptions["paths"];
  standIns: DecisionOptions["standIns"];
  settings: DecisionOptions["settings"] & ProgramOptions["settings"];
  secrets: DecisionOptions["secrets"];
  vault: DecisionOptions["vault"];
  auth: Pick<PiAuthService, "modelRuntime">;
  routing: Pick<
    HomeRouting,
    "decisionServedModels" | "capabilityFor" | "decisionNamedModels" | "accounts"
  >;
  quota: Pick<QuotaService, "latestModels">;
  sessionFactories: SessionFactories;
  noteCutOff: DecisionOptions["adapted"]["noteCutOff"];
  recordUsage: DecisionOptions["recordUsage"] & ProgramOptions["recordUsage"];
  broadcastEvent: (event: FmEvent) => void;
}) {
  const { decisionServedModels, capabilityFor, decisionNamedModels, accounts } = routing;
  // The decision models (decisions/homeDecisions.ts): typed, bounded questions for any module.
  const questionModels = {
    availableModels: () => decisionServedModels(),
    capabilityFor,
    quotaModels: () => quota.latestModels(),
    sessions: sessionFactories,
    // Whoever observes a typed cut-off records it on the account.
    noteCutOff,
  };
  const selectQuestionAccount = (taskId: string, piProviderId: string) =>
    accounts.selectForSpawn(taskId, piProviderId);
  const { decisions, moveKeys: moveDecisionKeys } = startHomeDecisions({
    paths,
    standIns,
    settings,
    secrets,
    vault,
    baseRuntime: auth.modelRuntime,
    adapted: { ...questionModels, namedModels: () => decisionNamedModels() },
    selectAccount: selectQuestionAccount,
    recordUsage,
    onNote: (text) => broadcastEvent({ type: "firstmate_note", text }),
  });
  // A program's ask() is answered by the person's own models, apart from
  // the decision models (programs/programQuestions.ts).
  const programQuestions = startProgramQuestions({
    paths,
    settings,
    vault,
    baseRuntime: auth.modelRuntime,
    models: questionModels,
    selectAccount: selectQuestionAccount,
    recordUsage,
  });
  // The class's first consumer (S7a): what a spawn IS, so the captain's table can route it.
  const classifier = new DecisionKindClassifier(decisions);
  return { decisions, moveDecisionKeys, programQuestions, classifier };
}
