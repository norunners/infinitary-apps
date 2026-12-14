import { git } from "../workspace/git";

/**
 * The places the reviewer trusts for a task (docs/action-gate.md, "The
 * reviewer"): each remote of its project's folder, as git lists it, and
 * each remote's host. Credentials written into a remote's address never
 * leave this function.
 */
export async function trustedPlaces(
  repoDir: string,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  if (!repoDir) return [];
  const listed = await git(repoDir, ["remote", "-v"], {
    timeoutMs: 5_000,
    ...(signal ? { signal } : {}),
  });
  const places = new Set<string>();
  for (const line of listed.split("\n")) {
    const address = line.split(/\s+/)[1];
    if (!address) continue;
    const bare = withoutCredentials(address);
    places.add(bare);
    const host = hostOf(bare);
    if (host) places.add(host);
  }
  return [...places];
}

function withoutCredentials(address: string): string {
  try {
    const url = new URL(address);
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return address;
  }
}

/** A remote's host: from a URL, or from scp-like `user@host:path`. */
function hostOf(address: string): string | undefined {
  try {
    return new URL(address).hostname || undefined;
  } catch {
    const scp = /^(?:[^@/]+@)?([^:/]+):/.exec(address);
    return scp?.[1];
  }
}
