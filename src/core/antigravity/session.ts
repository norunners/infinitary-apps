import { PolicyLocked } from "@shared/managedPolicy";
import {
  admits,
  LOCAL_MACHINE_ID,
  type ModelSession,
  type SessionFactory,
  type SessionSpec,
} from "../session/session";
import {
  ANTIGRAVITY_CONTROL_PROFILE,
  ANTIGRAVITY_WORDS,
  AntigravitySession,
  type AntigravitySessionDeps,
} from "./antigravitySession";

export {
  ANTIGRAVITY_CONTROL_PROFILE,
  ANTIGRAVITY_MODEL_PROVIDER,
  ANTIGRAVITY_WORDS,
} from "./antigravitySession";

/**
 * The Antigravity backend's `SessionFactory` (INF-3776): crewmates only, on
 * this computer's own installed program, on the sign-in the program holds.
 * The first mate and the one-shot roles are refused, so they stay on the
 * backends that serve them.
 */
export function createAntigravitySessionFactory(deps: AntigravitySessionDeps): SessionFactory {
  return {
    backend: "antigravity",
    controlProfile: ANTIGRAVITY_CONTROL_PROFILE,
    async open(spec: SessionSpec): Promise<ModelSession> {
      if (spec.binding.backend !== "antigravity") {
        throw new Error(`The Antigravity backend cannot open a ${spec.binding.backend} session.`);
      }
      if (spec.machine !== LOCAL_MACHINE_ID) {
        throw new Error(`An Antigravity session cannot run on machine ${spec.machine}.`);
      }
      if (!admits(ANTIGRAVITY_CONTROL_PROFILE, spec.needs)) {
        throw new Error("An Antigravity session cannot steer the way this session needs.");
      }
      // The program's own tools cannot be fenced (`providerFencesReaders`), so
      // a reader's session is refused before the program starts.
      if (spec.fenced) throw new Error(ANTIGRAVITY_WORDS.noReader);
      // The program loads a working copy's own Antigravity skills itself and
      // offers no way to turn that off for a crewmate (docs/antigravity-client.md,
      // "Instructions"), so under the policy it starts no crewmate at all.
      if (spec.noRepositorySkills)
        throw new PolicyLocked("disableRepositorySkills", ANTIGRAVITY_WORDS.repositorySkillsOff);
      return AntigravitySession.open(spec, deps);
    },
  };
}
