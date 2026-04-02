"use client";

import { useState } from "react";

export type WidgetChatCta = {
  type: "lead" | "product" | "booking";
  label: string;
  url: string;
  variant?: "primary" | "secondary";
};

export interface ChatCtaButtonProps {
  cta: WidgetChatCta;
  /** Same source as the rest of the widget (e.g. normalized `metadata.color`). */
  brandColor: string;
  onAnalyticsClick?: () => void;
}

export function isWidgetCtaHttpUrl(url: string) {
  return /^https?:\/\//i.test(String(url || "").trim());
}

/** Normalize API payload so message state always has a consistent CTA shape. */
export function normalizeWidgetCtaFromApi(
  raw: unknown
): WidgetChatCta | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const type = o.type;
  if (type !== "lead" && type !== "product" && type !== "booking") return undefined;
  const url = String(o.url || "").trim();
  if (!isWidgetCtaHttpUrl(url)) return undefined;
  let label = String(o.label || "").trim();
  if (!label) {
    label =
      type === "booking" ? "Book now" : type === "lead" ? "Continue" : "View product";
  }
  const variant = o.variant === "secondary" ? "secondary" : "primary";
  return { type, label, url, variant };
}

export function ChatCtaButton({ cta, brandColor, onAnalyticsClick }: ChatCtaButtonProps) {
  const href = String(cta.url || "").trim();
  if (!isWidgetCtaHttpUrl(href)) return null;

  const isPrimary = (cta.variant ?? "primary") === "primary";
  const [hover, setHover] = useState(false);
  const [focusRing, setFocusRing] = useState(false);

  const icon = {
    product: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z" />
        <line x1="3" y1="6" x2="21" y2="6" />
        <path d="M16 10a4 4 0 01-8 0" />
      </svg>
    ),
    booking: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
      </svg>
    ),
    lead: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
        <polyline points="22,6 12,13 2,6" />
      </svg>
    ),
  }[cta.type];

  const arrow = (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );

  const shadowParts: string[] = [];
  if (focusRing) {
    shadowParts.push(`0 0 0 2px #fff`, `0 0 0 4px ${brandColor}`);
  }
  if (isPrimary) {
    shadowParts.unshift(
      hover ? `0 4px 14px ${brandColor}60` : `0 2px 8px ${brandColor}40`
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${cta.label} (opens in a new tab)`}
      className="max-w-full min-w-0 rounded-xl outline-none"
      onClick={() => {
        onAnalyticsClick?.();
      }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) setFocusRing(true);
      }}
      onBlur={() => setFocusRing(false)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        marginTop: "6px",
        padding: isPrimary ? "8px 16px" : "7px 15px",
        background: isPrimary
          ? brandColor
          : hover
            ? `${brandColor}12`
            : "transparent",
        color: isPrimary ? "#ffffff" : brandColor,
        border: isPrimary ? "none" : `1.5px solid ${brandColor}`,
        borderRadius: "12px",
        fontSize: "13px",
        fontWeight: 600,
        lineHeight: 1.25,
        textDecoration: "none",
        cursor: "pointer",
        transition:
          "background 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease, border-color 0.2s ease",
        boxShadow: shadowParts.length > 0 ? shadowParts.join(", ") : "none",
        maxWidth: "100%",
        transform: hover ? "translateY(-1px)" : "translateY(0)",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      {icon}
      <span
        style={{
          overflow: "hidden",
          textOverflow: "ellipsis",
          minWidth: 0,
        }}
      >
        {cta.label}
      </span>
      {arrow}
    </a>
  );
}
