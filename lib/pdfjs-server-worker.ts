/**
 * pdf-parse → pdfjs-dist loads the worker via dynamic import(GlobalWorkerOptions.workerSrc).
 * In Next.js/Turbopack the default "./pdf.worker.mjs" resolves relative to bundled chunks and fails
 * ("Setting up fake worker failed: Cannot find module … pdf.worker.mjs").
 *
 * Server import: resolve `pdfjs-dist/legacy/build/pdf.worker.mjs` and set `workerSrc` to a `file:` URL.
 * Client preview (optional): after `npm install`, use `pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs"`
 * (file is copied by `scripts/copy-pdf-worker.mjs`).
 */
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PDFParse } from "pdf-parse";

let configured = false;

export function ensurePdfJsServerWorker(): void {
  if (configured) return;
  if (typeof window !== "undefined") return;

  let workerPath: string;
  try {
    const requireFromProject = createRequire(
      path.join(process.cwd(), "package.json")
    );
    workerPath = requireFromProject.resolve(
      "pdfjs-dist/legacy/build/pdf.worker.mjs"
    );
  } catch {
    const requireFromLib = createRequire(import.meta.url);
    workerPath = requireFromLib.resolve(
      "pdfjs-dist/legacy/build/pdf.worker.mjs"
    );
  }

  PDFParse.setWorker(pathToFileURL(workerPath).href);
  configured = true;
}
