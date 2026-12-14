import * as m from "@shared/i18n/messages.generated";
import {
  admits,
  LOCAL_MACHINE_ID,
  type ModelSession,
  type SessionFactory,
  type SessionSpec,
} from "../session/session";
import { KIRO_CONTROL_PROFILE, KiroSession, type KiroSessionDeps } from "./kiroSession";

export type { KiroLaunch, KiroSessionDeps } from "./kiroSession";
export { KIRO_CONTROL_PROFILE, KIRO_MODEL_PROVIDER } from "./kiroSession";

/** Creates the native Kiro ACP implementation of the shared session seam. */
export function createKiroSessionFactory(deps: KiroSessionDeps): SessionFactory {
  return {
    backend: "kiro",
    controlProfile: KIRO_CONTROL_PROFILE,
    async open(spec: SessionSpec): Promise<ModelSession> {
      // i18n-exempt: developer-facing factory boundary error.
      if (spec.binding.backend !== "kiro")
        throw new Error(`Kiro cannot open a ${spec.binding.backend} binding.`);
      // i18n-exempt: developer-facing factory boundary error.
      if (spec.machine !== LOCAL_MACHINE_ID)
        throw new Error(`A Kiro session cannot run on machine ${spec.machine}.`);
      // i18n-exempt: developer-facing factory boundary error.
      if (!admits(KIRO_CONTROL_PROFILE, spec.needs))
        throw new Error("A Kiro session cannot steer the way this session needs.");
      // The CLI controls its own built-ins and cannot enforce the app's read-only fence.
      if (
        spec.fenced ||
        spec.noRepositorySkills ||
        spec.hooks ||
        (spec.approval && spec.approval().mode !== "full")
      )
        throw new Error(m.kiroToolRestrictions());
      return KiroSession.open(spec, deps);
    },
  };
}
