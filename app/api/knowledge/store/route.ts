import { db } from "@/db/client";
import { knowledge_source } from "@/db/schema";
import {
  ensureOrganizationColumns,
  resolveActiveOrganizationContext,
} from "@/lib/organization-context";
import { summarizeMarkdown } from "@/lib/openAI";
import { NextRequest, NextResponse } from "next/server";

/** Keep under model context limits when summarizing for storage. */
const MAX_CHARS_FOR_SUMMARY = 120_000;

function truncateForSummary(text: string): string {
  if (text.length <= MAX_CHARS_FOR_SUMMARY) return text;
  return (
    text.slice(0, MAX_CHARS_FOR_SUMMARY) +
    "\n\n[Content truncated for processing.]"
  );
}

function devDetails(message: string) {
  return process.env.NODE_ENV !== "production" ? message : undefined;
}

function storeErrorJson(
  status: number,
  message: string,
  options?: { code?: string; details?: string }
) {
  return NextResponse.json(
    {
      error: message,
      ...(options?.code ? { code: options.code } : {}),
      ...(options?.details ? { details: options.details } : {}),
    },
    { status }
  );
}

type OrgCtx = NonNullable<
  Awaited<ReturnType<typeof resolveActiveOrganizationContext>>
>;

async function storeMultipartFile(
  formData: FormData,
  orgCtx: OrgCtx,
  uploadType: "upload" | "pdf",
  exposePdfDebugDetails: boolean
): Promise<NextResponse> {
  const file = formData.get("file") as File | null;

  if (!file || typeof (file as File).arrayBuffer !== "function") {
    return storeErrorJson(400, "No file was uploaded.", {
      code: "NO_FILE",
    });
  }

  const isPdf =
    uploadType === "pdf" ||
    file.name.toLowerCase().endsWith(".pdf") ||
    String(file.type || "").toLowerCase().includes("pdf");

  if (isPdf) {
    let parser: { getText: () => Promise<any>; destroy: () => Promise<void> } | null = null;
    let pdfStep:
      | "start"
      | "imports_loaded"
      | "worker_ok"
      | "parser_ctor_ok"
      | "get_text_ok"
      | "db_insert_ok"
      | "destroy_ok"
      | "destroy_failed" = "start";
    try {
      try {
        if (
          typeof window === "undefined" &&
          typeof (globalThis as any).DOMMatrix === "undefined"
        ) {
          try {
            const { createRequire } = await import("node:module");
            const nodeRequire = createRequire(import.meta.url);
            const canvasPkg = String.fromCharCode(
              64,
              110,
              97,
              112,
              105,
              45,
              114,
              115,
              47,
              99,
              97,
              110,
              118,
              97,
              115
            );
            const canvasMod = nodeRequire(canvasPkg);
            (globalThis as any).DOMMatrix =
              (globalThis as any).DOMMatrix ?? (canvasMod as any).DOMMatrix;
            (globalThis as any).ImageData =
              (globalThis as any).ImageData ?? (canvasMod as any).ImageData;
            (globalThis as any).Path2D =
              (globalThis as any).Path2D ?? (canvasMod as any).Path2D;
          } catch (polyfillErr) {
            // #region agent log
            fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD6',location:'app/api/knowledge/store/route.ts:dommatrix-canvas-polyfill-failed',message:'[PDF_PATH_DEBUG] canvas polyfill load failed, using js fallback',data:{fileName:file.name,fileType:file.type,fileSize:file.size,errorName:polyfillErr instanceof Error ? polyfillErr.name : null,errorMessage:polyfillErr instanceof Error ? polyfillErr.message : String(polyfillErr)},timestamp:Date.now()})}).catch(()=>{});
            // #endregion
          }

          if (typeof (globalThis as any).DOMMatrix === "undefined") {
            class DomMatrixFallback {
              a = 1;
              b = 0;
              c = 0;
              d = 1;
              e = 0;
              f = 0;
              m11 = 1;
              m12 = 0;
              m13 = 0;
              m14 = 0;
              m21 = 0;
              m22 = 1;
              m23 = 0;
              m24 = 0;
              m31 = 0;
              m32 = 0;
              m33 = 1;
              m34 = 0;
              m41 = 0;
              m42 = 0;
              m43 = 0;
              m44 = 1;
              is2D = true;
              isIdentity = true;
              constructor(_init?: unknown) {}
              multiplySelf() { return this; }
              preMultiplySelf() { return this; }
              translateSelf() { return this; }
              scaleSelf() { return this; }
              rotateSelf() { return this; }
              rotateAxisAngleSelf() { return this; }
              skewXSelf() { return this; }
              skewYSelf() { return this; }
              invertSelf() { return this; }
              transformPoint<T>(point?: T) { return (point ?? ({} as T)); }
              static fromMatrix() { return new DomMatrixFallback(); }
            }
            (globalThis as any).DOMMatrix = DomMatrixFallback as any;
          }
          if (typeof (globalThis as any).Path2D === "undefined") {
            (globalThis as any).Path2D = class Path2DFallback {
              addPath() {}
            };
          }
          if (typeof (globalThis as any).ImageData === "undefined") {
            (globalThis as any).ImageData = class ImageDataFallback {
              data: Uint8ClampedArray;
              width: number;
              height: number;
              constructor(arg0: number | Uint8ClampedArray, arg1: number, arg2?: number) {
                if (typeof arg0 === "number") {
                  this.width = arg0;
                  this.height = arg1;
                  this.data = new Uint8ClampedArray(this.width * this.height * 4);
                } else {
                  this.data = arg0;
                  this.width = arg1;
                  this.height = arg2 ?? 0;
                }
              }
            };
          }
        }
        // #region agent log
        fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD0',location:'app/api/knowledge/store/route.ts:dommatrix-polyfill-ready',message:'[PDF_PATH_DEBUG] DOM globals ready before pdf import',data:{hasDOMMatrix:typeof (globalThis as any).DOMMatrix !== 'undefined',hasPath2D:typeof (globalThis as any).Path2D !== 'undefined',hasImageData:typeof (globalThis as any).ImageData !== 'undefined',fileName:file.name,fileType:file.type,fileSize:file.size},timestamp:Date.now()})}).catch(()=>{});
        // #endregion
      } catch (polyfillErr) {
        // #region agent log
        fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD0',location:'app/api/knowledge/store/route.ts:dommatrix-polyfill-block-failed',message:'[PDF_PATH_DEBUG] DOMMatrix polyfill block failed',data:{fileName:file.name,fileType:file.type,fileSize:file.size,errorName:polyfillErr instanceof Error ? polyfillErr.name : null,errorMessage:polyfillErr instanceof Error ? polyfillErr.message : String(polyfillErr)},timestamp:Date.now()})}).catch(()=>{});
        // #endregion
      }

      const { PDFParse } = await import("pdf-parse");
      const { ensurePdfJsServerWorker } = await import("@/lib/pdfjs-server-worker");
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'knowledge-store-pdf-import',hypothesisId:'KS1',location:'app/api/knowledge/store/route.ts:pdf-dynamic-import-success',message:'[KNOWLEDGE_STORE_DEBUG] pdf dynamic imports loaded',data:{uploadType,fileName:file.name,fileType:file.type,isPdf},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      pdfStep = "imports_loaded";
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD1',location:'app/api/knowledge/store/route.ts:before-ensure-worker',message:'[PDF_PATH_DEBUG] before ensurePdfJsServerWorker',data:{fileName:file.name,fileType:file.type,fileSize:file.size,uploadType},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      ensurePdfJsServerWorker();
      pdfStep = "worker_ok";
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD1',location:'app/api/knowledge/store/route.ts:after-ensure-worker',message:'[PDF_PATH_DEBUG] ensurePdfJsServerWorker ok',data:{fileName:file.name,fileType:file.type,fileSize:file.size,uploadType},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      const buffer = Buffer.from(await file.arrayBuffer());
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD2',location:'app/api/knowledge/store/route.ts:before-parser-ctor',message:'[PDF_PATH_DEBUG] before new PDFParse',data:{fileName:file.name,fileType:file.type,fileSize:file.size,bufferBytes:buffer.length},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      parser = new PDFParse({ data: buffer });
      pdfStep = "parser_ctor_ok";
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD2',location:'app/api/knowledge/store/route.ts:after-parser-ctor',message:'[PDF_PATH_DEBUG] PDFParse constructor ok',data:{fileName:file.name,fileType:file.type,fileSize:file.size},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD3',location:'app/api/knowledge/store/route.ts:before-get-text',message:'[PDF_PATH_DEBUG] before parser.getText',data:{fileName:file.name,fileType:file.type,fileSize:file.size},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      const parsedPdf = await parser.getText();
      pdfStep = "get_text_ok";
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD3',location:'app/api/knowledge/store/route.ts:after-get-text',message:'[PDF_PATH_DEBUG] parser.getText ok',data:{fileName:file.name,fileType:file.type,fileSize:file.size,textLen:String(parsedPdf?.text||'').length,pageCount:Number(parsedPdf?.total||parsedPdf?.pages?.length||0)},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      const pdfText = String(parsedPdf.text || "").trim();
      if (!pdfText) {
        return storeErrorJson(
          400,
          "Could not read text from this PDF. Try a text-based PDF instead of an image-only scan.",
          { code: "PDF_NO_TEXT" }
        );
      }
      const toSummarize = truncateForSummary(pdfText);
      let formattedContent: string;
      try {
        formattedContent = await summarizeMarkdown(toSummarize);
      } catch (summarizeErr) {
        console.error("[knowledge/store] summarizeMarkdown (pdf) failed", summarizeErr);
        return storeErrorJson(
          502,
          "The file was processed, but AI summarization failed. Check your OpenAI configuration or try a smaller document.",
          {
            code: "SUMMARIZE_FAILED",
            details: devDetails(
              summarizeErr instanceof Error
                ? summarizeErr.message
                : String(summarizeErr)
            ),
          }
        );
      }

      try {
        await db.insert(knowledge_source).values({
          user_email: orgCtx.userEmail,
          organization_id: orgCtx.activeOrganizationId,
          type: "pdf",
          name: file.name || "document.pdf",
          status: "active",
          content: formattedContent,
          meta_data: JSON.stringify({
            fileName: file.name,
            fileSize: file.size,
            declared_type: "pdf",
            trusted_document: true,
            page_count: Number(
              parsedPdf.total || parsedPdf.pages?.length || 0
            ),
          }),
        });
        pdfStep = "db_insert_ok";
      } catch (dbErr) {
        console.error("[knowledge/store] DB insert (pdf) failed", dbErr);
        return storeErrorJson(
          500,
          "Saving the knowledge source to the database failed.",
          {
            code: "DB_INSERT_FAILED",
            details: devDetails(
              dbErr instanceof Error ? dbErr.message : String(dbErr)
            ),
          }
        );
      }

      return NextResponse.json(
        { message: "PDF knowledge uploaded successfully" },
        { status: 200 }
      );
    } catch (parseErr) {
      console.error("[knowledge/store] PDF parse failed", parseErr);
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD4',location:'app/api/knowledge/store/route.ts:pdf-catch',message:'[PDF_PATH_DEBUG] pdf parse catch',data:{fileName:file.name,fileType:file.type,fileSize:file.size,pdfStep,errorName:parseErr instanceof Error ? parseErr.name : null,errorMessage:parseErr instanceof Error ? parseErr.message : String(parseErr),errorStack:parseErr instanceof Error ? String(parseErr.stack || '').slice(0,4000) : null},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      let mapped = {
        status: 400,
        message: "This PDF could not be parsed.",
        code: "PDF_PARSE_FAILED",
      };
      try {
        const { mapPdfImportError } = await import("@/lib/map-pdf-import-error");
        mapped = mapPdfImportError(parseErr);
      } catch {
        // keep resilient with default mapping when mapper cannot be loaded
      }
      // #region agent log
      fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'knowledge-store-pdf-import',hypothesisId:'KS2',location:'app/api/knowledge/store/route.ts:pdf-dynamic-import-failure',message:'[KNOWLEDGE_STORE_DEBUG] pdf branch failed',data:{uploadType,fileName:file.name,fileType:file.type,isPdf,errorMessage:parseErr instanceof Error ? parseErr.message : String(parseErr),mappedCode:mapped.code,mappedStatus:mapped.status},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      const parseErrMessage =
        parseErr instanceof Error ? parseErr.message : String(parseErr);
      const debugSummary = `step=${pdfStep}; code=${mapped.code}; reason=${parseErrMessage
        .replace(/\s+/g, " ")
        .slice(0, 220)}`;
      return storeErrorJson(
        mapped.status,
        exposePdfDebugDetails
          ? `${mapped.message} (${debugSummary})`
          : `${mapped.message} (${debugSummary})`,
        {
        code: mapped.code,
        details: exposePdfDebugDetails
          ? JSON.stringify(
              {
                pdf_step: pdfStep,
                error_name: parseErr instanceof Error ? parseErr.name : null,
                error_message:
                  parseErr instanceof Error ? parseErr.message : String(parseErr),
                error_stack:
                  parseErr instanceof Error
                    ? String(parseErr.stack || "").slice(0, 4000)
                    : null,
                file_name: file.name,
                file_type: file.type,
                file_size: file.size,
              },
              null,
              2
            )
          : devDetails(
              parseErr instanceof Error ? parseErr.message : String(parseErr)
            ),
        }
      );
    } finally {
      if (parser) {
        try {
          await parser.destroy();
          pdfStep = "destroy_ok";
          // #region agent log
          fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD5',location:'app/api/knowledge/store/route.ts:destroy-ok',message:'[PDF_PATH_DEBUG] parser.destroy ok',data:{fileName:file.name,fileType:file.type,fileSize:file.size,pdfStep},timestamp:Date.now()})}).catch(()=>{});
          // #endregion
        } catch {
          pdfStep = "destroy_failed";
          // #region agent log
          fetch('http://127.0.0.1:7553/ingest/e844a006-794d-433f-ba95-dbf941662c0d',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'e9c56f'},body:JSON.stringify({sessionId:'e9c56f',runId:'pdf-path-debug',hypothesisId:'PD5',location:'app/api/knowledge/store/route.ts:destroy-failed',message:'[PDF_PATH_DEBUG] parser.destroy failed',data:{fileName:file.name,fileType:file.type,fileSize:file.size,pdfStep},timestamp:Date.now()})}).catch(()=>{});
          // #endregion
        }
      }
    }
  }

  const fileContent = await file.text();
  if (!fileContent.trim()) {
    return storeErrorJson(400, "This file is empty.", { code: "EMPTY_FILE" });
  }

  const lines = fileContent.split("\n").filter((line) => line.trim());
  const headers = lines[0]?.split(",").map((h) => h.trim());
  const toSummarize = truncateForSummary(fileContent);

  let formattedContent: string;
  try {
    formattedContent = await summarizeMarkdown(toSummarize);
  } catch (summarizeErr) {
    console.error("[knowledge/store] summarizeMarkdown (upload) failed", summarizeErr);
    return storeErrorJson(
      502,
      "The file was read, but AI summarization failed. Check your OpenAI configuration or try a smaller file.",
      {
        code: "SUMMARIZE_FAILED",
        details: devDetails(
          summarizeErr instanceof Error
            ? summarizeErr.message
            : String(summarizeErr)
        ),
      }
    );
  }

  try {
    await db.insert(knowledge_source).values({
      user_email: orgCtx.userEmail,
      organization_id: orgCtx.activeOrganizationId,
      type: "upload",
      name: file.name || "upload",
      status: "active",
      content: formattedContent,
      meta_data: JSON.stringify({
        fileName: file.name,
        fileSize: file.size,
        rowCount: Math.max(0, lines.length - 1),
        headers: headers,
      }),
    });
  } catch (dbErr) {
    console.error("[knowledge/store] DB insert (upload) failed", dbErr);
    return storeErrorJson(
      500,
      "Saving the knowledge source to the database failed.",
      {
        code: "DB_INSERT_FAILED",
        details: devDetails(
          dbErr instanceof Error ? dbErr.message : String(dbErr)
        ),
      }
    );
  }

  return NextResponse.json(
    { message: "File uploaded successfully" },
    { status: 200 }
  );
}

