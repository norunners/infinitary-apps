import { appendFileSync, mkdirSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { type SshServer, startSshServer } from "./sshServer";

/**
 * INF-1183: the test home as a phone joins it by its address. The Mac's own sshd, run as this user, signs the phone in
 * to a home folder of its own and hands every session this home's data folder, where its door is open. It offers a
 * password and takes none, as it can check none.
 */
export function phoneSshControls(root: string, userData: string) {
  let ssh: SshServer | undefined;
  return {
    async command(command: string, request: IncomingMessage): Promise<unknown> {
      switch (command) {
        case "POST ssh-start": {
          const sshHome = join(root, "ssh-home");
          mkdirSync(join(sshHome, ".ssh"), { recursive: true });
          ssh ??= await startSshServer({
            passwords: true,
            home: sshHome,
            env: { HOME: sshHome, INFINITARY_USER_DATA_DIR: userData },
          });
          return { address: ssh.address, port: ssh.port };
        }
        // The person adds the key the phone showed to their account there.
        case "POST ssh-authorize": {
          let line = "";
          for await (const chunk of request) {
            line += chunk.toString();
            if (line.length > 1024) throw new Error("A key line is too large");
          }
          if (!/^ecdsa-sha2-nistp256 [A-Za-z0-9+/=]+ infinitary-phone$/.test(line.trim()))
            throw new Error("The phone showed no key line");
          appendFileSync(join(root, "ssh-home", ".ssh", "authorized_keys"), `${line.trim()}\n`, {
            mode: 0o600,
          });
          return { authorized: true };
        }
        default:
          return undefined;
      }
    },
    stop: async (): Promise<void> => {
      await ssh?.stop();
    },
  };
}
