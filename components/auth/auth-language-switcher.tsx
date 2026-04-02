"use client";

import { LOCALE_COOKIE, type DashboardLocale } from "@/lib/i18n/config";
import type { CSSProperties } from "react";

type AuthLanguageSwitcherProps = {
  locale: DashboardLocale;
  path: "/login" | "/signup";
  finnishLabel: string;
  englishLabel: string;
};

function setLocaleCookie(locale: DashboardLocale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`;
}

export function AuthLanguageSwitcher({
  locale,
  path,
  finnishLabel,
  englishLabel,
}: AuthLanguageSwitcherProps) {
  const baseButtonStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 32,
    padding: "6px 10px",
    borderRadius: 999,
    border: "1px solid rgba(0,0,0,0.14)",
    fontSize: 12,
    fontWeight: 800,
    textDecoration: "none",
    lineHeight: 1,
    transition: "all 120ms ease",
  };

  const activeStyle: CSSProperties = {
    background: "#111827",
    borderColor: "#111827",
    color: "#ffffff",
  };

  const inactiveStyle: CSSProperties = {
    background: "#ffffff",
    borderColor: "rgba(0,0,0,0.14)",
    color: "#111827",
  };

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        gap: 8,
        marginBottom: 14,
        flexWrap: "wrap",
      }}
    >
      <a
        href={`${path}?lang=fi`}
        onClick={() => setLocaleCookie("fi")}
        style={{
          ...baseButtonStyle,
          ...(locale === "fi" ? activeStyle : inactiveStyle),
        }}
      >
        {finnishLabel}
      </a>
      <a
        href={`${path}?lang=en`}
        onClick={() => setLocaleCookie("en")}
        style={{
          ...baseButtonStyle,
          ...(locale === "en" ? activeStyle : inactiveStyle),
        }}
      >
        {englishLabel}
      </a>
    </div>
  );
}
