import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import {
  LOCAL_YES_DOOR_FILE,
  type LocalYesDoor,
  type LocalYesDoorAnswer,
  type LocalYesDoorRequest,
  localYesDoorRequestSchema,
  localYesDoorSchema,
} from "@shared/localYes";
import { writePrivate } from "../devices/identity";
import { loopbackCaller } from "../placed/loopbackCaller";
import type { ShellGroup } from "../placed/shellGroups";
import type { LocalYes, LocalYesVerdict } from "./localYes";

/** The header a request carries the door's key in. */
export const LOCAL_YES_KEY_HEADER = "x-infinitary-local-yes";

// i18n-exempt: command output; the window words its own refusals from the catalog.
export const LOCAL_YES_CREW_REFUSED =
  "A yes on this computer is for the person here, never for the crew, and a program Infinitary started asked, so nothing changed.";
// i18n-exempt: command output.
export const LOCAL_YES_CALLER_UNREAD =
  "Infinitary could not tell which program asked, so nothing changed.";

const BODY_MAX = 4096;

export type LocalYesDoorOptions = {
  folder: string;
  yes: LocalYes;
  /** The running process whose descendants are the crew's; this one unless a test names another. */
  appPid?: number;
  /** A crewmate shell's group while its task is open, where this computer keeps them. */
  crewShell?: (group: number) => ShellGroup | undefined;
  /** Reads who holds the asking end; the system's process table unless a test stands in. */
  caller?: typeof loopbackCaller;
  /**
   * Asks the yes for the home's update to version `to`, naming the home and
   * this computer's own version; an update may run where none is given.
   */
  update?: (to: string) => LocalYesVerdict;
};

/**
 * The door to a computer's yes (docs/managed-policy.md, "A yes on this
 * computer"): a loopback listener of its running process, whose port and key
 * it writes to `local-yes-door.json` in its data folder, readable by this
 * account alone. This computer's window, its notification and `work allow`,
 * `work end` and `work status` answer through it, and the home's update over
 * Remote Login (`work update --from-home`) asks through it. Like `infinitary-axi`'s
 * door (docs/axi-commands.md, "Never the crew's"), it reads which program
 * holds the other end of each request from the system's process table, and
 * refuses a program this run started, directly or through programs it
 * started, and one whose caller it could not read.
 */
export class LocalYesDoorServer {
  private readonly key = randomBytes(32).toString("hex");
  private server: Server | null = null;

  constructor(private readonly options: LocalYesDoorOptions) {}

  async open(): Promise<void> {
    const server = createServer((request, response) => void this.serve(request, response));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    server.unref();
    this.server = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("The door has no port.");
    const door: LocalYesDoor = { port: address.port, key: this.key, pid: process.pid };
    writePrivate(join(this.options.folder, LOCAL_YES_DOOR_FILE), `${JSON.stringify(door)}\n`);
  }

  close(): void {
    this.server?.close();
    this.server = null;
    try {
      const kept = readDoor(this.options.folder);
      if (kept?.key === this.key) rmSync(join(this.options.folder, LOCAL_YES_DOOR_FILE));
    } catch {
      // Another run's door, or none: it stays as it is.
    }
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = (status: number, body: LocalYesDoorAnswer) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const given = String(request.headers[LOCAL_YES_KEY_HEADER] ?? "");
    if (request.method !== "POST" || !sameKey(given, this.key)) {
      send(403, {
        ok: false,
        // i18n-exempt: an answer to a program without the door's key; the window and commands always hold it.
        refused: "This door answers its own computer's window and commands.",
      });
      return;
    }
    const refusal = await this.crewRefusal(request);
    if (refusal) {
      send(403, { ok: false, refused: refusal });
      request.resume();
      return;
    }
    let asked: LocalYesDoorRequest;
    try {
      asked = localYesDoorRequestSchema.parse(JSON.parse(await readBody(request)));
    } catch {
      // i18n-exempt: an answer to a malformed request, which the window and commands never send.
      send(400, { ok: false, refused: "The request could not be read." });
      return;
    }
    const { yes } = this.options;
    if (asked.verb === "update") {
      const verdict = this.options.update?.(asked.to) ?? { allowed: true as const };
      send(200, {
        ok: true,
        state: yes.state(),
        answered: 0,
        ...(verdict.allowed ? {} : { refusal: verdict.refusal }),
      });
      return;
    }
    const answered =
      asked.verb === "answer"
        ? yes.answer({ ask: asked.ask, device: asked.device }, asked.answer)
        : asked.verb === "end"
          ? yes.end(asked.device)
          : 0;
    send(200, { ok: true, state: yes.state(), answered });
  }

  private async crewRefusal(request: IncomingMessage): Promise<string | undefined> {
    const reading = await (this.options.caller ?? loopbackCaller)(
      {
        clientPort: Number(request.socket.remotePort),
        serverPort: Number(request.socket.localPort),
      },
      {
        appPid: this.options.appPid ?? process.pid,
        ...(this.options.crewShell ? { shells: this.options.crewShell } : {}),
      },
    );
    if (reading.status === "checked") return reading.crew ? LOCAL_YES_CREW_REFUSED : undefined;
    return reading.status === "unreadable" ? LOCAL_YES_CALLER_UNREAD : undefined;
  }
}

function sameKey(given: string, key: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > BODY_MAX) {
        reject(new Error("too long"));
        request.destroy();
      }
    });
    request.on("end", () => resolve(text));
    request.on("error", reject);
  });
}

/** The door a computer's running process keeps open, or null when none is. */
export function readDoor(folder: string): LocalYesDoor | null {
  try {
    const parsed = localYesDoorSchema.safeParse(
      JSON.parse(readFileSync(join(folder, LOCAL_YES_DOOR_FILE), "utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Asks a computer's running process through its door, as its window and commands do. */
export async function askDoor(
  folder: string,
  asked: LocalYesDoorRequest,
): Promise<LocalYesDoorAnswer | null> {
  const door = readDoor(folder);
  if (!door) return null;
  try {
    const response = await fetch(`http://127.0.0.1:${door.port}/`, {
      method: "POST",
      headers: { [LOCAL_YES_KEY_HEADER]: door.key, "content-type": "application/json" },
      body: JSON.stringify(asked),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json()) as LocalYesDoorAnswer;
    return body;
  } catch {
    return null;
  }
}
