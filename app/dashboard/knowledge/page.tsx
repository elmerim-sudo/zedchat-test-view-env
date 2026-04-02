"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import AddKnowledgeModal from "@/components/dashboard/knowledge/addKnowledgeModal";
import KnowledgeTable from "@/components/dashboard/knowledge/knowledgeTable";
import QuickActions from "@/components/dashboard/knowledge/quickActions";
import SourceDetailsSheet from "@/components/dashboard/knowledge/sourceDetailsSheet";
import { PremiumFeatureOverlay } from "@/modules/billing/ui/components/PremiumFeatureOverlay";
import { Button } from "@/components/ui/button";
import { isActiveWorkspacePro, type WorkspaceBillingState } from "@/lib/billing-access";
import { logBillingTrace } from "@/lib/billing-trace";
import { safeReadResponseJson } from "@/lib/fetch-json";
import { Plus } from "lucide-react";
import React, { useEffect, useState } from "react";

const Page = () => {
  const { dictionary: d } = useDashboardI18n();
  const kb = d.dashboard.knowledgeBase;
  const [defaultTab, setDefaultTab] = useState("pdf");
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [knowledgeStoringLoader, setKnowledgeStoringLoader] = useState(false);
  const [knowledgeSourcesLoader, setKnowledgeSourcesLoader] = useState(true);
  const [knowledgeSources, setKnowledgeSources] = useState<KnowledgeSource[]>(
    []
  );
  const [selectedSource, setSelectedSource] =
    useState<KnowledgeSource | null>(null);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [billingState, setBillingState] = useState<WorkspaceBillingState>({
    plan: "free",
  });
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);
  const [knowledgeLoadError, setKnowledgeLoadError] = useState<string | null>(null);

  const openModal = (tab: string) => {
    setDefaultTab(tab);
    setIsAddOpen(true);
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [knowledgeRes, meRes] = await Promise.all([
          fetch("/api/knowledge/fetch"),
          fetch("/api/me", { cache: "no-store" }),
        ]);

        const knowledgeParsed = await safeReadResponseJson<{
          sources?: KnowledgeSource[];
          error?: string;
          message?: string;
        }>(knowledgeRes, "/api/knowledge/fetch");
        const meParsed = await safeReadResponseJson<WorkspaceBillingState>(meRes, "/api/me");

        setKnowledgeSources(knowledgeParsed.data?.sources || []);
        setKnowledgeSourcesLoader(false);
        const resolvedBilling: WorkspaceBillingState = {
          organization_id: meParsed.data?.organization_id ?? null,
          plan: meParsed.data?.plan ?? "free",
          subscription_status: meParsed.data?.subscription_status ?? null,
          current_period_end: meParsed.data?.current_period_end ?? null,
          trial_end: meParsed.data?.trial_end ?? null,
          cancel_at_period_end: meParsed.data?.cancel_at_period_end ?? false,
          can_use_pro_features:
            typeof meParsed.data?.can_use_pro_features === "boolean"
              ? meParsed.data.can_use_pro_features
              : null,
        };
        setBillingState(resolvedBilling);
        setIsLoadingPlan(false);

        if (!knowledgeParsed.ok || !knowledgeParsed.data) {
          const message =
            knowledgeParsed.data?.message ||
            knowledgeParsed.data?.error ||
            kb.fetchFailed;
          setKnowledgeLoadError(message);
          if (process.env.NODE_ENV !== "production") {
            console.error("[KNOWLEDGE] Failed to load knowledge", {
              endpoint: "/api/knowledge/fetch",
              status: knowledgeRes.status,
              statusText: knowledgeRes.statusText,
              bodySnippet: knowledgeParsed.raw.slice(0, 500),
              message,
              reason: knowledgeParsed.reason,
            });
          }
        } else {
          setKnowledgeLoadError(null);
        }

        if ((!meParsed.ok || !meParsed.data) && process.env.NODE_ENV !== "production") {
          console.error("[KNOWLEDGE] Failed to load plan", {
            endpoint: "/api/me",
            status: meRes.status,
            statusText: meRes.statusText,
            bodySnippet: meParsed.raw.slice(0, 500),
            reason: meParsed.reason,
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error || "Unknown error");
        setKnowledgeLoadError(message);
        setKnowledgeSources([]);
        setKnowledgeSourcesLoader(false);
        setIsLoadingPlan(false);
        if (process.env.NODE_ENV !== "production") {
          console.error("[KNOWLEDGE] Failed to load knowledge", {
            endpoint: "/api/knowledge/fetch",
            status: null,
            statusText: null,
            bodySnippet: "",
            message,
          });
        }
      }
    };

    fetchData();
  }, []);

  const handleImportSource = async (data: any) => {
    setKnowledgeStoringLoader(true);

    const endpoint = "/api/knowledge/store";

    try {
      let response: Response;

      if ((data.type === "upload" || data.type === "pdf") && data.file) {
        const formData = new FormData();
        formData.append("type", data.type);
        formData.append("file", data.file);

        if (process.env.NODE_ENV !== "production") {
          console.info("[KB DEBUG] save_request", {
            selectedSourceId: null,
            payload: {
              type: data.type,
              fileName: data.file?.name,
              fileSize: data.file?.size,
            },
            endpoint,
            method: "POST",
          });
        }
        response = await fetch(endpoint, {
          method: "POST",
          body: formData,
        });
      } else {
        if (process.env.NODE_ENV !== "production") {
          console.info("[KB DEBUG] save_request", {
            selectedSourceId: null,
            payload: data,
            endpoint,
            method: "POST",
          });
        }
        response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
      }

      type StoreErrPayload = {
        error?: string;
        message?: string;
        details?: string;
        code?: string;
      };

      const parsed = await safeReadResponseJson<StoreErrPayload>(
        response,
        endpoint
      );

      if (!response.ok) {
        const payload = parsed.data;
        const primary =
          (payload && typeof payload.error === "string" && payload.error) ||
          (payload && typeof payload.message === "string" && payload.message) ||
          `Saving failed (${response.status})`;

        if (process.env.NODE_ENV !== "production") {
          console.error("[KNOWLEDGE] Store request failed", {
            endpoint,
            status: response.status,
            statusText: response.statusText,
            reason: parsed.reason,
            responseBody: parsed.raw.slice(0, 2000),
            code: payload?.code,
          });
        }

        const detailSuffix =
          process.env.NODE_ENV !== "production" &&
          payload &&
          typeof payload.details === "string" &&
          payload.details.trim()
            ? ` (${payload.details})`
            : "";

        throw new Error(`${primary}${detailSuffix}`);
      }

      const res = await fetch("/api/knowledge/fetch");
      const newData = await res.json();
      if (process.env.NODE_ENV !== "production") {
        console.info("[KB DEBUG] source_list", {
          sourceIds: (newData.sources || []).map((s: KnowledgeSource) => s.id),
          names: (newData.sources || []).map((s: KnowledgeSource) => s.name),
          contentPreview: (newData.sources || []).map((s: KnowledgeSource) => ({
            id: s.id,
            preview: String(s.content || "").slice(0, 120),
          })),
        });
      }
      setKnowledgeSources(newData.sources);
      setIsAddOpen(false);
    } catch (error) {
      if (process.env.NODE_ENV !== "production") {
        console.error("[KNOWLEDGE] handleImportSource", error);
      }
      throw error;
    } finally {
      setKnowledgeStoringLoader(false);
    }
  };

  const handleSourceClick = (source: KnowledgeSource) => {
    if (process.env.NODE_ENV !== "production") {
      console.info("[KB DEBUG] preview_render", {
        selectedSourceId: source.id,
        previewContent: source.content,
      });
    }
    setSelectedSource(source);
    setIsSheetOpen(true);
  };

  const canUsePro = isActiveWorkspacePro(billingState);
  useEffect(() => {
    logBillingTrace("knowledge-overlay", {
      activeOrganizationIdUI: billingState.organization_id ?? null,
      checkoutOrganizationId: null,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: billingState.organization_id ?? null,
      apiWorkspacesActiveOrganizationId: null,
      can_use_pro_features: billingState.can_use_pro_features ?? null,
      canUsePro,
    });
  }, [
    billingState.organization_id,
    billingState.can_use_pro_features,
    canUsePro,
  ]);

  if (isLoadingPlan) {
    return null;
  }

  const content = (
    <div className="p-6 md:p-8 space-y-8 max-w-7xl mx-auto animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">
            {kb.pageTitle}
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            {kb.pageSubtitle}
          </p>
          {knowledgeLoadError ? (
            <p className="text-sm text-red-300 mt-2">
              {kb.loadFailedPrefix} {knowledgeLoadError}
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <Button
            onClick={() => openModal("pdf")}
            className="bg-white text-black hover:bg-zinc-200"
          >
            <Plus className="w-4 h-4 mr-2" />
            {kb.addKnowledge}
          </Button>
        </div>
      </div>

      <QuickActions onOpenModal={openModal} />

      <KnowledgeTable
        sources={knowledgeSources}
        onSourceClick={handleSourceClick}
        isLoading={knowledgeSourcesLoader}
      />

      <AddKnowledgeModal
        isOpen={isAddOpen}
        setIsOpen={setIsAddOpen}
        defaultTab={defaultTab}
        setDefaultTab={setDefaultTab}
        onImport={handleImportSource}
        isLoading={knowledgeStoringLoader}
        existingSources={knowledgeSources}
      />

      <SourceDetailsSheet
        isOpen={isSheetOpen}
        setIsOpen={setIsSheetOpen}
        selectedSource={selectedSource}
      />
    </div>
  );

  return !canUsePro ? (
    <PremiumFeatureOverlay
      debugContext={{
        source: "dashboard/knowledge",
        billingFromParent: billingState,
        canUseProFromParent: canUsePro,
      }}
    >
      {content}
    </PremiumFeatureOverlay>
  ) : (
    content
  );
};

export default Page;
