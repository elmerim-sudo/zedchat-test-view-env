"use client";

/* ======================================================
   ZedChat Embed — LIGHT / WORLD-CLASS UI (brand-color + apple-ish tails)
   - Logic preserved
   - All gradients derived from metadata.color (customer color)
   - Apple-ish bubble shape + subtle message tail
   - Mobile width lock fixes kept
====================================================== */

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AlertCircle, ChevronDown, MessageCircle, Send } from "lucide-react";
import { useSearchParams } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import { getWidgetStrings } from "@/lib/widget-i18n";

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

const FALLBACK_PRIMARY = "#7a5af8";
const ONLINE_DOT_SIZE = 10;
const ONLINE_DOT_COLOR = "#22c55e";

/* ======================================================
   COLOR UTILS (no deps)
====================================================== */

function normalizeHex(hex: string) {
  const h = (hex || "").trim();
  if (!h) return FALLBACK_PRIMARY;
  if (/^#[0-9a-fA-F]{3}$/.test(h)) {
    const r = h[1],
      g = h[2],
      b = h[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  if (/^#[0-9a-fA-F]{6}$/.test(h)) return h;
  return FALLBACK_PRIMARY;
}

function clamp(n: number, min = 0, max = 255) {
  return Math.min(max, Math.max(min, n));
}

function hexToRgb(hex: string) {
  const h = normalizeHex(hex).slice(1);
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return { r, g, b };
}

function rgbToHex(r: number, g: number, b: number) {
  const to = (x: number) => clamp(Math.round(x)).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

function lighten(hex: string, amt: number) {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.min(1, Math.max(0, amt));
  return rgbToHex(r + (255 - r) * a, g + (255 - g) * a, b + (255 - b) * a);
}

function rgba(hex: string, alpha: number) {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${r},${g},${b},${a})`;
}

/* ======================================================
   COMPONENT
====================================================== */

const EmbedPage = () => {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const widgetId = searchParams.get("widgetId");
  const widgetLang = searchParams.get("lang");

  const [metadata, setMetadata] = useState<ChatBotMetadata | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [strings, setStrings] = useState(() => getWidgetStrings("fi"));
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
    window.parent?.postMessage(
      { type: "resize", width, height, borderRadius, state },
      "*"
    );
  };

  useEffect(() => {
    // iOS hardening
    document.body.style.backgroundColor = "transparent";
    document.documentElement.style.backgroundColor = "transparent";
    document.documentElement.style.overflowX = "hidden";
    document.body.style.overflowX = "hidden";
    document.body.style.margin = "0";
    document.body.style.padding = "0";
    document.body.style.width = "100%";
    document.documentElement.style.width = "100%";

    // viewport lock (prevents iOS keyboard zoom mess)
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
        borderRadius: "16px",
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
      setError(getWidgetStrings("fi").sessionTokenMissingError);
      setLoading(false);
      return;
    }

    const fetchConfig = async () => {
      try {
        const url = `/api/widget/config?token=${encodeURIComponent(
          token
        )}${widgetLang ? `&lang=${encodeURIComponent(widgetLang)}` : ""}${
          widgetId ? `&widgetId=${encodeURIComponent(widgetId)}` : ""
        }`;

        const res = await fetch(url);
        if (!res.ok) throw new Error("Widgetin asetusten lataus epäonnistui");

        const data = await res.json();
        const resolvedStrings = data.strings || getWidgetStrings("fi");
        setStrings(resolvedStrings);
        setMetadata(data.metadata);
        setSections(data.sections || []);

        setMessages([
          {
            role: "assistant",
            content:
              data.metadata?.welcome_message ||
              resolvedStrings.welcomeFallback,
            isWelcome: true,
            section: null,
          },
        ]);
      } catch (err) {
        console.error(err);
        setError(getWidgetStrings("fi").loadWidgetError);
      } finally {
        setLoading(false);
      }
    };

    fetchConfig();
  }, [token, widgetId, widgetLang]);

  /* ======================================================
     SCROLL
  ====================================================== */

  useEffect(() => {
    if (scrollViewportRef.current) {
      scrollViewportRef.current.scrollIntoView({
        behavior: "smooth",
        block: "end",
      });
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
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: data.response, section: null },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: `${strings.sendErrorPrefix} ${res.status}`,
            section: null,
          },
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
      const content = strings.sectionAssistantPromptTemplate.replace(
        "{{section}}",
        sectionName
      );
      const aiMsg = {
        role: "assistant",
        content,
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

  /* ======================================================
     BRAND COLORS (derived)
  ====================================================== */

  const primary = normalizeHex(metadata?.color || FALLBACK_PRIMARY);
  const g1 = primary;
  const g2 = lighten(primary, 0.12);

  const glowA = rgba(primary, 0.13);
  const glowB = rgba(lighten(primary, 0.32), 0.14);

  const shadowBrand = `0 14px 28px ${rgba(primary, 0.28)}, 0 8px 20px rgba(0,0,0,.16)`;
  const shadowBrandSoft = `0 12px 26px ${rgba(primary, 0.18)}, 0 8px 20px rgba(15,23,42,.10)`;

  // Apple-ish radiuses (soft, consistent)
  const R_BUBBLE = 18; // base bubble radius
  const R_CORNER = 12; // "special" corner radius (like iMessage)

  if (loading) return null;

  if (error && isOpen) {
    return (
      <div className="h-full rounded-2xl border border-zinc-200/90 bg-white/90 backdrop-blur-xl shadow-[0_18px_50px_rgba(0,0,0,0.12)] p-6 flex flex-col items-center justify-center text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-red-100 bg-red-50">
          <AlertCircle className="w-6 h-6 text-red-500" />
        </div>
        <p className="text-sm text-zinc-800">{error}</p>
      </div>
    );
  }

  if (!isOpen) {
    return (
      <button
        onClick={toggleOpen}
        className="group relative w-[60px] h-[60px] rounded-full flex items-center justify-center text-white transition-all active:scale-[0.98]"
        style={{
          background: `linear-gradient(135deg, ${g1}, ${g2})`,
          boxShadow: `${shadowBrand}, inset 0 1px 0 rgba(255,255,255,.28)`,
        }}
      >
        <span className="absolute inset-[1px] rounded-full border border-white/20 pointer-events-none" />
        <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_28%_22%,rgba(255,255,255,.35),transparent_45%)] pointer-events-none" />
        <MessageCircle className="w-7 h-7 relative z-10 transition-transform group-hover:scale-105" />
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
        boxShadow: "0 0 0 3px rgba(255,255,255,.95)",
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
    <div
      className={cn("relative flex-shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <div
        className="w-full h-full rounded-full overflow-hidden"
        style={{
          background: "linear-gradient(180deg,#ffffff,#f4f5fb)",
          border: "1px solid rgba(255,255,255,.95)",
          boxShadow: "0 8px 16px rgba(0,0,0,.08)",
          aspectRatio: "1 / 1",
        }}
      >
        <img
          src={AVATAR}
          alt={strings.avatarAlt}
          className="w-full h-full object-cover"
          draggable={false}
        />
      </div>
      {withDot && <OnlineDot className="bottom-0 right-0" />}
    </div>
  );

  // Small, rounded “tail” (diamond) — subtle + clean.
  const BubbleTail = ({
    side,
    background,
  }: {
    side: "left" | "right";
    background: string;
  }) => (
    <span
      aria-hidden="true"
      style={{
        position: "absolute",
        bottom: 8,
        ...(side === "right" ? { right: -4 } : { left: -4 }),
        width: 14,
        height: 14,
        background,
        transform: "rotate(45deg)",
        borderRadius: 5,
        boxShadow: "0 10px 18px rgba(15,23,42,.08)",
        opacity: 0.98,
      }}
    />
  );

  return (
    <div
      className="relative flex flex-col w-full h-[100dvh] max-w-full overflow-hidden rounded-none border border-white/70"
      style={{
        width: "100%",
        maxWidth: "100%",
        overflowX: "hidden",
        touchAction: "pan-y",
        background: `
          radial-gradient(380px 180px at 15% -10%, ${glowA}, transparent 60%),
          radial-gradient(320px 160px at 100% 0%, ${glowB}, transparent 60%),
          linear-gradient(180deg,#f9faff,#f4f6fb)
        `,
        boxShadow:
          "0 24px 60px rgba(15,23,42,.14), inset 0 1px 0 rgba(255,255,255,.85)",
      }}
    >
      {/* soft inner border glow */}
      <div className="pointer-events-none absolute inset-0 rounded-none border border-white/50" />

      {/* HEADER */}
      <div
        className="relative h-14 min-h-14 shrink-0 z-20 px-3.5 flex items-center justify-between border-b"
        style={{
          borderColor: "rgba(255,255,255,.75)",
          background:
            "linear-gradient(180deg, rgba(255,255,255,.92), rgba(255,255,255,.74))",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,.92)",
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar size={34} withDot />
          <div className="leading-tight min-w-0">
            <h1 className="text-[13px] font-semibold text-zinc-900 truncate">
              {strings.chatbotTitle}
            </h1>
            <span className="text-[11px] font-medium text-emerald-600">
              {strings.chatbotSubtitle}
            </span>
          </div>
        </div>

        <button
          onClick={toggleOpen}
          className="shrink-0 p-2 rounded-xl transition-all text-zinc-500 hover:text-zinc-900 active:scale-[0.97]"
          aria-label={strings.minimizeAriaLabel}
          style={{
            background: "rgba(255,255,255,.70)",
            border: "1px solid rgba(255,255,255,.78)",
            boxShadow: "0 6px 12px rgba(0,0,0,.05)",
          }}
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      </div>

      {/* MESSAGES */}
      <div
        className="relative flex-1 min-h-0 overflow-y-auto px-3 py-3"
        style={{
          WebkitOverflowScrolling: "touch",
          overflowX: "hidden",
          overscrollBehavior: "contain",
        }}
      >
        <div className="space-y-4 pb-3 max-w-full overflow-x-hidden">
          {messages.map((msg, i) => {
            const isUser = msg.role === "user";

            const bubbleBg = isUser
              ? `linear-gradient(135deg, ${g1}, ${g2})`
              : "linear-gradient(180deg, rgba(255,255,255,.96), rgba(255,255,255,.86))";

            return (
              <div
                key={i}
                className={cn(
                  "flex w-full max-w-full",
                  isUser ? "justify-end" : "justify-start"
                )}
              >
                <div
                  className={cn(
                    "flex gap-2.5 w-auto max-w-[94%]",
                    isUser ? "flex-row-reverse" : "flex-row"
                  )}
                >
                  {!isUser && (
                    <div className="pt-[2px] shrink-0">
                      <Avatar size={34} withDot />
                    </div>
                  )}

                  <div className="space-y-2 min-w-0 max-w-full">
                    <div
                      className="relative px-3.5 py-2.5 text-[13px] leading-relaxed break-words whitespace-pre-wrap"
                      style={{
                        background: bubbleBg,
                        color: isUser ? "#fff" : "#111827",
                        border: isUser
                          ? "1px solid rgba(255,255,255,.18)"
                          : "1px solid rgba(255,255,255,.95)",
                        boxShadow: isUser
                          ? `${shadowBrandSoft}, inset 0 1px 0 rgba(255,255,255,.16)`
                          : "0 10px 22px rgba(15,23,42,.07), inset 0 1px 0 rgba(255,255,255,.9)",
                        wordBreak: "break-word",
                        overflowWrap: "anywhere",

                        // Apple-ish bubble radiuses:
                        borderRadius: R_BUBBLE,
                        ...(isUser
                          ? { borderTopRightRadius: R_CORNER }
                          : { borderTopLeftRadius: R_CORNER }),
                      }}
                    >
                      {/* subtle tail */}
                      <BubbleTail
                        side={isUser ? "right" : "left"}
                        background={bubbleBg}
                      />

                      {msg.content}
                    </div>

                    {msg.isWelcome && sections.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-0.5 max-w-full">
                        {sections.map((section) => {
                          const active = activeSection === section.name;
                          return (
                            <button
                              key={section.id}
                              onClick={() => handleSectionClick(section.name)}
                              className="px-3 py-1.5 rounded-full text-[11px] font-medium transition-all active:scale-[0.98]"
                              style={{
                                color: "#3f3f46",
                                background: active
                                  ? `linear-gradient(180deg, ${rgba(primary, 0.12)}, ${rgba(
                                      primary,
                                      0.08
                                    )})`
                                  : "linear-gradient(180deg, rgba(255,255,255,.95), rgba(255,255,255,.82))",
                                border: active
                                  ? `1px solid ${rgba(primary, 0.22)}`
                                  : "1px solid rgba(255,255,255,.92)",
                                boxShadow: active
                                  ? `0 10px 18px ${rgba(primary, 0.10)}`
                                  : "0 6px 12px rgba(15,23,42,.05)",
                              }}
                            >
                              {section.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {isTyping && (
            <div className="flex w-full justify-start">
              <div className="flex max-w-[94%] gap-2.5 flex-row">
                <div className="pt-[2px] shrink-0">
                  <Avatar size={34} withDot />
                </div>

                <div
                  className="px-3.5 py-2.5 rounded-2xl flex items-center gap-1.5"
                  style={{
                    background:
                      "linear-gradient(180deg, rgba(255,255,255,.96), rgba(255,255,255,.86))",
                    border: "1px solid rgba(255,255,255,.95)",
                    boxShadow:
                      "0 10px 22px rgba(15,23,42,.07), inset 0 1px 0 rgba(255,255,255,.9)",
                    borderTopLeftRadius: R_CORNER,
                  }}
                >
                  <div className="w-1.5 h-1.5 bg-zinc-400 rounded-full animate-bounce [animation-delay:-0.3s]" />
                  <div className="w-1.5 h-1.5 bg-zinc-400 rounded-full animate-bounce [animation-delay:-0.15s]" />
                  <div className="w-1.5 h-1.5 bg-zinc-400 rounded-full animate-bounce" />
                </div>
              </div>
            </div>
          )}

          <div ref={scrollViewportRef} />
        </div>
      </div>

      {/* INPUT */}
      <div
        className="relative shrink-0 z-20 px-3 pt-2.5"
        style={{
          paddingBottom: "calc(10px + env(safe-area-inset-bottom, 0px))",
          borderTop: "1px solid rgba(255,255,255,.75)",
          maxWidth: "100%",
          overflowX: "hidden",
          background:
            "linear-gradient(180deg, rgba(255,255,255,.72), rgba(255,255,255,.92))",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
        }}
      >
        <div className="relative w-full max-w-full">
          <div
            className="relative rounded-2xl w-full max-w-full transition-all"
            style={{
              border: "1px solid rgba(255,255,255,.95)",
              background: "linear-gradient(180deg,#ffffff,#fcfcff)",
              boxShadow: input.trim()
                ? `0 0 0 2px ${rgba(primary, 0.14)}, 0 14px 34px rgba(15,23,42,.10), inset 0 1px 0 rgba(255,255,255,.9)`
                : "0 12px 28px rgba(15,23,42,.08), inset 0 1px 0 rgba(255,255,255,.9)",
            }}
          >
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!activeSection}
              placeholder={
                activeSection
                  ? strings.inputPlaceholder
                  : strings.selectSectionPlaceholder
              }
              className={cn(
                "min-h-[50px] max-h-[140px] w-full max-w-full",
                "px-3.5 pt-3 pb-2 pr-14",
                "text-zinc-900 placeholder:text-zinc-400",
                "bg-transparent border-0 rounded-2xl resize-none",
                "focus-visible:ring-0 focus-visible:ring-offset-0",
                "disabled:opacity-60 disabled:cursor-not-allowed"
              )}
              style={{
                fontSize: "16px", // iOS zoom fix
                lineHeight: "1.35",
                overflowX: "hidden",
              }}
            />

            <Button
              size="icon"
              onClick={handleSend}
              aria-label={strings.sendAriaLabel}
              disabled={!activeSection || !input.trim()}
              className={cn(
                "absolute right-2 bottom-2 h-9 w-9 rounded-full transition-all",
                !activeSection || !input.trim()
                  ? "bg-zinc-100 text-zinc-400 cursor-not-allowed"
                  : "text-white hover:scale-[1.03] active:scale-[0.97]"
              )}
              style={
                activeSection && input.trim()
                  ? {
                      background: `linear-gradient(135deg, ${g1}, ${g2})`,
                      color: "white",
                      border: "1px solid rgba(255,255,255,.18)",
                      boxShadow: `0 10px 18px ${rgba(primary, 0.26)}, inset 0 1px 0 rgba(255,255,255,.22)`,
                    }
                  : { border: "1px solid rgba(0,0,0,.04)" }
              }
            >
              <Send className="w-4 h-4" />
            </Button>
          </div>
        </div>

        <div className="mt-2.5 mb-0.5 text-center text-[10.5px] text-zinc-400">
          <a
            href="https://zedchat.fi"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium hover:text-zinc-500 transition-colors"
          >
            {strings.serviceProviderText}
          </a>
        </div>
      </div>
    </div>
  );
};

export default EmbedPage;