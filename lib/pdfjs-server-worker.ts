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
  } catch (pdfParseResolveErr) {
    // #region agent log
    fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-worker-resolve',hypothesisId:'PW1',location:'lib/pdfjs-server-worker.ts:pdfparse-resolve-failed',message:'[PDF_PATH_DEBUG] pdf-parse worker resolve failed',data:{errorName:pdfParseResolveErr instanceof Error ? pdfParseResolveErr.name : null,errorMessage:pdfParseResolveErr instanceof Error ? pdfParseResolveErr.message : String(pdfParseResolveErr)},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
    try {
      workerPath = requireFromProject.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
    } catch (legacyResolveErr) {
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-worker-resolve',hypothesisId:'PW2',location:'lib/pdfjs-server-worker.ts:legacy-resolve-failed',message:'[PDF_PATH_DEBUG] pdfjs legacy worker resolve failed',data:{errorName:legacyResolveErr instanceof Error ? legacyResolveErr.name : null,errorMessage:legacyResolveErr instanceof Error ? legacyResolveErr.message : String(legacyResolveErr)},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      try {
        workerPath = requireFromProject.resolve("pdfjs-dist/build/pdf.worker.mjs");
      } catch (modernResolveErr) {
        // #region agent log
        fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-worker-resolve',hypothesisId:'PW5',location:'lib/pdfjs-server-worker.ts:modern-resolve-failed',message:'[PDF_PATH_DEBUG] pdfjs modern worker resolve failed',data:{errorName:modernResolveErr instanceof Error ? modernResolveErr.name : null,errorMessage:modernResolveErr instanceof Error ? modernResolveErr.message : String(modernResolveErr)},timestamp:Date.now()})}).catch(()=>{});
        // #endregion
        const publicWorkerPath = path.join(process.cwd(), "public", "pdf.worker.min.mjs");
        if (fs.existsSync(publicWorkerPath)) {
          workerPath = publicWorkerPath;
        } else {
          // #region agent log
          fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-worker-resolve',hypothesisId:'PW6',location:'lib/pdfjs-server-worker.ts:no-worker-candidate',message:'[PDF_PATH_DEBUG] no worker file candidate found; continuing without explicit workerSrc',data:{publicWorkerPath},timestamp:Date.now()})}).catch(()=>{});
          // #endregion
          return;
        }
      }
    }
  }

  try {
    PDFParse.setWorker(pathToFileURL(workerPath).href);
    configured = true;
    // #region agent log
    fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-worker-resolve',hypothesisId:'PW3',location:'lib/pdfjs-server-worker.ts:set-worker-ok',message:'[PDF_PATH_DEBUG] setWorker succeeded',data:{workerPath},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
  } catch (setWorkerErr) {
    // #region agent log
    fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-worker-resolve',hypothesisId:'PW4',location:'lib/pdfjs-server-worker.ts:set-worker-failed',message:'[PDF_PATH_DEBUG] setWorker failed; continuing',data:{workerPath,errorName:setWorkerErr instanceof Error ? setWorkerErr.name : null,errorMessage:setWorkerErr instanceof Error ? setWorkerErr.message : String(setWorkerErr)},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
  }
}
