/**
 * Optional: copy pdf.js worker into /public for client-side PDF preview (react-pdf / pdfjs in browser).
 * Server-side import uses lib/pdfjs-server-worker.ts (node_modules path + file:// URL).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const src = path.join(
  root,
  "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs"
);
const dest = path.join(root, "public/pdf.worker.min.mjs");

try {
  if (!fs.existsSync(src)) {
    console.warn("[copy-pdf-worker] Source missing, skip:", src);
    process.exit(0);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  console.log("[copy-pdf-worker] public/pdf.worker.min.mjs");
} catch (e) {
  console.warn("[copy-pdf-worker] skipped:", e);
  process.exit(0);
}
