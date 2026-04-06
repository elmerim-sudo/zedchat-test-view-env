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
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PDFParse } from "pdf-parse";

let configured = false;

export function ensurePdfJsServerWorker(): void {
  if (configured) return;
  if (typeof window !== "undefined") return;

  const requireFromProject = createRequire(path.join(process.cwd(), "package.json"));
  let workerPath: string | null = null;
  try {
    // Prefer pdf-parse's own worker bundle (most stable with package internals).
    workerPath = requireFromProject.resolve("pdf-parse/dist/pdf-parse/esm/pdf.worker.mjs");
  } catch {
    try {
      workerPath = requireFromProject.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
    } catch {
      try {
        workerPath = requireFromProject.resolve("pdfjs-dist/build/pdf.worker.mjs");
      } catch {
        const publicWorkerPath = path.join(process.cwd(), "public", "pdf.worker.min.mjs");
        if (fs.existsSync(publicWorkerPath)) {
          workerPath = publicWorkerPath;
        } else {
          return;
        }
      }
    }
  }

  try {
    PDFParse.setWorker(pathToFileURL(workerPath).href);
    configured = true;
  } catch {
    // no-op: continue without explicit worker src
  }
}
