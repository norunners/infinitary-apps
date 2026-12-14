export function withOptional<T extends unknown[]>(args: T, last?: unknown): unknown[] {
  return last === undefined ? args : [...args, last];
}
