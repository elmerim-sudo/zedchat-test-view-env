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
import { Poppins } from "next/font/google";
import { useSearchParams } from "next/navigation";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getWidgetStrings, normalizeWidgetLang } from "@/lib/widget-i18n";
import {
  DEFAULT_BRANDING_ENABLED,
  DEFAULT_BRANDING_OPEN_IN_NEW_TAB,
  DEFAULT_BRANDING_TEXT,
  DEFAULT_BRANDING_URL,
  normalizeBoolean,
  sanitizeBrandingText,
  sanitizeBrandingUrl,
} from "@/lib/widget-branding";
import {
  ChatCtaButton,
  isWidgetCtaHttpUrl,
  normalizeWidgetCtaFromApi,
  type WidgetChatCta,
} from "@/components/widget/chat-cta-button";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

/* ======================================================
   TYPES
====================================================== */

interface ChatBotMetadata {
  id: string;
  color: string;
  welcome_message: string;
  branding_enabled?: boolean;
  branding_text?: string;
  branding_url?: string;
  branding_open_in_new_tab?: boolean;
  bot_avatar_url?: string | null;
  bot_avatar_path?: string | null;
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
  intent?: "init" | "toggle" | "content";
};

type EmbedChatMessage = {
  role: "user" | "assistant";
  content: string;
  section: string | null;
  isWelcome?: boolean;
  cta?: WidgetChatCta;
  conversation_id?: string;
  chatbot_id?: string;
  lead_saved?: boolean;
  lead_duplicate?: boolean;
  lead_status_line?: string;
  reply_lang?: "fi" | "en";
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
  const isOpenRef = useRef(false);

  const [messages, setMessages] = useState<EmbedChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const inFlightTurnKeyRef = useRef<string | null>(null);
  const trackCtaClick = (input: {
    conversationId: string;
    chatbotId: string;
    cta: WidgetChatCta;
  }) => {
    if (!token || !input.conversationId || !input.chatbotId) return;
    void fetch("/api/chat/cta/click", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      keepalive: true,
      body: JSON.stringify({
        conversation_id: input.conversationId,
        chatbot_id: input.chatbotId,
        cta_type: input.cta.type,
        cta_variant: input.cta.variant || "primary",
        cta_label: input.cta.label,
        cta_url: input.cta.url,
        source_mode: input.cta.type,
      }),
    }).catch(() => undefined);
  };


  /* ======================================================
     RESIZE — SAFE PATTERN
  ====================================================== */

  const postResize = ({ width, height, borderRadius, state, intent }: ResizePayload) => {
    if (typeof window === "undefined") return;
    window.parent?.postMessage(
      { type: "resize", width, height, borderRadius, state, intent },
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
      intent: "init",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setOpenState = (
    nextState: boolean,
    intent: ResizePayload["intent"] = "toggle"
  ) => {
    isOpenRef.current = nextState;
    setIsOpen(nextState);

    if (nextState) {
      postResize({
        width: "380px",
        height: "520px",
        borderRadius: "16px",
        state: "open",
        intent,
      });
      return;
    }

    postResize({
      width: "60px",
      height: "60px",
      borderRadius: "30px",
      state: "closed",
      intent,
    });
  };

  const toggleOpen = () => {
    setOpenState(!isOpenRef.current, "toggle");
  };

  useEffect(() => {
    const onHostMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const data = event.data;
      if (!data || data.type !== "zedchat-host-command") return;

      if (data.command === "open" && !isOpenRef.current) {
        setOpenState(true, "toggle");
      }

      if (data.command === "close" && isOpenRef.current) {
        setOpenState(false, "toggle");
      }
    };

    window.addEventListener("message", onHostMessage);
    return () => window.removeEventListener("message", onHostMessage);
  }, []);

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
        if (!res.ok) throw new Error("Failed to load widget settings");

        const data = await res.json();
        const lang = normalizeWidgetLang(widgetLang) || "fi";
        const resolvedStrings = {
          ...getWidgetStrings(lang),
          ...(data.strings || {}),
        };
        setStrings(resolvedStrings);
        setMetadata(data.metadata);
        setSections(data.sections || []);

        if (process.env.NODE_ENV !== "production") {
          console.info("[WIDGET RENDER METADATA]", {
            widgetId,
            branding_enabled: data?.metadata?.branding_enabled,
            branding_text: data?.metadata?.branding_text,
            branding_url: data?.metadata?.branding_url,
            branding_open_in_new_tab: data?.metadata?.branding_open_in_new_tab,
          });
        }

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

  /* Tell host widget.js the iframe height so the panel fits messages + outcome CTA (widget.js used to ignore dimensions). */
  useLayoutEffect(() => {
    if (!isOpen) return;
    const OPEN_W = "380px";
    const MIN_H = 520;
    const MAX_H = 720;
    const HEADER_PX = 56;
    const INPUT_BLOCK_PX = 152;
    const MAX_SCROLL_CONTRIB = 560;

    const measure = () => {
      if (!isOpenRef.current) return;
      const el = messagesScrollRef.current;
      const raw = el ? el.scrollHeight : 320;
      const scrollPortion = Math.min(Math.max(raw, 200), MAX_SCROLL_CONTRIB);
      const hPx = Math.min(
        Math.max(HEADER_PX + scrollPortion + INPUT_BLOCK_PX, MIN_H),
        MAX_H
      );
      if (typeof window !== "undefined") {
        if (!isOpenRef.current) return;
        window.parent?.postMessage(
          {
            type: "resize",
            width: OPEN_W,
            height: `${hPx}px`,
            borderRadius: "16px",
            state: "open",
            intent: "content",
          },
          "*"
        );
      }
    };

    measure();
    const id = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(id);
  }, [isOpen, messages, isTyping, loading, metadata]);

  /* ======================================================
     SEND
  ====================================================== */

  const handleSend = async () => {
    const trimmedInput = input.trim();
    const userTurnCount = messages.filter((msg) => msg.role === "user").length + 1;
    const turnKey = `${activeSection || "none"}|${trimmedInput}|${userTurnCount}`;
    const latestConversationId =
      [...messages].reverse().find((msg) => typeof msg.conversation_id === "string" && msg.conversation_id.trim())?.conversation_id || null;
    if (!trimmedInput || !token || isTyping || inFlightTurnKeyRef.current === turnKey) {
      if (process.env.NODE_ENV !== "production" && trimmedInput) {
        console.log(
          "[CHAT_429_DEBUG]",
          JSON.stringify({
            source: "duplicate_request",
            sessionId: latestConversationId,
            widgetId,
            turnHash: turnKey,
            userTurnCount,
            lastUserTextPreview: trimmedInput.slice(0, 160),
            sameTurnAlreadyProcessed: true,
          })
        );
      }
      return;
    }

    const currentSection = sections.find((s) => s.name === activeSection);
    const sourceIds = currentSection?.source_ids || [];

    const userMsg: EmbedChatMessage = {
      role: "user",
      content: trimmedInput,
      section: activeSection,
    };
    inFlightTurnKeyRef.current = turnKey;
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
      let parsedError: any = null;
      if (!res.ok) {
        try {
          parsedError = text ? JSON.parse(text) : null;
        } catch {
          parsedError = null;
        }
      }

      if (res.ok) {
        const data = JSON.parse(text) as {
          response: string;
          cta?: WidgetChatCta;
          conversation_id?: string;
          chatbot_id?: string;
          lead_saved?: boolean;
          lead_duplicate?: boolean;
          lead_status_line?: string;
          reply_lang?: "fi" | "en";
        };
        const normalizedCta = normalizeWidgetCtaFromApi(data.cta);
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: data.response,
            section: null,
            ...(normalizedCta ? { cta: normalizedCta } : {}),
            conversation_id: data.conversation_id,
            chatbot_id: data.chatbot_id,
            lead_saved: data.lead_saved,
            lead_duplicate: data.lead_duplicate,
            lead_status_line: data.lead_status_line,
            reply_lang: data.reply_lang,
          },
        ]);
      } else {
        const locale = normalizeWidgetLang(widgetLang) || "fi";
        if (process.env.NODE_ENV !== "production" && res.status === 429) {
          console.log(
            "[CHAT_429_DEBUG]",
            JSON.stringify({
              source: parsedError?.source || "route_limit",
              sessionId: latestConversationId,
              widgetId,
              turnHash: turnKey,
              userTurnCount,
              lastUserTextPreview: trimmedInput.slice(0, 160),
              sameTurnAlreadyProcessed: false,
            })
          );
        }
        const devReason =
          process.env.NODE_ENV !== "production"
            ? (parsedError?.reason || parsedError?.error || "").toString().trim()
            : "";
        const parsed429 =
          typeof parsedError?.error === "string" ? parsedError.error.trim() : "";
        const friendly429 =
          parsed429 && !/\b429\b/i.test(parsed429)
            ? parsed429
            : locale === "fi"
            ? "Viestejä tuli nyt vähän liian nopeasti. Kokeile hetken päästä uudelleen."
            : "Messages came in a bit too fast. Please try again in a moment.";
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content:
              res.status === 429
                ? friendly429
                : (
              devReason && res.status === 403
                ? `${strings.sendErrorPrefix} ${res.status} - ${devReason}`
                : `${strings.sendErrorPrefix} ${res.status}`),
            section: null,
          },
        ]);
      }
    } catch (err) {
      console.error(err);
      const locale = normalizeWidgetLang(widgetLang) || "fi";
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content:
            locale === "fi"
              ? "Yhteydessä tuli häiriö. Kokeile hetken päästä uudelleen."
              : "There was a connection issue. Please try again in a moment.",
          section: null,
        },
      ]);
    } finally {
      if (inFlightTurnKeyRef.current === turnKey) {
        inFlightTurnKeyRef.current = null;
      }
      setIsTyping(false);
    }
  };

  /* ======================================================
     SECTIONS
  ====================================================== */

  const handleSectionClick = (sectionName: string) => {
    setActiveSection(sectionName);
    const userMsg: EmbedChatMessage = {
      role: "user",
      content: sectionName,
      section: null,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsTyping(true);

    setTimeout(() => {
      setIsTyping(false);
      const content = strings.sectionAssistantPromptTemplate.replace(
        "{{section}}",
        sectionName
      );
      const aiMsg: EmbedChatMessage = {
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
  const brandingEnabled = normalizeBoolean(
    metadata?.branding_enabled,
    DEFAULT_BRANDING_ENABLED
  );
  const brandingText = sanitizeBrandingText(
    metadata?.branding_text || DEFAULT_BRANDING_TEXT
  );
  const brandingUrl = sanitizeBrandingUrl(
    metadata?.branding_url || DEFAULT_BRANDING_URL
  );
  const brandingOpenInNewTab = normalizeBoolean(
    metadata?.branding_open_in_new_tab,
    DEFAULT_BRANDING_OPEN_IN_NEW_TAB
  );
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.info("[WIDGET FOOTER BRANDING]", {
        widgetId,
        brandingEnabled,
        brandingText,
        brandingUrl,
        brandingOpenInNewTab,
      });
    }
  }, [widgetId, brandingEnabled, brandingText, brandingUrl, brandingOpenInNewTab]);
  const g1 = primary;
  const g2 = lighten(primary, 0.12);
  const botAvatarSrc =
    typeof metadata?.bot_avatar_url === "string" && metadata.bot_avatar_url.trim()
      ? metadata.bot_avatar_url.trim()
      : AVATAR;

  const shadowBrand = `0 14px 28px ${rgba(primary, 0.28)}, 0 8px 20px rgba(0,0,0,.16)`;
  const shadowBrandSoft = `0 10px 22px ${rgba(primary, 0.14)}, 0 6px 14px rgba(15,23,42,.09)`;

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
          background: "linear-gradient(180deg,#ffffff,#f7f8fc)",
          border: "1px solid rgba(15,23,42,.08)",
          boxShadow: "0 6px 12px rgba(15,23,42,.09)",
          aspectRatio: "1 / 1",
        }}
      >
        <img
          src={botAvatarSrc}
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
      className={cn(
        poppins.className,
        "relative flex flex-col w-full h-[100dvh] max-w-full overflow-hidden rounded-none border border-white/70"
      )}
      style={{
        width: "100%",
        maxWidth: "100%",
        overflowX: "hidden",
        touchAction: "pan-y",
        background: `
          radial-gradient(340px 150px at 15% -12%, ${rgba(primary, 0.08)}, transparent 62%),
          linear-gradient(180deg,#f9fafc,#f4f6fa)
        `,
        boxShadow:
          "0 20px 46px rgba(15,23,42,.11), inset 0 1px 0 rgba(255,255,255,.85)",
      }}
    >
      {/* soft inner border glow */}
      <div className="pointer-events-none absolute inset-0 rounded-none border border-white/50" />

      {/* HEADER */}
      <div
        className="relative h-14 min-h-14 shrink-0 z-20 px-4 flex items-center justify-between border-b"
        style={{
          borderColor: "rgba(255,255,255,.75)",
          background:
            "linear-gradient(180deg, rgba(255,255,255,.94), rgba(255,255,255,.80))",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          boxShadow:
            "inset 0 1px 0 rgba(255,255,255,.94), 0 1px 0 rgba(15,23,42,.04)",
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar size={32} withDot />
          <div className="leading-tight min-w-0">
            <h1 className="text-[13px] font-semibold tracking-[-0.01em] text-zinc-900 truncate">
              {strings.chatbotTitle}
            </h1>
            <span className="text-[10.5px] font-medium text-zinc-500">
              {strings.chatbotSubtitle}
            </span>
          </div>
        </div>

        <button
          onClick={toggleOpen}
          className="shrink-0 p-2 rounded-xl transition-all text-zinc-500 hover:text-zinc-800 active:scale-[0.98]"
          aria-label={strings.minimizeAriaLabel}
          style={{
            background: "rgba(255,255,255,.75)",
            border: "1px solid rgba(15,23,42,.06)",
            boxShadow: "0 4px 10px rgba(15,23,42,.06)",
          }}
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      </div>

      {/* MESSAGES */}
      <div
        ref={messagesScrollRef}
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
              : "linear-gradient(180deg, rgba(255,255,255,.96), rgba(255,255,255,.92))";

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
                    "flex gap-3 w-auto max-w-[94%]",
                    isUser ? "flex-row-reverse" : "flex-row"
                  )}
                >
                  {!isUser && (
                    <div className="pt-[3px] shrink-0">
                      <Avatar size={30} withDot />
                    </div>
                  )}

                  <div className="space-y-2 min-w-0 max-w-full">
                    <div
                      className="relative px-4 py-3 text-[13px] leading-[1.55] break-words whitespace-pre-wrap"
                      style={{
                        background: isUser
                          ? `linear-gradient(135deg, ${g1}, ${g2})`
                          : "linear-gradient(180deg, rgba(255,255,255,.96), rgba(255,255,255,.92))",
                        color: isUser ? "#fff" : "#111827",
                        border: isUser
                          ? "1px solid rgba(255,255,255,.18)"
                          : "1px solid rgba(15,23,42,.06)",
                        boxShadow: isUser
                          ? `${shadowBrandSoft}, inset 0 1px 0 rgba(255,255,255,.16)`
                          : "0 8px 18px rgba(15,23,42,.06), inset 0 1px 0 rgba(255,255,255,.92)",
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

                    {!isUser && msg.lead_saved ? (
                      <p
                        className="text-[10px] font-medium px-1"
                        style={{ color: rgba(primary, 0.75) }}
                      >
                        {typeof msg.lead_status_line === "string" &&
                        msg.lead_status_line.trim()
                          ? msg.lead_status_line
                          : msg.lead_duplicate
                            ? strings.leadAlreadySavedHint
                            : strings.leadSavedHint}
                      </p>
                    ) : null}

                    {!isUser && msg.cta && isWidgetCtaHttpUrl(msg.cta.url) ? (
                      <div className="flex w-full min-w-0 max-w-full flex-col items-stretch">
                        <ChatCtaButton
                          cta={msg.cta}
                          brandColor={primary}
                          onAnalyticsClick={() =>
                            trackCtaClick({
                              conversationId: String(msg.conversation_id || ""),
                              chatbotId: String(msg.chatbot_id || ""),
                              cta: msg.cta!,
                            })
                          }
                        />
                      </div>
                    ) : null}

                    {msg.isWelcome && sections.length > 0 && (
                      <div className="flex flex-wrap gap-2.5 pt-1 max-w-full">
                        {sections.map((section) => {
                          const active = activeSection === section.name;
                          return (
                            <button
                              key={section.id}
                              onClick={() => handleSectionClick(section.name)}
                              className="px-3.5 py-1.5 rounded-full text-[11px] font-medium transition-all active:scale-[0.98]"
                              style={{
                                color: "#3f3f46",
                                background: active
                                  ? `linear-gradient(180deg, ${rgba(primary, 0.12)}, ${rgba(
                                      primary,
                                      0.08
                                    )})`
                                  : "linear-gradient(180deg, rgba(255,255,255,.95), rgba(255,255,255,.88))",
                                border: active
                                  ? `1px solid ${rgba(primary, 0.22)}`
                                  : "1px solid rgba(15,23,42,.08)",
                                boxShadow: active
                                  ? `0 8px 14px ${rgba(primary, 0.10)}`
                                  : "0 5px 10px rgba(15,23,42,.04)",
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
                <div className="pt-[3px] shrink-0">
                  <Avatar size={30} withDot />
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
        className="relative shrink-0 z-20 px-3.5 pt-2.5"
        style={{
          paddingBottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
          borderTop: "1px solid rgba(255,255,255,.75)",
          maxWidth: "100%",
          overflowX: "hidden",
          background:
            "linear-gradient(180deg, rgba(255,255,255,.76), rgba(255,255,255,.94))",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
        }}
      >
        <div className="relative w-full max-w-full">
          <div
            className="flex items-end gap-2 rounded-2xl w-full max-w-full p-2 transition-all"
            style={{
              border: "1px solid rgba(15,23,42,.08)",
              background: "linear-gradient(180deg,#ffffff,#fbfcff)",
              boxShadow: input.trim()
                ? `0 0 0 2px ${rgba(primary, 0.11)}, 0 12px 24px rgba(15,23,42,.08), inset 0 1px 0 rgba(255,255,255,.9)`
                : "0 10px 22px rgba(15,23,42,.07), inset 0 1px 0 rgba(255,255,255,.92)",
            }}
          >
            <Textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!activeSection || isTyping}
              placeholder={
                activeSection
                  ? strings.inputPlaceholder
                  : strings.selectSectionPlaceholder
              }
              className={cn(
                "block min-h-[45px] max-h-[140px] flex-1 w-full max-w-full",
                "px-2.5 py-3",
                "text-zinc-900 placeholder:text-zinc-400",
                "bg-transparent border-0 rounded-[18px] resize-none",
                "focus-visible:ring-0 focus-visible:ring-offset-0",
                "disabled:opacity-60 disabled:cursor-not-allowed"
              )}
              style={{
                fontSize: "15px", // iOS zoom fix
                lineHeight: "21px",
                appearance: "none",
                WebkitAppearance: "none",
                overflowX: "hidden",
              }}
            />

            <Button
              size="icon"
              onClick={handleSend}
              aria-label={strings.sendAriaLabel}
              disabled={!activeSection || !input.trim() || isTyping}
              className={cn(
                "h-9 w-9 shrink-0 self-end rounded-full transition-all",
                !activeSection || !input.trim() || isTyping
                  ? "bg-zinc-100 text-zinc-400 cursor-not-allowed"
                  : "text-white hover:scale-[1.03] active:scale-[0.97]"
              )}
              style={
                activeSection && input.trim() && !isTyping
                  ? {
                      background: `linear-gradient(135deg, ${g1}, ${g2})`,
                      color: "white",
                      border: "1px solid rgba(255,255,255,.18)",
                      boxShadow: `0 8px 14px ${rgba(primary, 0.24)}, inset 0 1px 0 rgba(255,255,255,.2)`,
                    }
                  : { border: "1px solid rgba(0,0,0,.04)" }
              }
            >
              <Send className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {brandingEnabled && (
          <div className="mt-2.5 mb-0.5 text-center text-[10px] text-zinc-400/90">
            <a
              href={brandingUrl}
              target={brandingOpenInNewTab ? "_blank" : undefined}
              rel={brandingOpenInNewTab ? "noopener noreferrer" : undefined}
              className="font-medium tracking-[0.01em] hover:text-zinc-500 transition-colors"
            >
              {brandingText || strings.serviceProviderText}
            </a>
          </div>
        )}
      </div>
    </div>
  );
};

export default EmbedPage;
