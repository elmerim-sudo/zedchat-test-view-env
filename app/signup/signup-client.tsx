"use client";

import { AuthLanguageSwitcher } from "@/components/auth/auth-language-switcher";
import type { DashboardLocale } from "@/lib/i18n/config";
import type { DashboardDictionary } from "@/lib/i18n/types";
import { useMemo, useState } from "react";

const BRAND = "#6d5af6";
const LOGO_URL =
  "https://zedchat.fi/wp-content/uploads/2026/01/Zedchat-1-e1771788818686.png";

type SignupClientProps = {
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

export default function SignupClient({ locale, dictionary }: SignupClientProps) {
  const d = dictionary;
  const [email, setEmail] = useState("");
  const [authRequestId, setAuthRequestId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  const emailOk = useMemo(() => {
    const e = email.trim();
    return e.length > 3 && e.includes("@") && e.includes(".");
  }, [email]);

  const showOtp = !!authRequestId;

  const goOAuth = (provider: "google" | "microsoft") => {
    window.location.assign(`/auth/oauth/redirect?provider=${provider}&mode=signup&lang=${locale}`);
  };

  const send = async () => {
    if (isSending) return;
    if (!emailOk) {
      setStatus(d.auth.invalidEmail);
      return;
    }

    setIsSending(true);
    setStatus(d.auth.signupSending);

    try {
      const res = await fetch("/api/auth/passwordless/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          email: email.trim(),
          mode: "signup",
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setStatus(data?.error || `Error sending (${res.status}).`);
        return;
      }

      setAuthRequestId(data?.authRequestId || null);
      setCode("");
      setStatus(d.auth.signupEmailSent);
    } catch (e) {
      console.error(e);
      setStatus(d.auth.signupSendError);
    } finally {
      setIsSending(false);
    }
  };

  const verifyOtp = async () => {
    if (isVerifying) return;
    if (!authRequestId) {
      setStatus(d.auth.sendFirst);
      return;
    }

    const cleaned = code.replace(/\D/g, "").slice(0, 6);
    if (cleaned.length !== 6) {
      setStatus(d.auth.codeSixDigits);
      return;
    }

    setIsVerifying(true);
    setStatus(d.auth.verifying);

    try {
      const res = await fetch("/api/auth/passwordless/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          code: cleaned,
          authRequestId,
          mode: "signup",
          locale,
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setStatus(data?.error || `Verification failed (${res.status}).`);
        return;
      }

      window.location.assign("/dashboard");
    } catch (e) {
      console.error(e);
      setStatus(d.auth.signupVerifyError);
    } finally {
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
        background:
          "radial-gradient(700px 400px at 70% 30%, rgba(0,170,255,.12), transparent 60%), #07080b",
      }}
    >
      <div
        style={{
          width: "min(440px, 92vw)",
          background: "#fff",
          borderRadius: 20,
          padding: 26,
          border: "1px solid rgba(0,0,0,0.08)",
          boxShadow: "0 30px 80px rgba(0,0,0,0.35)",
        }}
      >
        <AuthLanguageSwitcher
          locale={locale}
          path="/signup"
          finnishLabel={d.settings.language.finnish}
          englishLabel={d.settings.language.english}
        />

        <div style={{ display: "flex", justifyContent: "center", marginBottom: 12 }}>
          <img src={LOGO_URL} alt="Zedchat" style={{ height: 36 }} />
        </div>

        <h1
          style={{
            textAlign: "center",
            margin: "0 0 16px",
            fontSize: 18,
            fontWeight: 900,
            color: "#111827",
          }}
        >
          {d.auth.signupTitle}
        </h1>

        <label style={{ fontSize: 12, fontWeight: 800, color: "#111827" }}>{d.common.email}</label>
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={d.auth.emailPlaceholder}
          style={{
            width: "100%",
            height: 44,
            marginTop: 6,
            borderRadius: 12,
            border: "1px solid rgba(0,0,0,.14)",
            padding: "0 12px",
            color: "#111827",
            fontSize: 14,
            outline: "none",
          }}
        />

        <button
          type="button"
          onClick={send}
          disabled={!emailOk || isSending}
          style={{
            width: "100%",
            height: 46,
            marginTop: 12,
            borderRadius: 999,
            border: 0,
            background: `linear-gradient(90deg, ${BRAND}, #5f56ee)`,
            color: "#fff",
            fontWeight: 900,
            cursor: !emailOk || isSending ? "not-allowed" : "pointer",
            opacity: !emailOk || isSending ? 0.7 : 1,
          }}
        >
          {isSending ? d.common.loading : showOtp ? d.auth.sendAgain : d.common.continue}
        </button>

        {showOtp && (
          <div
            style={{
              marginTop: 14,
              padding: 12,
              borderRadius: 14,
              border: `1px solid ${BRAND}33`,
              background: `${BRAND}08`,
            }}
          >
            <label
              style={{
                display: "block",
                fontSize: 12,
                fontWeight: 800,
                color: "#111827",
                marginBottom: 6,
              }}
            >
              {d.auth.verificationCodeLabel}
            </label>

            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder={d.auth.codePlaceholder}
              inputMode="numeric"
              maxLength={6}
              style={{
                width: "100%",
                height: 44,
                borderRadius: 12,
                border: "1px solid rgba(0,0,0,.14)",
                padding: "0 12px",
                color: "#111827",
                fontSize: 18,
                letterSpacing: "0.2em",
                fontWeight: 800,
                outline: "none",
                background: "#fff",
                textAlign: "center",
              }}
            />

            <button
              type="button"
              onClick={verifyOtp}
              disabled={code.replace(/\D/g, "").length !== 6 || isVerifying}
              style={{
                width: "100%",
                height: 44,
                marginTop: 10,
                borderRadius: 999,
                border: 0,
                background: "#111827",
                color: "#fff",
                fontWeight: 900,
                cursor:
                  code.replace(/\D/g, "").length !== 6 || isVerifying ? "not-allowed" : "pointer",
                opacity: code.replace(/\D/g, "").length !== 6 || isVerifying ? 0.7 : 1,
              }}
            >
              {isVerifying ? d.auth.verifying : d.auth.verifyCreateAccount}
            </button>
          </div>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto 1fr",
            alignItems: "center",
            gap: 10,
            margin: "16px 0 12px",
          }}
        >
          <div style={{ height: 1, background: "rgba(0,0,0,.10)" }} />
          <div style={{ fontSize: 12, fontWeight: 800, color: "#6b7280" }}>{d.common.or}</div>
          <div style={{ height: 1, background: "rgba(0,0,0,.10)" }} />
        </div>

        <div style={{ display: "grid", gap: 10 }}>
          <button
            type="button"
            onClick={() => goOAuth("google")}
            style={{
              height: 44,
              borderRadius: 999,
              border: "1px solid rgba(0,0,0,.14)",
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
            {d.auth.signupGoogle}
          </button>

          <button
            type="button"
            onClick={() => goOAuth("microsoft")}
            style={{
              height: 44,
              borderRadius: 999,
              border: "1px solid rgba(0,0,0,.14)",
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
            {d.auth.signupMicrosoft}
          </button>
        </div>

        {status && (
          <div
            style={{
              marginTop: 12,
              padding: "10px 12px",
              borderRadius: 12,
              background: status.toLowerCase().includes("error") ? "#fef2f2" : "#f5f3ff",
              border: status.toLowerCase().includes("error")
                ? "1px solid #fecaca"
                : `1px solid ${BRAND}22`,
              color: status.toLowerCase().includes("error") ? "#991b1b" : "#111827",
              fontSize: 13,
              lineHeight: 1.35,
            }}
          >
            {status}
          </div>
        )}

        <div style={{ marginTop: 14, textAlign: "center", fontSize: 12, color: "#6b7280" }}>
          {d.auth.alreadyHaveAccount}{" "}
          <a
            href={`/login?lang=${locale}`}
            style={{ color: BRAND, fontWeight: 900, textDecoration: "none" }}
          >
            {d.auth.signInLink}
          </a>
        </div>
      </div>
    </div>
  );
}
