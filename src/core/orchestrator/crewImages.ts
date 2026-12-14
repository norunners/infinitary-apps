import { dirname } from "node:path";
import { CODEX_PROVIDER_ID, GROK_PROVIDER_ID } from "@shared/providers";
import { contractChange } from "../connection/contractChanges";
import { GROK_PICTURES } from "../connection/grokPicturesCompatibility";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/** A computer that runs `generate_image` beside its crewmate (`image-generation.md`). */
const IMAGE_GENERATION = contractChange("image-generation");

/**
 * The picture tool a crewmate session opening now is served
 * (docs/image-generation.md): `generate_image` and its line, only while the
 * computer it runs on has a Codex account or a Grok subscription that is on
 * and whose switch is on, a Codex one not on a Free plan. Here the home
 * makes each picture; on a computer that runs work that computer does,
 * asking the home only the switches and the model, and booking what it
 * spent here. An unsafe data reader, which writes no file, and a computer
 * without the change get none; a computer without `grok-pictures` is served
 * the tool only for its Codex accounts.
 */
export function crewImages(
  options: Pick<CrewSupervisorOptions, "images" | "machines">,
  taskId: string,
  crewmate: CrewmateSpec,
  binding: SessionBinding,
): Pick<CrewmateSpec, "images" | "onGenerateImage" | "imageChoice" | "onImageUsage"> {
  const images = options.images;
  if (!images || crewmate.fenced) return {};
  const here = crewmate.machineId === LOCAL_MACHINE_ID;
  if (!here && !options.machines?.listsChange?.(crewmate.machineId, IMAGE_GENERATION)) return {};
  const grok = here || options.machines?.listsChange?.(crewmate.machineId, GROK_PICTURES);
  if (!images.served(crewmate.machineId, grok ? ["codex", "grok"] : ["codex"])) return {};
  const provider = crewmate.model?.provider;
  const own =
    binding.backend === "pi" && (provider === CODEX_PROVIDER_ID || provider === GROK_PROVIDER_ID)
      ? binding.accountId
      : undefined;
  const cwd = crewmate.cwd;
  return {
    images: true,
    // Bound here so the session's tools name it; on a computer that runs
    // work the picture it names is made there, in that computer's folders.
    ...(cwd
      ? {
          onGenerateImage: (input, signal) =>
            images.generate(
              {
                taskId,
                cwd,
                roots: [cwd, ...(crewmate.evidenceDir ? [dirname(crewmate.evidenceDir)] : [])],
                ...(own ? { own } : {}),
              },
              input,
              signal,
            ),
        }
      : {}),
    ...(!here
      ? {
          imageChoice: () => images.answer(),
          onImageUsage: (input) => images.book({ taskId, ...input }),
        }
      : {}),
  };
}
