import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import { KNOWLEDGE_OFF } from "@shared/knowledge";
import type { CoreServices } from "../coreServices";
import { resolveDirectionUntil } from "../orchestrator/directionsUntilTask";

type KnowledgeHandlers = {
  [C in Extract<CoreInvokeChannel, `inf:knowledge:${string}`>]: (
    ...args: InvokeRequest<C>
  ) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/** The knowledge owner, where this build keeps knowledge; any other build refuses the read. */
function knowledgeOf(
  services: Pick<CoreServices, "knowledge">,
): NonNullable<CoreServices["knowledge"]> {
  if (!services.knowledge) throw new Error(KNOWLEDGE_OFF);
  return services.knowledge;
}

/** The core dispatcher validates requests and authority before these calls. */
export function knowledgeHandlers(
  services: Pick<CoreServices, "knowledge" | "tasks">,
): KnowledgeHandlers {
  return {
    // The Knowledge browser (docs/knowledge.md, "The browser") is available
    // in every build. Isolated callers without a service refuse each read
    // here, before anything opens the collection.
    "inf:knowledge:enabled": () => ({
      enabled: services.knowledge !== undefined,
      held: services.knowledge?.held() ?? false,
    }),
    "inf:knowledge:collections": () => knowledgeOf(services).window.collections(),
    "inf:knowledge:graph": (args) => knowledgeOf(services).window.graph(args),
    "inf:knowledge:concepts": (args) => knowledgeOf(services).window.concepts(args),
    "inf:knowledge:findings": (args) => knowledgeOf(services).window.findings(args),
    "inf:knowledge:entry": (args) => knowledgeOf(services).window.entry(args),
    "inf:knowledge:directions": (args = { scope: "all" }) =>
      knowledgeOf(services).directions.page(args),
    "inf:knowledge:direction": (args) => knowledgeOf(services).directions.read(args),
    "inf:knowledge:direction:set": (change) =>
      knowledgeOf(services).directions.change(resolveDirectionUntil(services.tasks, change)),
    "inf:knowledge:refs": (args) => knowledgeOf(services).window.refs(args),
    "inf:knowledge:uses": (args) => knowledgeOf(services).window.uses(args),
  };
}
