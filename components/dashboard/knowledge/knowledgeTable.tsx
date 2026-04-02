"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import type { DashboardDictionary } from "@/lib/i18n/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { File, FileText, Filter, Globe, Search, Upload } from "lucide-react";
import React from "react";

interface KnowledgeTableProps {
  sources: KnowledgeSource[];
  onSourceClick: (source: KnowledgeSource) => void;
  isLoading: boolean;
}

export const getTypeIcon = (type: SourceType) => {
  switch (type) {
    case "website":
      return <Globe className="w-4 h-4 text-blue-400" />;
    case "upload":
      return <Upload className="w-4 h-4 text-emerald-400" />;
    case "pdf":
      return <FileText className="w-4 h-4 text-indigo-300" />;
    case "text":
      return <File className="w-4 h-4 text-zinc-400" />;
  }
};

export function KnowledgeStatusBadge({ status }: { status: SourceStatus }) {
  const { dictionary: d } = useDashboardI18n();
  const kb = d.dashboard.knowledgeBase;
  switch (status) {
    case "active":
      return (
        <Badge
          variant="default"
          className="bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 border-emerald-500/20 shadow-none"
        >
          {kb.statusReady}
        </Badge>
      );
    case "training":
      return (
        <Badge
          variant="secondary"
          className="bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 border-amber-500/20 shadow-none"
        >
          {kb.statusProcessing}
        </Badge>
      );
    case "error":
      return (
        <Badge
          variant="destructive"
          className="bg-red-500/10 text-red-500 hover:bg-red-500/20 border-red-500/20 shadow-none"
        >
          {kb.statusError}
        </Badge>
      );
    case "excluded":
      return (
        <Badge
          variant="secondary"
          className="bg-zinc-500/10 text-zinc-500 hover:bg-zinc-500/20 border-zinc-500/20 shadow-none"
        >
          {kb.statusExcluded}
        </Badge>
      );
    default:
      return <Badge variant="outline">{kb.statusUnknown}</Badge>;
  }
}

function sourceTypeLabel(
  type: string,
  kb: DashboardDictionary["dashboard"]["knowledgeBase"]
) {
  switch (type) {
    case "pdf":
      return kb.typePdf;
    case "website":
      return kb.typeWebsite;
    case "upload":
      return kb.typeFile;
    default:
      return kb.typeText;
  }
}

const KnowledgeTable = ({
  sources,
  onSourceClick,
  isLoading,
}: KnowledgeTableProps) => {
  const { dictionary: d } = useDashboardI18n();
  const kb = d.dashboard.knowledgeBase;

  return (
    <Card className="border-white/5 bg-[#0a0a0e]">
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base font-medium text-white">
            {kb.sourcesTitle}
          </CardTitle>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-zinc-500" />
              <Input
                className="pl-9 h-9 w-50 md:w-75 bg-white/2 border-white/10 text-sm"
                placeholder={kb.searchPlaceholder}
              />
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="text-zinc-400 hover:text-white hover:bg-white/5"
            >
              <Filter className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow className="border-white/5 hover:bg-transparent">
              <TableHead className="text-xs uppercase font-medium text-zinc-500">
                {kb.colName}
              </TableHead>
              <TableHead className="text-xs uppercase font-medium text-zinc-500">
                {kb.colType}
              </TableHead>
              <TableHead className="text-xs uppercase font-medium text-zinc-500">
                {kb.colStatus}
              </TableHead>
              <TableHead className="text-xs uppercase font-medium text-zinc-500">
                {kb.colLastUpdated}
              </TableHead>
              <TableHead className="text-xs uppercase font-medium text-zinc-500">
                {kb.colOptions}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i} className="border-white/5">
                  <TableCell className="hover:bg-white/5">
                    <Skeleton className="h-5 w-32 bg-white/5" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-32 bg-white/5" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-32 bg-white/5" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-32 bg-white/5" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-32 bg-white/5" />
                  </TableCell>
                </TableRow>
              ))
            ) : sources.length > 0 ? (
              sources.map((source, index) => (
                <TableRow
                  key={index}
                  className="border-white/5 hover:bg-white/2 cursor-pointer group transition-colors"
                  onClick={() => onSourceClick(source)}
                >
                  {(() => {
                    let meta: any = null;
                    try {
                      meta = source.meta_data ? JSON.parse(source.meta_data) : null;
                    } catch {
                      meta = null;
                    }
                    const pageCount = Number(meta?.page_count || 0);
                    const isTrustedPdf = source.type === "pdf" || Boolean(meta?.trusted_document);
                    return (
                  <TableCell className="font-medium text-zinc-200 group-hover:text-white">
                    <div className="flex items-center gap-3">
                      {getTypeIcon(source.type as SourceType)}
                      <div className="flex flex-col">
                        <span>{source.name}</span>
                        {isTrustedPdf ? (
                          <span className="text-[11px] text-indigo-300 font-normal">
                            {kb.trustedPdfLine}
                            {pageCount > 0 ? ` • ${pageCount} ${kb.pagesSuffix}` : ""}
                          </span>
                        ) : null}
                        {source.source_url && (
                          <span className="text-xs text-zinc-500 font-normal">
                            {source.source_url}
                          </span>
                        )}
                      </div>
                    </div>
                  </TableCell>
                    );
                  })()}
                  <TableCell className="capitalize text-zinc-400">
                    {sourceTypeLabel(source.type, kb)}
                  </TableCell>
                  <TableCell className="capitalize text-zinc-400">
                    <KnowledgeStatusBadge status={source.status as SourceStatus} />
                  </TableCell>
                  <TableCell className="capitalize text-zinc-400">
                    {source.last_updated &&
                      new Date(source.last_updated).toLocaleDateString("fi-FI")}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 text-zinc-400 hover:text-white hover:bg-white/2"
                    >
                      {d.common.view}
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="h-32 text-center text-zinc-500"
                >
                  {kb.emptyState}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
};

export default KnowledgeTable;
