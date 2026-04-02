"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import { Button } from "@/components/ui/button";
import { AlertCircle, Check, Code, Copy } from "lucide-react";
import React, { useState } from "react";

const EmbedCodeConfig = ({
  chatbotId,
  widgetLanguage,
}: {
  chatbotId: string | undefined;
  widgetLanguage?: string;
}) => {
  const { dictionary: d } = useDashboardI18n();
  const c = d.dashboard.chatbot;
  const [copied, setCopied] = useState(false);
  const lang = widgetLanguage || "fi";
  const embedId = chatbotId || "";
  const baseUrl =
    process.env.NEXT_PUBLIC_WEBSITE_URI ||
    (typeof window !== "undefined" ? window.location.origin : null) ||
    "https://zedchat.fi";

  const embedSnippet = `<script src="${baseUrl}/widget.js" data-id="${embedId}" data-lang="${lang}" defer></script>`;

  const handleCopyCode = () => {
    if (!embedId) return;
    setCopied(true);
    navigator.clipboard.writeText(embedSnippet);
    setTimeout(() => setCopied(false), 2000);
  };

  const placeholderId = c.widgetIdPlaceholder;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Code className="w-4 h-4 text-zinc-500" />
          <p className="text-xs font-medium text-zinc-300 uppercase tracking-wide">{c.embedCode}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-8 border-white/15 bg-transparent text-zinc-200 hover:bg-white/5 disabled:opacity-50"
          onClick={handleCopyCode}
          disabled={!embedId}
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 mr-1.5" />
              {d.common.copied}
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 mr-1.5" />
              {d.common.copy}
            </>
          )}
        </Button>
      </div>

      <div className="bg-[#050509] border border-white/10 rounded-lg px-3 py-2.5 overflow-hidden">
        <code className="text-[11px] text-zinc-300 font-mono block overflow-x-auto whitespace-pre">
          {`<script src="${baseUrl}/widget.js" \n  data-id="${embedId || placeholderId}" \n  data-lang="${lang}" \n  defer>\n</script>`}
        </code>
      </div>
      <div className="flex items-start gap-2 text-xs text-amber-400/90 bg-amber-500/5 p-2 rounded-md border border-amber-500/15">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{c.pasteHeadHint}</span>
      </div>
    </div>
  );
};

export default EmbedCodeConfig;
