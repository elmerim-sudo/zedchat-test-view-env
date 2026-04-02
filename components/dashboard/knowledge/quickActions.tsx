"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import { Button } from "@/components/ui/button";
import { File, FileText, Upload } from "lucide-react";

const QuickActions = ({
  onOpenModal,
}: {
  onOpenModal: (tab: string) => void;
}) => {
  const { dictionary: d } = useDashboardI18n();
  const kb = d.dashboard.knowledgeBase;
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      <Button
        variant="outline"
        className="h-auto py-8 px-6 flex flex-col items-center justify-center gap-4 border-white/5 bg-[#0A0A0E] hover:bg-white/2 hover:border-indigo-500/30 transition-all hover:text-white group whitespace-normal"
        onClick={() => onOpenModal("pdf")}
      >
        <div className="p-3 rounded-full bg-indigo-500/10 border border-indigo-500/20 group-hover:bg-indigo-500/20 transition-colors">
          <FileText className="w-6 h-6 text-indigo-400" />
        </div>
        <div className="space-y-1.5 text-center w-full">
          <span className="text-sm font-medium block whitespace-normal">
            {kb.quickPdfTitle}
          </span>
          <p className="text-xs text-zinc-500 font-normal leading-relaxed whitespace-normal wrap-break-word">
            {kb.quickPdfBody}
          </p>
          <p className="text-[11px] text-indigo-300/80">{kb.quickPdfHint}</p>
        </div>
      </Button>
      <Button
        variant="outline"
        className="h-auto py-8 px-6 flex flex-col items-center justify-center gap-4 border-white/5 bg-[#0A0A0E] hover:bg-white/2 hover:border-emerald-500/30 transition-all hover:text-white group whitespace-normal"
        onClick={() => onOpenModal("upload")}
      >
        <div className="p-3 rounded-full bg-emerald-500/10 border border-emerald-500/20 group-hover:bg-emerald-500/20 transition-colors">
          <Upload className="w-6 h-6 text-emerald-400" />
        </div>
        <div className="space-y-1.5 text-center w-full">
          <span className="text-sm font-medium block whitespace-normal">
            {kb.quickUploadTitle}
          </span>
          <p className="text-xs text-zinc-500 font-normal leading-relaxed whitespace-normal wrap-break-word">
            {kb.quickUploadBody}
          </p>
        </div>
      </Button>

       <Button
                variant="outline"
                className="h-auto py-8 px-6 flex flex-col items-center justify-center gap-4 border-white/5 bg-[#0A0A0E] hover:bg-white/2 hover:border-zinc-500/30 transition-all hover:text-white group whitespace-normal"
                onClick={() => onOpenModal("text")}
            >
                <div className="p-3 rounded-full bg-zinc-500/10 border border-zinc-500/20 group-hover:bg-zinc-500/20 transition-colors">
                    <File className="w-6 h-6 text-zinc-400" />
                </div>
                <div className="space-y-1.5 text-center w-full">
                    <span className="text-sm font-medium block whitespace-normal">{kb.quickManualTitle}</span>
                    <p className="text-xs text-zinc-500 font-normal leading-relaxed whitespace-normal wrap-break-word">
                        {kb.quickManualBody}
                    </p>
                </div>
            </Button>
    </div>
  );
};

export default QuickActions;
