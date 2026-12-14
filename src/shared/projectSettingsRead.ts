import { type RepoView, reviewGateOn } from "./repos";

/** The project list a settings read shows, including the working branch. */
export function projectSettingsRead(projects: RepoView[]): Record<string, unknown>[] {
  return projects.map(
    ({
      id,
      name,
      scope,
      path,
      origin,
      host,
      kind,
      delivery,
      autonomy,
      decisionCards,
      rigor,
      costLimit,
      placementRequirements,
      noChecks,
      batchGap,
      contributorDisclosure,
      fileSettings,
      reviewGate,
      workingBranch,
    }) => ({
      id,
      name,
      scope,
      path,
      origin,
      host,
      kind,
      delivery,
      autonomy,
      decisionCards: decisionCards ?? "ask",
      rigor,
      costLimit,
      placementRequirements,
      requireChecks: !noChecks,
      reviewGate: reviewGateOn({ reviewGate }),
      batchGap: batchGap ?? null,
      contributorDisclosure: contributorDisclosure ?? null,
      ...(fileSettings ? { fileSettings } : {}),
      workingBranch: workingBranch ?? null,
    }),
  );
}
