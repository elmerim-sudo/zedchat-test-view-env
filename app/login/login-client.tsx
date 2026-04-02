"use client";

import { AuthLanguageSwitcher } from "@/components/auth/auth-language-switcher";
import type { DashboardLocale } from "@/lib/i18n/config";
import type { DashboardDictionary } from "@/lib/i18n/types";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";

const BRAND = "#6d5af6";
const LOGO_URL =
  "https://zedchat.fi/wp-content/uploads/2026/01/Zedchat-1-e1771788818686.png";

type LoginClientProps = {
  locale: DashboardLocale;
  dictionary: DashboardDictionary;
};

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.72 1.22 9.23 3.23l6.9-6.9C35.92 2.34 30.36 0 24 0 14.62 0 6.52 5.38 2.57 13.22l8.05 6.25C12.5 13.36 17.77 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.1 24.55c0-1.64-.15-3.21-.43-4.73H24v9.01h12.42c-.54 2.91-2.18 5.37-4.65 7.02l7.2 5.56c4.22-3.9 6.68-9.64 6.68-16.86z"
      />
      <path
        fill="#FBBC05"
        d="M10.62 28.07c-.5-1.49-.79-3.08-.79-4.72s.29-3.23.79-4.72l-8.05-6.25A23.91 23.91 0 0 0 0 23.35c0 3.86.92 7.5 2.57 10.72l8.05-6z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.36 0 11.72-2.1 15.63-5.72l-7.2-5.56c-2 1.35-4.56 2.14-8.43 2.14-6.23 0-11.5-3.86-13.38-9.27l-8.05 6.25C6.52 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="2" width="9" height="9" fill="#F25022" />
      <rect x="13" y="2" width="9" height="9" fill="#7FBA00" />
      <rect x="2" y="13" width="9" height="9" fill="#00A4EF" />
      <rect x="13" y="13" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

function Notice({
  tone,
  children,
}: {
  tone: "info" | "success" | "error";
  children: ReactNode;
}) {
  const styles =
    tone === "success"
      ? {
          bg: `${BRAND}10`,
          border: `${BRAND}40`,
          text: "#111827",
          dot: BRAND,
        }
      : tone === "error"
      ? { bg: "#ef444410", border: "#ef444440", text: "#111827", dot: "#ef4444" }
      : { bg: "#11182708", border: "#1118271a", text: "#111827", dot: "#111827" };

  return (
    <div
      style={{
        marginTop: 12,
        padding: "10px 12px",
        borderRadius: 12,
        background: styles.bg,
        border: `1px solid ${styles.border}`,
        display: "flex",
        gap: 10,
        alignItems: "flex-start",
        color: styles.text,
      }}
    >
      <span
        style={{
          width: 10,
          height: 10,
          borderRadius: 999,
          background: styles.dot,
          marginTop: 4,
          flex: "0 0 auto",
        }}
      />
      <div style={{ fontSize: 13, lineHeight: 1.35 }}>{children}</div>
    </div>
  );
}

