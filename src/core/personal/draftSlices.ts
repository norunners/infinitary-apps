import type { PanelRuntimeKind } from "../panels/panelStops";

/** A draft's store slice is its extension's id and this; `#` is outside every extension id. */
export const DRAFT_SLICE_SUFFIX = "#draft";

export function runtimeOf(slice: string): PanelRuntimeKind {
  return slice.endsWith(DRAFT_SLICE_SUFFIX) ? "draft" : "live";
}

export function draftSlice(id: string): string {
  return `${id}${DRAFT_SLICE_SUFFIX}`;
}

export function draftSliceOwner(slice: string): string | null {
  return slice.endsWith(DRAFT_SLICE_SUFFIX) ? slice.slice(0, -DRAFT_SLICE_SUFFIX.length) : null;
}
