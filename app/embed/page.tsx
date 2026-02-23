"use client";

/* ======================================================
   ZedChat Embed — LIGHT / MODERN UI
   - Desktop fixed (380×520 / r12) by parent
   - Mobile fullscreen decided by PARENT (host viewport)
   - No resize listeners
   - postMessage only on mount + toggleOpen
====================================================== */

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AlertCircle, ChevronDown, MessageCircle, Send } from "lucide-react";
import Image from "next/image"; // kept
import Link from "next/link"; // kept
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
     - postMessage only:
       1) mount (initial closed)
       2) toggleOpen (open/close)
     - DO NOT use matchMedia in iframe to detect device
  ====================================================== */

  const postResize = ({ width, height, borderRadius, state }: ResizePayload) => {
    if (typeof window === "undefined") return;
    window.parent?.postMessage({ type: "resize", width, height, borderRadius, state }, "*");
  };

  useEffect(() => {
    document.body.style.backgroundColor = "transparent";
    document.documentElement.style.backgroundColor = "transparent";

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
      // Always request desktop open size; parent will override to fullscreen on mobile.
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
     FETCH CONFIG — UNCHANGED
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
  }, []);

  /* ======================================================
     SCROLL — UNCHANGED
  ====================================================== */

  useEffect(() => {
    if (scrollViewportRef.current) {
      scrollViewportRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isTyping, isOpen]);

  /* ======================================================
     SEND — UNCHANGED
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
     SECTIONS — UNCHANGED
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
     KEYDOWN — UNCHANGED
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
        transform: "translate(0, 0)",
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
        "flex flex-col overflow-hidden w-full h-[100dvh]",
        LIGHT_BG,
        "border",
        LIGHT_BORDER,
        "shadow-2xl",
        "rounded-none"
      )}
    >
      <div
        className={cn(
          "h-14 flex items-center justify-between px-4 shrink-0 z-20",
          "bg-white/90 backdrop-blur",
          "border-b",
          LIGHT_BORDER
        )}
      >
        <div className="flex items-center gap-3">
          <Avatar size={34} withDot />
          <div className="leading-tight">
            <h1 className={cn("text-sm font-semibold", TEXT_MAIN)}>Asiakaspalvelu</h1>
            <span className="text-[11px] font-medium text-emerald-600">Puhut tekoälyn kanssa</span>
          </div>
        </div>

        <button
          onClick={toggleOpen}
          className={cn("p-2 rounded-lg transition-colors", "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100")}
          aria-label="Pienennä chat"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      </div>

      <div
        className={cn("flex-1 min-h-0 overflow-y-auto overscroll-contain", "px-4 py-4", LIGHT_SUBTLE)}
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        <div className="space-y-5 pb-4">
          {messages.map((msg, i) => (
            <div key={i} className={cn("flex w-full", msg.role === "user" ? "justify-end" : "justify-start")}>
              <div className={cn("flex gap-3 max-w-[85%]", msg.role === "user" ? "flex-row-reverse" : "flex-row")}>
                {msg.role !== "user" && (
                  <div className="pt-[2px]">
                    <Avatar size={36} withDot />
                  </div>
                )}

                <div className="space-y-2">
                  <div
                    className={cn(
                      "px-4 py-3 rounded-2xl text-sm leading-relaxed shadow-sm",
                      msg.role === "user"
                        ? "bg-zinc-900 text-white rounded-tr-sm"
                        : "bg-white text-zinc-900 border border-zinc-200 rounded-tl-sm"
                    )}
                    style={{
                      boxShadow:
                        msg.role === "user"
                          ? "0 10px 26px rgba(0,0,0,0.12)"
                          : "0 10px 22px rgba(0,0,0,0.06)",
                    }}
                  >
                    {msg.content}
                  </div>

                  {msg.isWelcome && sections.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {sections.map((section) => (
                        <button
                          key={section.id}
                          onClick={() => handleSectionClick(section.name)}
                          className={cn(
                            "px-3 py-1.5 rounded-full text-xs font-medium transition-all",
                            "border border-zinc-200 bg-white hover:bg-zinc-100",
                            "text-zinc-700 shadow-sm hover:shadow",
                            "active:scale-[0.98]"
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
              <div className="flex max-w-[85%] gap-3 flex-row">
                <div className="pt-[2px]">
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

      <div className={cn("shrink-0 z-20", "px-4 pb-4 pt-3", LIGHT_SURFACE)}>
        <div className="relative">
          <div
            className={cn("relative rounded-2xl border border-zinc-200 bg-white shadow-sm", "transition-all")}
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
                "min-h-[48px] max-h-[140px] w-full",
                "px-4 pt-3 pb-2 pr-14",
                "text-sm text-zinc-900 placeholder:text-zinc-400",
                "bg-transparent border-0 rounded-2xl resize-none",
                "focus-visible:ring-0 focus-visible:ring-offset-0",
                "disabled:opacity-50 disabled:cursor-not-allowed"
              )}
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