export default function LoginClient({ locale, dictionary }: LoginClientProps) {
  const d = dictionary;
  const [email, setEmail] = useState("");
  const [authRequestId, setAuthRequestId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<string>("");
  const [statusTone, setStatusTone] = useState<"info" | "success" | "error">("info");
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  const goOAuth = (provider: "google" | "microsoft") => {
    window.location.assign(`/auth/oauth/redirect?provider=${provider}&lang=${locale}`);
  };

  const emailOk = useMemo(() => {
    const e = email.trim();
    return e.length > 3 && e.includes("@") && e.includes(".");
  }, [email]);

  const showOtp = useMemo(() => !!authRequestId, [authRequestId]);

  const send = async () => {
    if (isSending) return;
    if (!emailOk) {
      setStatusTone("error");
      setStatus(d.auth.invalidEmail);
      return;
    }

    setIsSending(true);
    setStatusTone("info");
    setStatus(d.auth.sending);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch("/api/auth/passwordless/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
        cache: "no-store",
        signal: controller.signal,
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setStatusTone("error");
        setStatus(data?.error || `Error sending (${res.status}).`);
        return;
      }

      setAuthRequestId(data?.authRequestId || null);
      setCode("");

      setStatusTone("success");
      setStatus(d.auth.checkEmail);
    } catch (e: any) {
      setStatusTone("error");
      if (e?.name === "AbortError") {
        setStatus(d.auth.sendTimeout);
      } else {
        setStatus(d.auth.sendError);
        console.error(e);
      }
    } finally {
      clearTimeout(timer);
      setIsSending(false);
    }
  };

  const verifyOtp = async () => {
    if (isVerifying) return;

    const clean = code.replace(/\D/g, "").slice(0, 6);
    if (!clean) {
      setStatusTone("error");
      setStatus(d.auth.enterCode);
      return;
    }
    if (clean.length < 6) {
      setStatusTone("error");
      setStatus(d.auth.codeSixDigits);
      return;
    }
    if (!authRequestId) {
      setStatusTone("error");
      setStatus(d.auth.sendFirst);
      return;
    }

    setIsVerifying(true);
    setStatusTone("info");
    setStatus(d.auth.verifySending);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch("/api/auth/passwordless/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: clean, authRequestId, locale }),
        cache: "no-store",
        signal: controller.signal,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setStatusTone("error");
        setStatus(data?.error || `Code is invalid or expired (${res.status}).`);
        return;
      }

      window.location.assign("/dashboard");
    } catch (e: any) {
      setStatusTone("error");
      if (e?.name === "AbortError") {
        setStatus(d.auth.verifyTimeout);
      } else {
        setStatus(d.auth.verifyError);
        console.error(e);
      }
    } finally {
      clearTimeout(timer);
      setIsVerifying(false);
    }
  };

  return (
    <div
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: 20,
        background: "transparent",
      }}
    >
      <div
        style={{
          width: "min(420px, 92vw)",
          background: "#fff",
          border: "1px solid rgba(0,0,0,0.06)",
          borderRadius: 18,
          padding: 26,
          boxShadow: "0 30px 80px rgba(0,0,0,0.35)",
        }}
      >
        <AuthLanguageSwitcher
          locale={locale}
          path="/login"
          finnishLabel={d.settings.language.finnish}
          englishLabel={d.settings.language.english}
        />

        <div style={{ display: "flex", justifyContent: "center" }}>
          <img
            src={LOGO_URL}
            alt="Zedchat"
            draggable={false}
            style={{ height: 34, width: "auto", marginBottom: 14 }}
          />
        </div>

        <h1
          style={{
            textAlign: "center",
            fontSize: 18,
            fontWeight: 900,
            color: "#111827",
            marginBottom: 16,
          }}
        >
          {d.auth.signInTitle}
        </h1>

        <label
          style={{
            display: "block",
            fontSize: 12,
            fontWeight: 800,
            color: "#111827",
            marginBottom: 6,
          }}
        >
          {d.common.email}
        </label>

        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={d.auth.emailPlaceholder}
          style={{
            width: "100%",
            height: 42,
            padding: "0 12px",
            borderRadius: 12,
            border: "1px solid rgba(0,0,0,0.14)",
            outline: "none",
            fontSize: 14,
            color: "#111827",
            background: "#fff",
          }}
        />

        <button
          type="button"
          onClick={send}
          disabled={!emailOk || isSending}
          style={{
            width: "100%",
            height: 44,
            marginTop: 12,
            borderRadius: 999,
            border: "none",
            background: BRAND,
            color: "#fff",
            fontWeight: 900,
            cursor: !emailOk || isSending ? "not-allowed" : "pointer",
            opacity: !emailOk || isSending ? 0.7 : 1,
            boxShadow: `0 12px 26px ${BRAND}33`,
          }}
        >
          {isSending ? d.common.loading : showOtp ? d.auth.sendAgain : d.common.continue}
        </button>

        {showOtp && (
          <div
            style={{
              marginTop: 14,
              padding: 14,
              borderRadius: 16,
              border: "1px solid rgba(0,0,0,0.08)",
              background: "linear-gradient(180deg, rgba(109,90,246,0.06), #ffffff)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                marginBottom: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 12, fontWeight: 900, color: "#111827" }}>
                  {d.auth.oneTimeCode}
                </div>
                <div style={{ fontSize: 12, color: "#6b7280" }}>{d.auth.codeHint}</div>
              </div>

              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 999,
                  background: `${BRAND}14`,
                  border: `1px solid ${BRAND}33`,
                  display: "grid",
                  placeItems: "center",
                  color: BRAND,
                  fontWeight: 900,
                }}
                aria-hidden="true"
              >
                ✓
              </div>
            </div>

            <input
              value={code}
              onChange={(e) => {
                const clean = e.target.value.replace(/\D/g, "").slice(0, 6);
                setCode(clean);
              }}
              placeholder={d.auth.codePlaceholder}
              inputMode="numeric"
              autoComplete="one-time-code"
              style={{
                width: "100%",
                height: 46,
                padding: "0 14px",
                borderRadius: 14,
                border: "1px solid rgba(0,0,0,0.14)",
                outline: "none",
                fontSize: 18,
                letterSpacing: "0.24em",
                fontWeight: 900,
                textAlign: "center",
                color: "#111827",
                background: "#fff",
              }}
            />

            <button
              type="button"
              onClick={verifyOtp}
              disabled={code.length !== 6 || isVerifying}
              style={{
                width: "100%",
                height: 44,
                marginTop: 10,
                borderRadius: 999,
                border: "none",
                background: "#111827",
                color: "#fff",
                fontWeight: 900,
                cursor: code.length !== 6 || isVerifying ? "not-allowed" : "pointer",
                opacity: code.length !== 6 || isVerifying ? 0.7 : 1,
              }}
            >
              {isVerifying ? d.auth.verifying : d.auth.verify}
            </button>
          </div>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto 1fr",
            gap: 12,
            alignItems: "center",
            margin: "16px 0 14px",
          }}
        >
          <div style={{ height: 1, background: "rgba(0,0,0,0.10)" }} />
          <div style={{ fontSize: 12, color: "#6b7280", fontWeight: 900 }}>{d.common.or}</div>
          <div style={{ height: 1, background: "rgba(0,0,0,0.10)" }} />
        </div>

        <div style={{ display: "grid", gap: 10 }}>
          <button
            type="button"
            onClick={() => goOAuth("google")}
            style={{
              height: 44,
              borderRadius: 999,
              border: "1px solid rgba(0,0,0,0.14)",
              background: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              fontWeight: 900,
              color: "#111827",
              cursor: "pointer",
            }}
          >
            <GoogleIcon />
            {d.auth.continueGoogle}
          </button>

          <button
            type="button"
            onClick={() => goOAuth("microsoft")}
            style={{
              height: 44,
              borderRadius: 999,
              border: "1px solid rgba(0,0,0,0.14)",
              background: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              fontWeight: 900,
              color: "#111827",
              cursor: "pointer",
            }}
          >
            <MicrosoftIcon />
            {d.auth.continueMicrosoft}
          </button>
        </div>

        {status && (
          <Notice
            tone={
              statusTone === "success"
                ? "success"
                : statusTone === "error"
                ? "error"
                : "info"
            }
          >
            {status}
          </Notice>
        )}
      </div>
    </div>
  );
}
