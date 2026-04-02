'use client';

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useFileDrop } from "@/hooks/use-file-drop";
import { AlertCircle, FileText, Loader2, Upload } from "lucide-react";
import React, { useState } from "react";

interface AddKnowledgeModalProps {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  defaultTab: string;
  setDefaultTab: (tab: string) => void;
  onImport: (data: any) => Promise<void>;
  isLoading: boolean;
  existingSources: KnowledgeSource[];
}

const AddKnowledgeModal = ({
  isOpen,
  setIsOpen,
  defaultTab,
  setDefaultTab,
  onImport,
  isLoading,
  existingSources,
}: AddKnowledgeModalProps) => {
  const { dictionary: d } = useDashboardI18n();
  const kb = d.dashboard.knowledgeBase;
  const [docsTitle, setDocsTitle] = useState("");
  const [docsContent, setDocsContent] = useState("");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handlePdfSelectedFiles = (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setError(kb.errPdfSize);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError(kb.errPdfOnly);
      return;
    }
    setPdfFile(file);
    setError(null);
  };

  const handleUploadSelectedFiles = (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError(kb.errFileSize);
      return;
    }
    if (file.name.toLowerCase().endsWith(".pdf")) {
      setError(kb.errPdfTab);
      return;
    }
    setUploadedFile(file);
    setError(null);
  };

  const pdfDrop = useFileDrop({
    onFilesSelected: handlePdfSelectedFiles,
    disabled: isLoading || defaultTab !== "pdf",
  });
  const uploadDrop = useFileDrop({
    onFilesSelected: handleUploadSelectedFiles,
    disabled: isLoading || defaultTab !== "upload",
  });

  const handleImportWrapper = async () => {
    setError(null);
    const data: any = { type: defaultTab };

    if (defaultTab === "pdf") {
      if (!pdfFile) {
        setError("Select a PDF file to upload.");
        return;
      }
      data.file = pdfFile;
    } else if (defaultTab === "text") {
      if (!docsTitle.trim()) {
        setError(kb.errTitle);
        return;
      }
      if (!docsContent.trim()) {
        setError(kb.errContent);
        return;
      }
      data.title = docsTitle;
      data.content = docsContent;
      if (process.env.NODE_ENV !== "production") {
        console.info("[KB DEBUG] editor_state", {
          selectedSourceId: null,
          currentEditorValue: docsContent,
          title: docsTitle,
          type: defaultTab,
        });
      }
    } else if (defaultTab === "upload") {
      if (!uploadedFile) {
        setError(kb.errSelectFile);
        return;
      }
      data.file = uploadedFile;
    }

    if (process.env.NODE_ENV !== "production") {
      console.info("[KB DEBUG] save_request", {
        selectedSourceId: null,
        payload: data,
        endpoint: "/api/knowledge/store",
        method: "POST",
      });
    }

    try {
      await onImport(data);
      setDocsTitle("");
      setDocsContent("");
      setUploadedFile(null);
      setPdfFile(null);
      setError(null);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : kb.errSave;
      setError(message);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        if (!open) setError(null);
      }}
    >
      <DialogContent className="sm:max-w-150 bg-[#0E0E12] border-white/10 text-zinc-100 p-0 overflow-hidden gap-0">
        <DialogHeader className="p-6 pb-2">
          <DialogTitle>{kb.modalTitle}</DialogTitle>
          <DialogDescription className="text-zinc-500">
            {kb.modalSubtitle}
          </DialogDescription>
        </DialogHeader>
        <Tabs
          defaultValue="pdf"
          value={defaultTab}
          onValueChange={(value) => {
            setDefaultTab(value);
            setError(null);
          }}
          className="w-full"
        >
          <div className="px-6 border-b border-white/5">
            <TabsList className="bg-transparent h-auto p-0 gap-6">
              <TabsTrigger
                value="pdf"
                className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-indigo-500 rounded-none px-0 py-3 text-xs uppercase tracking-wider text-zinc-500 data-[state=active]:text-white transition-all focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none focus:outline-none ring-0 outline-none border-t-0 border-x-0"
              >
                {kb.tabPdfKnowledge}
              </TabsTrigger>
              <TabsTrigger
                value="text"
                className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-indigo-500 rounded-none px-0 py-3 text-xs uppercase tracking-wider text-zinc-500 data-[state=active]:text-white transition-all focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none focus:outline-none ring-0 outline-none border-t-0 border-x-0"
              >
                {kb.quickManualTitle}
              </TabsTrigger>
              <TabsTrigger
                value="upload"
                className="data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:border-b-2 data-[state=active]:border-indigo-500 rounded-none px-0 py-3 text-xs uppercase tracking-wider text-zinc-500 data-[state=active]:text-white transition-all focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:outline-none focus:outline-none ring-0 outline-none border-t-0 border-x-0"
              >
                {kb.tabFileUpload}
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="p-6 min-h-50 space-y-4">
            {error && (
              <Alert
                variant="destructive"
                className="bg-red-500/10 border-red-500/20 text-red-400 py-2"
              >
                <AlertCircle className="h-4 w-4" />
                <AlertDescription className="ml-2 text-xs">
                  {error}
                </AlertDescription>
              </Alert>
            )}

            <TabsContent
              value="pdf"
              className="mt-0 space-y-4 animate-in fade-in duration-300"
            >
              <div className="p-4 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-200 text-sm flex gap-3">
                <FileText className="w-5 h-5 shrink-0" />
                <div>
                  <p className="font-medium">{kb.modalPdfTrustedTitle}</p>
                  <p className="text-xs text-indigo-300/80 mt-1 leading-relaxed">
                    {kb.pdfTrustedBodyLong}
                  </p>
                </div>
              </div>
              <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-zinc-300">
                <p className="font-medium text-white">{kb.modalBestFor}</p>
                <p className="mt-1">{kb.modalBestForBody}</p>
                <p className="mt-2">
                  <span className="font-medium text-white">{kb.modalRecommended}</span> {kb.modalRecommendedBody}
                </p>
                <p className="mt-1">
                  <span className="font-medium text-white">{kb.modalAvoid}</span> {kb.modalAvoidBody}
                </p>
              </div>
              <input
                type="file"
                id="pdf-file-input"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  handlePdfSelectedFiles(Array.from(e.target.files || []));
                }}
              />
              <div
                className={`border-2 border-dashed rounded-xl h-44 flex flex-col items-center justify-center text-center p-6 transition-colors cursor-pointer ${
                  pdfDrop.isDragActive
                    ? "border-indigo-400/70 bg-indigo-500/10"
                    : "border-white/10 hover:bg-white/2"
                }`}
                onClick={() => {
                  document.getElementById("pdf-file-input")?.click();
                }}
                {...pdfDrop.dropzoneProps}
              >
                <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center mb-4">
                  <FileText className="w-6 h-6 text-indigo-300" />
                </div>
                <p className="text-sm font-medium text-white">
                  {pdfFile
                    ? pdfFile.name
                    : pdfDrop.isDragActive
                    ? "Release to upload PDF"
                    : "Drop PDF here or click to upload"}
                </p>
                <p className="text-xs text-zinc-500 mt-1">PDF (max 20 MB)</p>
              </div>
            </TabsContent>

            <TabsContent
              value="text"
              className="mt-0 space-y-4 animate-in fade-in duration-300"
            >
              <div className="p-4 rounded-lg bg-purple-500/10 border border-purple-500/20 text-purple-200 text-sm flex gap-3">
                <FileText className="w-5 h-5 shrink-0" />
                <div>
                  <p className="font-medium">{kb.manualTextCardTitle}</p>
                  <p className="text-xs text-purple-300/80 mt-1 leading-relaxed">
                    {kb.manualTextCardBody}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <Label>{kb.fieldTitle}</Label>
                <Input
                  placeholder={kb.titlePlaceholder}
                  className="bg-white/5 border-white/10"
                  value={docsTitle}
                  onChange={(e) => setDocsTitle(e.target.value)}
                />
              </div>
              <div className="space-y-3">
                <Label>{kb.fieldContent}</Label>
                <Textarea
                  placeholder={kb.textPastePlaceholder}
                  className="bg-white/5 border-white/10 h-32 resize-none"
                  value={docsContent}
                  onChange={(e) => setDocsContent(e.target.value)}
                />
              </div>
            </TabsContent>

            <TabsContent
              value="upload"
              className="mt-0 space-y-4 animate-in fade-in duration-300"
            >
              <input
                type="file"
                id="csv-file-input"
                accept=".csv,text/csv,.txt,text/plain,.json,application/json"
                className="hidden"
                onChange={(e) => {
                  handleUploadSelectedFiles(Array.from(e.target.files || []));
                }}
              />
              <div
                className={`border-2 border-dashed rounded-xl h-60 flex flex-col items-center justify-center text-center p-6 transition-colors cursor-pointer ${
                  uploadDrop.isDragActive
                    ? "border-emerald-400/70 bg-emerald-500/10"
                    : "border-white/10 hover:bg-white/2"
                }`}
                onClick={() => {
                  document.getElementById("csv-file-input")?.click();
                }}
                {...uploadDrop.dropzoneProps}
              >
                <div className="w-12 h-12 rounded-full bg-zinc-800 flex items-center justify-center mb-4">
                  <Upload className="w-6 h-6 text-zinc-400" />
                </div>
                <p className="text-sm font-medium text-white">
                  {uploadedFile
                    ? uploadedFile.name
                    : uploadDrop.isDragActive
                    ? kb.releaseToUpload
                    : kb.dropFilesOrClick}
                </p>
                <p className="text-xs text-zinc-500 mt-1">{kb.uploadFormatsLine}</p>
              </div>
            </TabsContent>
          </div>

          <div className="p-6 border-t border-white/5 bg-black/20 flex justify-end gap-3">
            <Button
              variant="ghost"
              onClick={() => setIsOpen(false)}
              className="text-zinc-400 hover:text-white hover:bg-white/5"
            >
              {d.common.cancel}
            </Button>
            <Button
              className={`bg-white min-w-27.5 text-black hover:bg-zinc-200 ${
                isLoading ? "opacity-50 cursor-not-allowed" : ""
              }`}
              onClick={handleImportWrapper}
              disabled={isLoading}
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                kb.addSource
              )}
            </Button>
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};

export default AddKnowledgeModal;