"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";

function OnboardingContent() {
  const sp = useSearchParams();
  const email = sp.get("email") || "";
  const [status, setStatus] = useState("");

  const complete = async () => {
    setStatus("Finishing…");
    const res = await fetch("/api/onboarding/complete", { method: "POST" });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      setStatus(data?.error || "Error. Please try again.");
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
      <h1 style={{ fontSize: 22, marginBottom: 10 }}>Finalizing sign in</h1>
      <p style={{ color: "#6b7280", marginBottom: 18 }}>
        Email: <strong>{email || "—"}</strong>
      </p>

      <p style={{ color: "#6b7280", marginBottom: 18 }}>
        Fetching organization from database and finalizing session.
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
        Continue to dashboard
      </button>

      {status && (
        <p style={{ marginTop: 14, color: "#6b7280", fontSize: 13 }}>{status}</p>
      )}
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div style={{ color: "white", padding: 24 }}>Loading...</div>}>
      <OnboardingContent />
    </Suspense>
  );
}