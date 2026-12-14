import type { PanelKeptFile, StoreValue } from "@infinitary/contracts";

export function asKept(value: StoreValue | undefined): PanelKeptFile[] {
  return Array.isArray(value) ? (value as PanelKeptFile[]) : [];
}
