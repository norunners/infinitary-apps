/**
 * The files the captain's own panels keep for their pages to show in the
 * app's viewer (docs/personal-panels.md, "Files a panel shows").
 */

/** A kept file's id, as `context.files.keep` answers it and `props.files.show` takes it: the first half of its sha256. */
export const PANEL_KEPT_FILE_ID = /^[0-9a-f]{32}$/;
