import {
  HOME_PROGRAMS_MAX,
  HOME_PROGRAMS_ORDER,
  type HomeMoveGap,
  homeMoveOrders,
} from "@shared/homeMove";
import type { OutgoingHost } from "./outgoing";
import { HOME_MOVE_WORDS } from "./words";

/**
 * A Ready list note for each local server whose program the computer a
 * first mate moves to does not have (`inf:home:programs`), since the move
 * keeps each command as written; none when it cannot answer.
 */
export async function programsMissing(
  host: Pick<OutgoingHost, "ask" | "speaksPrograms" | "localServers">,
  deviceId: string,
  name: string,
): Promise<HomeMoveGap[]> {
  if (host.speaksPrograms?.(deviceId) !== true) return [];
  const servers = (host.localServers?.() ?? []).slice(0, HOME_PROGRAMS_MAX);
  if (!servers.length) return [];
  let missing: number[];
  try {
    const asks = servers.map(({ program, path }) => ({
      program,
      ...(path === undefined ? {} : { path }),
    }));
    missing = homeMoveOrders[HOME_PROGRAMS_ORDER].response.parse(
      await host.ask(deviceId, HOME_PROGRAMS_ORDER, [asks]),
    ).missing;
  } catch {
    return [];
  }
  return missing.flatMap((index) => {
    const server = servers[index];
    if (!server) return [];
    return [
      {
        id: `program-${index}`,
        level: "notes" as const,
        tone: "warn" as const,
        text: HOME_MOVE_WORDS.programMissing(server.name, server.program, name),
      },
    ];
  });
}
