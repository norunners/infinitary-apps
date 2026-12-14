import type { WorkInvokeChannel } from "@shared/ipc";
import { ROUTED_SEARCH } from "@shared/webSearch";
import type { PlacedSpec } from "@shared/work";
import { GENERATE_IMAGE_TOOL_NAME } from "../pi/generateImageTool";
import type { SessionBinding } from "../session/session";
import { conversationImages } from "./besideImages";
import { conversationWebSearch } from "./besideWebSearch";
import type { SessionHostOptions } from "./sessionHostOptions";

/**
 * The hosted-tool calls a conversation opening here runs beside it, on this
 * computer's own accounts: the routed `web_search` (`web-search-list.md`) and
 * `generate_image` (`image-generation.md`). Each asks the home only its
 * switches and books what it spent there.
 */
export function conversationHostedTools(
  host: Pick<SessionHostOptions, "webSearch" | "images" | "factories" | "bind">,
  spec: Pick<PlacedSpec, "tools" | "model" | "providerSearch"> & {
    binding: Pick<PlacedSpec["binding"], "project">;
  },
  input: {
    ask: (channel: WorkInvokeChannel, args: Record<string, unknown>) => Promise<unknown>;
    log: (line: string) => void;
    taskId: string;
    binding: SessionBinding;
    cwd: string;
    taskFolder: string;
  },
) {
  const search = conversationWebSearch({
    here: host.webSearch,
    sessions: host.factories,
    bind: (asked, model) => host.bind(asked, model),
    ask: input.ask,
    log: input.log,
    taskId: input.taskId,
    binding: input.binding,
    model: spec.model,
    project: spec.binding.project,
    providerSearch: spec.providerSearch,
  });
  const pictures = conversationImages(host, spec, input);
  return {
    /** Whether a crewmate tool by this name is run here rather than forwarded. */
    runsHere: (name: string) =>
      (search.onWebSearch !== undefined && name === ROUTED_SEARCH.tool) ||
      (pictures !== undefined && name === GENERATE_IMAGE_TOOL_NAME),
    callbacks: {
      ...(search.onWebSearch ? { onWebSearch: search.onWebSearch } : {}),
      ...(pictures ? { onGenerateImage: pictures } : {}),
    },
    providerSearch: search.providerSearch,
  };
}
