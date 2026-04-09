"use client";

import Script from "next/script";
import { useEffect, useState } from "react";
import { safeReadResponseJson } from "@/lib/fetch-json";

export default function EmbedTestPage() {
  const [queryWidgetId, setQueryWidgetId] = useState<string | null>(null);
  const [queryLang, setQueryLang] = useState("fi");

  const [widgetId, setWidgetId] = useState("");
  const [lang, setLang] = useState("fi");
  const [loadedWidgetId, setLoadedWidgetId] = useState<string | null>(null);
  const [loadedLang, setLoadedLang] = useState("fi");
  const [copied, setCopied] = useState(false);
  /**
   * Must match dashboard `EmbedCodeConfig`: use explicit canonical host when set,
   * otherwise the **current** origin so /embed-test exercises this deployment’s
   * widget.js + APIs (not a stale NEXT_PUBLIC_WEBSITE_URI → prod mismatch on localhost).
   */
  const [scriptHost, setScriptHost] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const id = params.get("id");
    const langParam = params.get("lang") || "fi";

    setQueryWidgetId(id);
    setQueryLang(langParam);

    if (id) {
      setWidgetId(id);
      setLang(langParam);
      setLoadedWidgetId(id);
      setLoadedLang(langParam);
    }
  }, []);

  useEffect(() => {
    if (queryWidgetId) return;

    const loadMetadata = async () => {
      const res = await fetch("/api/chatbot/metadata/fetch", { cache: "no-store" });
      const parsed = await safeReadResponseJson<{ id?: string }>(
        res,
        "/api/chatbot/metadata/fetch"
      );

      if (parsed.ok && parsed.data?.id) {
        setWidgetId(parsed.data.id);
        setLoadedWidgetId(parsed.data.id);
        setLoadedLang(queryLang || "fi");
      } else if (process.env.NODE_ENV !== "production") {
        console.error("[EMBED TEST] Failed to resolve widget id", {
          endpoint: "/api/chatbot/metadata/fetch",
          status: parsed.status,
          reason: parsed.reason,
          raw: parsed.raw.slice(0, 500),
        });
      }
    };

    loadMetadata();
  }, [queryWidgetId, queryLang]);

  useEffect(() => {
    const env = process.env.NEXT_PUBLIC_WEBSITE_URI?.trim();
    if (env) {
      setScriptHost(env.replace(/\/$/, ""));
      return;
    }
    if (typeof window !== "undefined") {
      setScriptHost(window.location.origin);
    }
  }, []);

  const snippet =
    !scriptHost.trim()
      ? "Resolving widget script host…"
      : widgetId.trim()
        ? `<script src="${scriptHost}/widget.js" data-id="${widgetId.trim()}" data-lang="${lang}" defer></script>`
        : "Add a widget ID below to generate the embed code.";

  const handleLoadWidget = () => {
    const trimmedId = widgetId.trim();
    if (!trimmedId) return;

    setLoadedWidgetId(trimmedId);
    setLoadedLang(lang);

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("id", trimmedId);
      url.searchParams.set("lang", lang);
      window.history.replaceState({}, "", url.toString());
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      console.error("[EMBED TEST] Failed to copy snippet", error);
    }
  };

  return (
    <main
      style={{
        padding: "40px",
        color: "white",
        minHeight: "100vh",
        background:
          "radial-gradient(circle at center, rgba(65,45,180,0.35) 0%, rgba(8,8,20,1) 55%, rgba(0,0,0,1) 100%)",
      }}
    >
      <h1 style={{ fontSize: "28px", marginBottom: "12px" }}>Embed Test Page</h1>
      <p style={{ opacity: 0.8, marginBottom: "24px" }}>
        Add any widget ID manually, choose the language and load the widget instantly.
      </p>

      <div
        style={{
          display: "grid",
          gap: "12px",
          maxWidth: "760px",
          marginBottom: "24px",
          background: "rgba(10,10,20,0.75)",
          border: "1px solid rgba(255,255,255,0.12)",
          borderRadius: "14px",
          padding: "16px",
        }}
      >
        <div style={{ display: "grid", gap: "8px" }}>
          <label style={{ fontSize: "13px", opacity: 0.8 }}>Widget ID</label>
          <input
            type="text"
            value={widgetId}
            onChange={(e) => setWidgetId(e.target.value)}
            placeholder="Paste widget ID here"
            style={{
              width: "100%",
              background: "#111",
              color: "white",
              border: "1px solid #333",
              borderRadius: "10px",
              padding: "12px 14px",
              fontSize: "14px",
              outline: "none",
            }}
          />
        </div>

        <div style={{ display: "grid", gap: "8px", maxWidth: "220px" }}>
          <label style={{ fontSize: "13px", opacity: 0.8 }}>Language</label>
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            style={{
              background: "#111",
              color: "white",
              border: "1px solid #333",
              borderRadius: "10px",
              padding: "12px 14px",
              fontSize: "14px",
              outline: "none",
            }}
          >
            <option value="fi">Finnish</option>
            <option value="en">English</option>
            <option value="fr">French</option>
            <option value="sv">Swedish</option>
            <option value="de">German</option>
            <option value="es">Spanish</option>
            <option value="pt">Portuguese</option>
          </select>
        </div>

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button
            onClick={handleLoadWidget}
            style={{
              background: "#6d4aff",
              color: "white",
              border: "none",
              borderRadius: "10px",
              padding: "12px 16px",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Load widget
          </button>

          <button
            onClick={handleCopy}
            type="button"
            style={{
              background: "#171717",
              color: "white",
              border: "1px solid #333",
              borderRadius: "10px",
              padding: "12px 16px",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {copied ? "Copied" : "Copy embed code"}
          </button>
        </div>
      </div>

      <div
        style={{
          background: "#111",
          border: "1px solid #333",
          borderRadius: "10px",
          padding: "12px",
          fontFamily: "monospace",
          fontSize: "12px",
          whiteSpace: "pre-wrap",
          maxWidth: "1000px",
        }}
      >
        {snippet}
      </div>

      {loadedWidgetId && scriptHost ? (
        <Script
          key={`${scriptHost}-${loadedWidgetId}-${loadedLang}`}
          src={`${scriptHost}/widget.js`}
          data-id={loadedWidgetId}
          data-lang={loadedLang}
          strategy="afterInteractive"
        />
      ) : null}
    </main>
  );
}