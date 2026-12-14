// PDF.js's worker module ships without types; the viewer only hands it to
// PDF.js as `globalThis.pdfjsWorker` (./view.ts).
declare module "pdfjs-dist/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
