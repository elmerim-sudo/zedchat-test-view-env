"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";

function OnboardingContent() {
  const sp = useSearchParams();
  const email = sp.get("email") || "";
  const [status, setStatus] = useState("");

  const complete = async () => {
    setStatus("Viimeistellään…");
    const res = await fetch("/api/onboarding/complete", { method: "POST" });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      setStatus(data?.error || "Virhe. Yritä uudelleen.");
      return;
    }

    window.location.assign("/dashboard");
  };

  return (
    <div
      style={{
        maxWidth: 520,
        margin: "80px auto",
        padding: 24,
        border: "1px solid #e5e7eb",
        borderRadius: 12,
        background: "white",
      }}
    >
      <h1 style={{ fontSize: 22, marginBottom: 10 }}>Viimeistellään kirjautuminen</h1>
      <p style={{ color: "#6b7280", marginBottom: 18 }}>
        Sähköposti: <strong>{email || "—"}</strong>
      </p>

      <p style={{ color: "#6b7280", marginBottom: 18 }}>
        Haetaan organisaatio tietokannasta ja viimeistellään istunto.
      </p>

      <button
        type="button"
        onClick={complete}
        style={{
          width: "100%",
          marginTop: 12,
          padding: 12,
          borderRadius: 10,
          border: 0,
          background: "#111827",
          color: "white",
          fontWeight: 900,
          cursor: "pointer",
        }}
      >
        Jatka dashboardiin
      </button>

      {status && (
        <p style={{ marginTop: 14, color: "#6b7280", fontSize: 13 }}>{status}</p>
      )}
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div style={{ color: "white", padding: 24 }}>Ladataan...</div>}>
      <OnboardingContent />
    </Suspense>
  );
}