export async function POST(req: NextRequest) {
  try {
    await ensureOrganizationColumns();
    const orgCtx = await resolveActiveOrganizationContext();
    if (!orgCtx) {
      return storeErrorJson(401, "You must be signed in to add knowledge.", {
        code: "UNAUTHORIZED",
      });
    }

    const contentType = req.headers.get("content-type") || "";
    const exposePdfDebugDetails =
      req.headers.get("x-pdf-debug") === "1" ||
      req.nextUrl.searchParams.get("pdf_debug") === "1";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const rawType = String(formData.get("type") ?? "").trim();
      if (rawType !== "upload" && rawType !== "pdf") {
        return storeErrorJson(
          400,
          'Invalid upload request. Expected form field "type" to be "pdf" or "upload".',
          {
            code: "INVALID_MULTIPART_TYPE",
            details: devDetails(`type was: ${rawType || "(empty)"}`),
          }
        );
      }
      return await storeMultipartFile(
        formData,
        orgCtx,
        rawType,
        exposePdfDebugDetails
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return storeErrorJson(400, "Invalid JSON body.", { code: "INVALID_JSON" });
    }

    const type = String(body.type ?? "").trim();

    if (process.env.NODE_ENV !== "production") {
      console.info("[KB DEBUG] save_route_in", {
        body,
        sourceId: body?.id ?? null,
        content: typeof body?.content === "string" ? body.content : null,
        organizationId: orgCtx.activeOrganizationId,
        userEmail: orgCtx.userEmail,
      });
    }

    if (type === "website") {
      const zenUrl = new URL("https://api.zenrows.com/v1/");
      zenUrl.searchParams.set("apikey", process.env.ZENROWS_API_KEY!);
      zenUrl.searchParams.set("url", String(body.url ?? ""));
      zenUrl.searchParams.set("response_type", "markdown");

      const res = await fetch(zenUrl.toString(), {
        headers: {
          "User-Agent": "OneMinuteSupportBot/1.0",
        },
      });

      const html = await res.text();

      if (!res.ok) {
        return storeErrorJson(502, "Fetching the website content failed.", {
          code: "ZENROWS_FAILED",
          details: devDetails(`status ${res.status}: ${html.slice(0, 500)}`),
        });
      }

      const markdown = await summarizeMarkdown(truncateForSummary(html));

      await db.insert(knowledge_source).values({
        user_email: orgCtx.userEmail,
        organization_id: orgCtx.activeOrganizationId,
        type: "website",
        name: String(body.url ?? ""),
        status: "active",
        source_url: String(body.url ?? ""),
        content: markdown,
      });
      if (process.env.NODE_ENV !== "production") {
        console.info("[KB DEBUG] db_write", {
          sourceId: body.url,
          contentBeingSaved: markdown,
          organizationId: orgCtx.activeOrganizationId,
          type: "website",
        });
      }
    } else if (type === "text") {
      const title = String(body.title ?? "").trim();
      const content = String(body.content ?? "");
      if (!title) {
        return storeErrorJson(400, "Title is required for manual text.", {
          code: "MISSING_TITLE",
        });
      }

      await db.insert(knowledge_source).values({
        user_email: orgCtx.userEmail,
        organization_id: orgCtx.activeOrganizationId,
        type: "text",
        name: title,
        status: "active",
        content: content,
      });
      if (process.env.NODE_ENV !== "production") {
        console.info("[KB DEBUG] db_write", {
          sourceId: title,
          contentBeingSaved: content,
          organizationId: orgCtx.activeOrganizationId,
          type: "text",
        });
      }
    } else {
      return storeErrorJson(
        400,
        `Unsupported knowledge source type: ${type || "(empty)"}.`,
        { code: "UNSUPPORTED_TYPE" }
      );
    }

    return NextResponse.json(
      { message: "Source added successfully" },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error in knowledge store:", error);
    return storeErrorJson(
      500,
      "Something went wrong while saving the knowledge source.",
      {
        code: "INTERNAL",
        details: devDetails(
          error instanceof Error ? error.message : String(error)
        ),
      }
    );
  }
}
