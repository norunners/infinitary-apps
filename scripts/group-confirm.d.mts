/** The failed files a failed group's own confirm runs again, or the error that keeps the group failed. */
export function groupConfirmFiles(
  log: string,
): { files: string[]; error?: undefined } | { files?: undefined; error: { title: string; message: string } };
