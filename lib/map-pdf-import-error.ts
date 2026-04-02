import {
  FormatError,
  InvalidPDFException,
  PasswordException,
} from "pdf-parse";

export type MappedPdfError = {
  status: number;
  message: string;
  code: string;
};

function isPdfWorkerFailureMessage(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("fake worker") ||
    lower.includes("pdf.worker") ||
    lower.includes("workersrc") ||
    (lower.includes("cannot find module") &&
      (lower.includes("worker") || lower.includes("pdfjs")))
  );
}

/**
 * Maps pdf-parse / pdf.js failures to stable API messages (knowledge import, server-side).
 */
export function mapPdfImportError(err: unknown): MappedPdfError {
  const msg = err instanceof Error ? err.message : String(err);

  if (isPdfWorkerFailureMessage(msg)) {
    return {
      status: 500,
      message:
        "PDF viewer setup failed. PDF worker could not be loaded.",
      code: "PDF_WORKER_LOAD",
    };
  }

  if (err instanceof PasswordException) {
    return {
      status: 400,
      message: "This PDF is password-protected.",
      code: "PDF_PASSWORD",
    };
  }

  if (err instanceof InvalidPDFException) {
    return {
      status: 400,
      message: "This file is not a valid PDF.",
      code: "PDF_INVALID",
    };
  }

  if (err instanceof FormatError) {
    return {
      status: 400,
      message: "This PDF could not be parsed.",
      code: "PDF_FORMAT",
    };
  }

  return {
    status: 400,
    message: "This PDF could not be parsed.",
    code: "PDF_PARSE_FAILED",
  };
}
