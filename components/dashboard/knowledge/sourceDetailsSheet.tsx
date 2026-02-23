import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import React, { useState } from "react";
import { getStatusBadge, getTypeIcon } from "./knowledgeTable";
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
  const [isDeleting, setIsDeleting] = useState(false);

  if (!selectedSource) return null;

  const handleDelete = async () => {
    if (!selectedSource || isDeleting) return;

    const confirmed = window.confirm(
      `Poistetaanko lähde "${selectedSource.name}"?`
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
            `Poisto epäonnistui (${res.status})`
        );
      }

      // ✅ sulje sheet + päivitä parent
      setIsOpen(false);
      onDeleted?.(selectedSource.id);
    } catch (err: any) {
      console.error("Poisto epäonnistui:", err);
      alert(err?.message || "Lähteen poisto epäonnistui.");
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
              {selectedSource.source_url || "Manuaalinen teksti"}
            </SheetDescription>

            <div className="pt-2 flex gap-2">
              {getStatusBadge(selectedSource.status as SourceStatus)}
              <span className="text-xs text-zinc-500 py-1 flex items-center">
                Päivitetty{" "}
                {selectedSource.last_updated &&
                  new Date(selectedSource.last_updated).toLocaleDateString()}
              </span>
            </div>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <div className="space-y-4">
              <h4 className="text-sm font-medium text-zinc-300 uppercase tracking-wide">
                Sisällön esikatselu
              </h4>

              <div className="p-4 rounded-lg border border-white/5 bg-black/40 font-mono text-xs text-zinc-400 h-72 overflow-y-auto leading-relaxed whitespace-pre-wrap">
                {selectedSource.content ||
                  `# ${selectedSource.name}\n\n(No content preview available)`}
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
              {isDeleting ? "Poistetaan..." : "Poista lähde"}
            </Button>
          </SheetFooter>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default SourceDetailsSheet;