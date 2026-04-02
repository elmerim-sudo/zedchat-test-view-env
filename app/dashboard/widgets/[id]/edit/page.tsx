"use client";

import { Button } from "@/components/ui/button";
import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";

type WidgetLang = "fi" | "en" | "fr" | "sv" | "de" | "es" | "pt";

const SUPPORTED_WIDGET_LANGS: WidgetLang[] = ["fi", "en", "fr", "sv", "de", "es", "pt"];

function toWidgetLang(value: string | null | undefined): WidgetLang {
  const normalized = String(value || "").trim().toLowerCase() as WidgetLang;
  return SUPPORTED_WIDGET_LANGS.includes(normalized) ? normalized : "fi";
}

export default function WidgetEditPage() {
  const params = useParams();
  const id = params?.id as string | undefined;

  const [language, setLanguage] = useState<WidgetLang>("fi");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!id) return;

    const load = async () => {
      try {
        const res = await fetch(`/api/widgets/${id}`);
        if (!res.ok) return;
        const data = await res.json();
        const next = toWidgetLang(data.language || "fi");
        setLanguage(next);
      } catch (e) {
        console.error(e);
      }
    };

    load();
  }, [id]);

  const handleSave = async () => {
    if (!id) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/widgets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language }),
      });

      if (!res.ok) {
        console.error("Failed to save language:", await res.text());
        return;
      }
      await res.json();
    } catch (e) {
      console.error(e);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="p-6 space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-white">Widget language</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Choose language for the embed texts.
        </p>
      </div>

      <div className="space-y-3 max-w-sm">
        <select
          value={language}
          onChange={(e) => setLanguage(toWidgetLang(e.target.value))}
          className="w-full rounded-md border border-white/10 bg-[#0A0A0E] px-3 py-2 text-sm text-white"
        >
          <option value="fi">Finnish</option>
          <option value="en">English</option>
          <option value="fr">French</option>
          <option value="sv">Swedish</option>
          <option value="de">German</option>
          <option value="es">Spanish</option>
          <option value="pt">Portuguese</option>
        </select>

        <Button onClick={handleSave} disabled={!id || isSaving} className="w-full">
          {isSaving ? "Saving..." : "Save"}
        </Button>
      </div>
    </div>
  );
}

