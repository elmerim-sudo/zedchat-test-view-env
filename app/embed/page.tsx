"use client";

/* ======================================================
   ZedChat Embed — LIGHT / MODERN UI (MOBILE WIDTH LOCK FIX)
   - Desktop fixed (380×520 / r12) by parent
   - Mobile fullscreen decided by PARENT (host viewport)
   - Prevent horizontal zoom/scroll on iPhone keyboard open
====================================================== */

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AlertCircle, ChevronDown, MessageCircle, Send } from "lucide-react";
import { useSearchParams } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";

/* ======================================================
   TYPES
====================================================== */

interface ChatBotMetadata {
  id: string;
  color: string;
  welcome_message: string;
}

interface Section {
  id: string;
  name: string;
  source_ids: string[];
}

type ResizePayload = {
  width: string;
  height: string;
  borderRadius: string;
  state: "open" | "closed";
};

/* ======================================================
   ASSETS
====================================================== */

const AVATAR = "https://zedchat.fi/wp-content/uploads/2026/02/Zedchat-3.png";

/* ======================================================
   UI CONSTANTS
====================================================== */

const FALLBACK_PRIMARY = "#4f46e5";
const LIGHT_BG = "bg-white";
const LIGHT_SURFACE = "bg-white";
const LIGHT_SUBTLE = "bg-zinc-50";
const LIGHT_BORDER = "border-zinc-200";
const TEXT_MAIN = "text-zinc-900";
const TEXT_MUTED_2 = "text-zinc-400";

const ONLINE_DOT_SIZE = 10;
const ONLINE_DOT_COLOR = "#22c55e";

/* ======================================================
   COMPONENT
====================================================== */

