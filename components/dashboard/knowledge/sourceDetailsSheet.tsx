"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import React, { useState } from "react";
import { getTypeIcon, KnowledgeStatusBadge } from "./knowledgeTable";
import { Button } from "@/components/ui/button";

interface SourceDetailsSheetProps {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  selectedSource: KnowledgeSource | null;
  onDeleted?: (id: string) => void;
}

const SourceDetailsSheet = ({
  isOpen,
  setIsOpen,
  selectedSource,
  onDeleted,
}: SourceDetailsSheetProps) => {
  const { dictionary: d } = useDashboardI18n();
  const kb = d.dashboard.knowledgeBase;
  const [isDeleting, setIsDeleting] = useState(false);

  if (!selectedSource) return null;

  if (process.env.NODE_ENV !== "production") {
    console.info("[KB DEBUG] preview_render", {
      selectedSourceId: selectedSource.id,
      previewContent: selectedSource.content,
    });
  }

  const handleDelete = async () => {
    if (!selectedSource || isDeleting) return;

    const confirmed = window.confirm(
      kb.confirmDeleteSource.replace("{name}", selectedSource.name)
    );
    if (!confirmed) return;

    try {
      setIsDeleting(true);

      const res = await fetch(`/api/knowledge-sources/${selectedSource.id}`, {
        method: "DELETE",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
        },
      });

      // ✅ lue body turvallisesti (json TAI plain text)
      const text = await res.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        console.error("[DELETE FAILED]", {
          status: res.status,
          body: data || text,
          sourceId: selectedSource.id,
        });

        throw new Error(
          data?.error ||
            data?.message ||
            (typeof text === "string" && text.trim()) ||
            `Delete failed (${res.status})`
        );
      }

      // ✅ sulje sheet + päivitä parent
      setIsOpen(false);
      onDeleted?.(selectedSource.id);
    } catch (err: any) {
      console.error("Delete failed:", err);
      alert(err?.message || kb.deleteFailed);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetContent className="w-full sm:max-w-md border-l border-white/10 bg-[#0A0A0E] p-0 shadow-2xl">
        <div className="h-full flex flex-col">
          <SheetHeader className="p-6 border-b border-white/5">
            <SheetTitle className="text-xl text-white flex items-center gap-2">
              {getTypeIcon(selectedSource.type as SourceType)}
              {selectedSource.name}
            </SheetTitle>

            <SheetDescription className="text-zinc-500">
              {selectedSource.source_url ||
                (selectedSource.type === "pdf" ? kb.trustedPdfDoc : kb.typeText)}
            </SheetDescription>

            <div className="pt-2 flex gap-2">
              <KnowledgeStatusBadge status={selectedSource.status as SourceStatus} />
              <span className="text-xs text-zinc-500 py-1 flex items-center">
                {kb.updated}{" "}
                {selectedSource.last_updated &&
                  new Date(selectedSource.last_updated).toLocaleDateString()}
              </span>
            </div>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <div className="space-y-4">
              <h4 className="text-sm font-medium text-zinc-300 uppercase tracking-wide">
                {kb.contentPreview}
              </h4>

              <div className="p-4 rounded-lg border border-white/5 bg-black/40 font-mono text-xs text-zinc-400 h-72 overflow-y-auto leading-relaxed whitespace-pre-wrap">
                {selectedSource.content ||
                  `# ${selectedSource.name}\n\n${kb.noContentPreview}`}
              </div>
            </div>
          </div>

          <SheetFooter className="p-6 border-t border-white/5 bg-[#050509]">
            <Button
              type="button"
              variant="destructive"
              className="w-full bg-red-500/10 text-red-500 hover:bg-red-500/20 border-red-500/20 border"
              onClick={handleDelete}
              disabled={isDeleting}
            >
              {isDeleting ? d.common.deleting : kb.deleteSource}
            </Button>
          </SheetFooter>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default SourceDetailsSheet;