const EmbedPage = () => {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [metadata, setMetadata] = useState<ChatBotMetadata | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [isOpen, setIsOpen] = useState(false);

  const [messages, setMessages] = useState<any[]>([]);
  const [input, setInput] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);

  /* ======================================================
     RESIZE — SAFE PATTERN
  ====================================================== */

  const postResize = ({ width, height, borderRadius, state }: ResizePayload) => {
    if (typeof window === "undefined") return;
    window.parent?.postMessage({ type: "resize", width, height, borderRadius, state }, "*");
  };

  useEffect(() => {
    // ✅ Iframe document hardening (important on iOS)
    document.body.style.backgroundColor = "transparent";
    document.documentElement.style.backgroundColor = "transparent";
    document.documentElement.style.overflowX = "hidden";
    document.body.style.overflowX = "hidden";
    document.body.style.margin = "0";
    document.body.style.padding = "0";
    document.body.style.width = "100%";
    document.documentElement.style.width = "100%";

    // ✅ Ensure viewport meta exists and is strict enough
    let viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport) {
      viewport = document.createElement("meta");
      viewport.setAttribute("name", "viewport");
      document.head.appendChild(viewport);
    }
    viewport.setAttribute(
      "content",
      "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover"
    );

    postResize({
      width: "60px",
      height: "60px",
      borderRadius: "30px",
      state: "closed",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleOpen = () => {
    const newState = !isOpen;
    setIsOpen(newState);

    if (newState) {
      postResize({
        width: "380px",
        height: "520px",
        borderRadius: "12px",
        state: "open",
      });
    } else {
      postResize({
        width: "60px",
        height: "60px",
        borderRadius: "30px",
        state: "closed",
      });
    }
  };

  /* ======================================================
     FETCH CONFIG
  ====================================================== */

  useEffect(() => {
    if (!token) {
      setError("Istuntotunnus puuttuu");
      setLoading(false);
      return;
    }

    const fetchConfig = async () => {
      try {
        const res = await fetch(`/api/widget/config?token=${token}`);
        if (!res.ok) throw new Error("Widgetin asetusten lataus epäonnistui");

        const data = await res.json();
        setMetadata(data.metadata);
        setSections(data.sections || []);

        setMessages([
          {
            role: "assistant",
            content: data.metadata.welcome_message || "Hei! Miten voin auttaa?",
            isWelcome: true,
            section: null,
          },
        ]);
      } catch (err) {
        console.error(err);
        setError("Chatin lataus epäonnistui. Yritä myöhemmin uudelleen.");
      } finally {
        setLoading(false);
      }
    };

    fetchConfig();
  }, [token]);

  /* ======================================================
     SCROLL
  ====================================================== */

  useEffect(() => {
    if (scrollViewportRef.current) {
      scrollViewportRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, isTyping, isOpen]);

  /* ======================================================
     SEND
  ====================================================== */

  const handleSend = async () => {
    if (!input.trim() || !token) return;

    const currentSection = sections.find((s) => s.name === activeSection);
    const sourceIds = currentSection?.source_ids || [];

    const userMsg = { role: "user", content: input, section: activeSection };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsTyping(true);

    try {
      const res = await fetch("/api/chat/public", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messages: [...messages, userMsg],
          knowledge_source_ids: sourceIds,
        }),
      });

      const text = await res.text();

      if (res.ok) {
        const data = JSON.parse(text);
        setMessages((prev) => [...prev, { role: "assistant", content: data.response, section: null }]);
      } else {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: `Virhe: ${res.status}`, section: null },
        ]);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsTyping(false);
    }
  };

  /* ======================================================
     SECTIONS
  ====================================================== */

  const handleSectionClick = (sectionName: string) => {
    setActiveSection(sectionName);
    const userMsg = { role: "user", content: sectionName, section: null };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsTyping(true);

    setTimeout(() => {
      setIsTyping(false);
      const aiMsg = {
        role: "assistant",
        content: `Voit kysyä minulta mitä tahansa liittyen aiheeseen "${sectionName}"`,
        section: sectionName,
      };
      setMessages((prev) => [...prev, aiMsg]);
    }, 800);
  };

  /* ======================================================
     KEYDOWN
  ====================================================== */

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const primaryColor = metadata?.color || FALLBACK_PRIMARY;

  if (loading) return null;

  if (error && isOpen) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center h-full p-6 text-center rounded-xl border",
          LIGHT_BG,
          LIGHT_BORDER,
          "shadow-lg"
        )}
      >
        <AlertCircle className="w-10 h-10 mb-2 text-red-500" />
        <p className={cn("text-sm", TEXT_MAIN)}>{error}</p>
      </div>
    );
  }

  if (!isOpen) {
    return (
      <button
        onClick={toggleOpen}
        className={cn(
          "w-[60px] h-[60px] rounded-full flex items-center justify-center shadow-lg hover:brightness-110 transition-all text-white",
          "active:scale-[0.98]"
        )}
        style={{ background: `linear-gradient(135deg, ${primaryColor}, #6366f1)` }}
      >
        <MessageCircle className="w-8 h-8" />
      </button>
    );
  }

  const OnlineDot = ({ className = "" }: { className?: string }) => (
    <span
      className={cn("absolute", className)}
      style={{
        width: ONLINE_DOT_SIZE,
        height: ONLINE_DOT_SIZE,
        backgroundColor: ONLINE_DOT_COLOR,
        borderRadius: "9999px",
      }}
    />
  );

  const Avatar = ({
    size = 36,
    withDot = true,
    className = "",
  }: {
    size?: number;
    withDot?: boolean;
    className?: string;
  }) => (
    <div className={cn("relative flex-shrink-0", className)} style={{ width: size, height: size }}>
      <div className="w-full h-full rounded-full overflow-hidden bg-zinc-100" style={{ aspectRatio: "1 / 1" }}>
        <img src={AVATAR} alt="Asiakaspalvelija" className="w-full h-full object-cover" draggable={false} />
      </div>
      {withDot && <OnlineDot className="bottom-0 right-0" />}
    </div>
  );

  return (
    <div
      className={cn(
        "flex flex-col w-full h-[100dvh] max-w-full overflow-hidden",
        LIGHT_BG,
        "border",
        LIGHT_BORDER,
        "shadow-2xl rounded-none"
      )}
      style={{
        width: "100%",
        maxWidth: "100%",
        overflowX: "hidden",
        touchAction: "pan-y",
      }}
    >
      {/* HEADER */}
      <div
        className={cn(
          "h-14 min-h-14 flex items-center justify-between px-4 shrink-0 z-20",
          "bg-white/90 backdrop-blur border-b",
          LIGHT_BORDER
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <Avatar size={34} withDot />
          <div className="leading-tight min-w-0">
            <h1 className={cn("text-sm font-semibold truncate", TEXT_MAIN)}>Asiakaspalvelu</h1>
            <span className="text-[11px] font-medium text-emerald-600">Puhut tekoälyn kanssa</span>
          </div>
        </div>

        <button
          onClick={toggleOpen}
          className={cn("p-2 rounded-lg transition-colors shrink-0", "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100")}
          aria-label="Pienennä chat"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      </div>

      {/* MESSAGES */}
      <div
        className={cn("flex-1 min-h-0 overflow-y-auto px-4 py-4", LIGHT_SUBTLE)}
        style={{
          WebkitOverflowScrolling: "touch",
          overflowX: "hidden",
          overscrollBehavior: "contain",
        }}
      >
        <div className="space-y-5 pb-4 max-w-full overflow-x-hidden">
          {messages.map((msg, i) => (
            <div key={i} className={cn("flex w-full max-w-full", msg.role === "user" ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "flex gap-3 w-auto max-w-[92%]",
                  msg.role === "user" ? "flex-row-reverse" : "flex-row"
                )}
              >
                {msg.role !== "user" && (
                  <div className="pt-[2px] shrink-0">
                    <Avatar size={36} withDot />
                  </div>
                )}

                <div className="space-y-2 min-w-0 max-w-full">
                  <div
                    className={cn(
                      "px-4 py-3 rounded-2xl text-sm leading-relaxed shadow-sm break-words whitespace-pre-wrap",
                      msg.role === "user"
                        ? "bg-zinc-900 text-white rounded-tr-sm"
                        : "bg-white text-zinc-900 border border-zinc-200 rounded-tl-sm"
                    )}
                    style={{
                      boxShadow:
                        msg.role === "user"
                          ? "0 10px 26px rgba(0,0,0,0.12)"
                          : "0 10px 22px rgba(0,0,0,0.06)",
                      wordBreak: "break-word",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {msg.content}
                  </div>

                  {msg.isWelcome && sections.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1 max-w-full">
                      {sections.map((section) => (
                        <button
                          key={section.id}
                          onClick={() => handleSectionClick(section.name)}
                          className={cn(
                            "px-3 py-1.5 rounded-full text-xs font-medium transition-all",
                            "border border-zinc-200 bg-white hover:bg-zinc-100",
                            "text-zinc-700 shadow-sm hover:shadow active:scale-[0.98]"
                          )}
                        >
                          {section.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}

          {isTyping && (
            <div className="flex w-full justify-start">
              <div className="flex max-w-[92%] gap-3 flex-row">
                <div className="pt-[2px] shrink-0">
                  <Avatar size={36} withDot />
                </div>

                <div className="px-4 py-3 rounded-2xl bg-white border border-zinc-200 shadow-sm flex items-center gap-1">
                  <div className="w-2 h-2 bg-zinc-400 rounded-full animate-bounce [animation-delay:-0.3s]" />
                  <div className="w-2 h-2 bg-zinc-400 rounded-full animate-bounce [animation-delay:-0.15s]" />
                  <div className="w-2 h-2 bg-zinc-400 rounded-full animate-bounce" />
                </div>
              </div>
            </div>
          )}

          <div ref={scrollViewportRef} />
        </div>
      </div>

      {/* INPUT */}
      <div
        className={cn("shrink-0 z-20 px-4 pt-3 bg-white")}
        style={{
          paddingBottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
          borderTop: "1px solid rgba(228,228,231,1)",
          maxWidth: "100%",
          overflowX: "hidden",
        }}
      >
        <div className="relative w-full max-w-full">
          <div
            className={cn(
              "relative rounded-2xl border border-zinc-200 bg-white shadow-sm transition-all w-full max-w-full"
            )}
            style={{
              boxShadow: input.trim()
                ? `0 0 0 2px ${primaryColor}22, 0 18px 40px rgba(0,0,0,0.08)`
                : "0 10px 26px rgba(0,0,0,0.08)",
            }}
          >
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!activeSection}
              placeholder={activeSection ? "Kirjoita viestisi..." : "Valitse ensin aihe..."}
              className={cn(
                "min-h-[52px] max-h-[140px] w-full max-w-full",
                "px-4 pt-3 pb-2 pr-14",
                "text-zinc-900 placeholder:text-zinc-400",
                "bg-transparent border-0 rounded-2xl resize-none",
                "focus-visible:ring-0 focus-visible:ring-offset-0",
                "disabled:opacity-50 disabled:cursor-not-allowed"
              )}
              style={{
                fontSize: "16px", // ✅ iOS safari zoom fix
                lineHeight: "1.35",
                overflowX: "hidden",
              }}
            />

            <Button
              size="icon"
              onClick={handleSend}
              disabled={!activeSection || !input.trim()}
              className={cn(
                "absolute right-2 bottom-2 h-9 w-9 rounded-full shadow-md transition-all",
                !activeSection || !input.trim()
                  ? "bg-zinc-100 text-zinc-400 cursor-not-allowed"
                  : "text-white hover:scale-[1.03] active:scale-[0.97]"
              )}
              style={
                activeSection && input.trim()
                  ? { background: `linear-gradient(135deg, ${primaryColor}, #6366f1)`, color: "white" }
                  : {}
              }
            >
              <Send className="w-4 h-4" />
            </Button>
          </div>
        </div>

        <div className={cn("mt-3 text-center text-[11px]", TEXT_MUTED_2)}>
          <a
            href="https://zedchat.fi"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium hover:text-zinc-500 transition-colors"
          >
            Palvelun tarjoaa Zedchat.fi
          </a>
        </div>
      </div>
    </div>
  );
};

export default EmbedPage;