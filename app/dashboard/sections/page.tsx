"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import SectionFormFields from "@/components/dashboard/sections/sectionFormFields";
import SectionsTable from "@/components/dashboard/sections/sectionTable";
import { PremiumFeatureOverlay } from "@/modules/billing/ui/components/PremiumFeatureOverlay";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { isActiveWorkspacePro, type WorkspaceBillingState } from "@/lib/billing-access";
import { logBillingTrace } from "@/lib/billing-trace";
import { safeReadResponseJson } from "@/lib/fetch-json";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Plus } from "lucide-react";
import React, { useEffect, useState } from "react";

interface KnowledgeSource {
  id: string;
  name: string;
  type: string;
  status: string;
}

const INITIAL_FORM_DATA: SectionFormData = {
  name: "",
  description: "",
  tone: "neutral",
  allowedTopics: "",
  blockedTopics: "",
  fallbackBehavior: "escalate",
};

const Page = () => {
  const { dictionary: d } = useDashboardI18n();
  const tp = d.dashboard.topics;
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [selectedSection, setSelectedSection] = useState<Section | null>(null);
  const [knowledgeSources, setKnowledgeSources] = useState<KnowledgeSource[]>(
    []
  );
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [isLoadingSources, setIsLoadingSources] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [sections, setSections] = useState<Section[]>([]);
  const [isLoadingSections, setIsLoadingSections] = useState(true);
  const [formData, setFormData] = useState<SectionFormData>(INITIAL_FORM_DATA);
  const [billingState, setBillingState] = useState<WorkspaceBillingState>({
    plan: "free",
  });
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);

  useEffect(() => {
    fetchSections();

    const fetchPlan = async () => {
      const res = await fetch("/api/me", { cache: "no-store" });
      const parsed = await safeReadResponseJson<WorkspaceBillingState>(
        res,
        "/api/me"
      );
      const resolvedBilling: WorkspaceBillingState = {
        organization_id: parsed.data?.organization_id ?? null,
        plan: parsed.data?.plan ?? "free",
        subscription_status: parsed.data?.subscription_status ?? null,
        current_period_end: parsed.data?.current_period_end ?? null,
        trial_end: parsed.data?.trial_end ?? null,
        cancel_at_period_end: parsed.data?.cancel_at_period_end ?? false,
        can_use_pro_features:
          typeof parsed.data?.can_use_pro_features === "boolean"
            ? parsed.data.can_use_pro_features
            : null,
      };
      setBillingState(resolvedBilling);
      setIsLoadingPlan(false);
      if ((!parsed.ok || !parsed.data) && process.env.NODE_ENV !== "production") {
        console.error("[SECTIONS] Failed to load plan", {
          endpoint: "/api/me",
          status: parsed.status,
          raw: parsed.raw.slice(0, 500),
        });
      }
    };

    fetchPlan();
  }, []);

  const fetchSections = async () => {
    try {
      setIsLoadingSections(true);
      const res = await fetch("/api/section/fetch");
      const parsed = await safeReadResponseJson<any[]>(
        res,
        "/api/section/fetch"
      );
      const data = parsed.data || [];
      if ((!parsed.ok || !parsed.data) && process.env.NODE_ENV !== "production") {
        console.error("[SECTIONS] Failed to load sections", {
          endpoint: "/api/section/fetch",
          status: parsed.status,
          raw: parsed.raw.slice(0, 500),
        });
      }

      const transformedSections: Section[] = data.map((section: any) => ({
        id: section.id,
        name: section.name,
        description: section.description,
        sourceCount: section.source_ids?.length || 0,
        source_ids: section.source_ids || [],
        tone: section.tone,
        scopeLabel: section.allowed_topics || tp.scopeGeneral,
        allowed_topics: section.allowed_topics,
        blocked_topics: section.blocked_topics,
        status: section.status,
      }));

      setSections(transformedSections);
    } catch (error) {
      console.error("Failed to fetch sections:", error);
    } finally {
      setIsLoadingSections(false);
    }
  };

  useEffect(() => {
    const fetchKnowledgeSources = async () => {
      try {
        const res = await fetch("/api/knowledge/fetch");
        const parsed = await safeReadResponseJson<{ sources?: KnowledgeSource[] }>(
          res,
          "/api/knowledge/fetch"
        );
        setKnowledgeSources(parsed.data?.sources || []);
        if ((!parsed.ok || !parsed.data) && process.env.NODE_ENV !== "production") {
          console.error("[SECTIONS] Failed to load knowledge sources", {
            endpoint: "/api/knowledge/fetch",
            status: parsed.status,
            raw: parsed.raw.slice(0, 500),
          });
        }
      } catch (error) {
        console.error("Failed to fetch knowledge sources:", error);
      } finally {
        setIsLoadingSources(false);
      }
    };
    fetchKnowledgeSources();
  }, []);

  const handleCreateSection = () => {
    setSelectedSection({
      id: "new",
      name: "",
      description: "",
      sourceCount: 0,
      tone: "neutral",
      scopeLabel: "",
      status: "draft",
    });
    setSelectedSources([]);
    setFormData(INITIAL_FORM_DATA);
    setIsSheetOpen(true);
  };

  const handleSaveSection = async () => {
    if (!formData.name.trim()) return alert(tp.alertName);
    if (!formData.description.trim()) return alert(tp.alertDescription);
    if (selectedSources.length === 0)
      return alert(tp.alertSources);

    setIsSaving(true);

    try {
      const response = await fetch("/api/section/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formData,
          sourceIds: selectedSources,
          status: "active",
        }),
      });

      if (!response.ok)
        throw new Error("Failed to create section");

      await fetchSections();
      setIsSheetOpen(false);
    } catch (error) {
      console.error("Failed to save section:", error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteSection = async () => {
    if (!selectedSection || selectedSection.id === "new") return;

    if (!confirm(`Delete section "${selectedSection.name}"?`)) return;

    try {
      setIsSaving(true);

      const response = await fetch(`/api/section/delete`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selectedSection.id }),
      });

      if (!response.ok)
        throw new Error("Failed to delete section");

      await fetchSections();
      setIsSheetOpen(false);
    } catch (error) {
      console.error("Failed to delete section:", error);
    } finally {
      setIsSaving(false);
    }
  };

  const handlePreviewSection = (section: Section) => {
    setSelectedSection(section);
    setFormData({
      name: section.name,
      description: section.description,
      tone: section.tone,
      allowedTopics: section.allowed_topics || "",
      blockedTopics: section.blocked_topics || "",
      fallbackBehavior: "escalate",
    });
    setSelectedSources(section.source_ids || []);
    setIsSheetOpen(true);
  };

  const canUsePro = isActiveWorkspacePro(billingState);
  useEffect(() => {
    logBillingTrace("sections-overlay", {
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

  if (isLoadingPlan) return null;

  const content = (
    <div className="p-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-white">{tp.pageTitle}</h1>
          <p className="text-zinc-400 mt-1">
            {tp.pageSubtitle}
          </p>
        </div>
        <Button
          onClick={handleCreateSection}
          className="bg-white text-black hover:bg-zinc-200"
        >
          <Plus className="w-4 h-4 mr-2" />
          {tp.createTopic}
        </Button>
      </div>

      <Card className="border-white/5 bg-[#0A0A0E]">
        <CardContent className="p-0">
          <SectionsTable
            sections={sections}
            isLoading={isLoadingSections}
            onPreview={handlePreviewSection}
            onCreateSection={handleCreateSection}
          />
        </CardContent>
      </Card>

      <Sheet open={isSheetOpen} onOpenChange={setIsSheetOpen}>
        <SheetContent className="w-full sm:max-w-lg border-l border-white/10 bg-[#0A0A0E] p-0 flex flex-col h-full">
          {selectedSection && (
            <>
              <SheetHeader className="p-6 border-b border-white/5">
                <SheetTitle className="text-xl text-white">
                  {selectedSection.id === "new"
                    ? tp.sheetCreateTitle
                    : tp.sheetViewTitle}
                </SheetTitle>
                <SheetDescription className="text-zinc-500">
                  {selectedSection.id === "new"
                    ? tp.sheetCreateDesc
                    : tp.sheetViewDesc}
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 overflow-y-auto px-6 space-y-8">
                <SectionFormFields
                  formData={formData}
                  setFormData={setFormData}
                  selectedSources={selectedSources}
                  setSelectedSources={setSelectedSources}
                  knowledgeSources={knowledgeSources}
                  isLoadingSources={isLoadingSources}
                  isDisabled={selectedSection.id !== "new"}
                />
              </div>

              {selectedSection.id === "new" && (
                <div className="p-6 border-t border-white/5">
                  <Button
                    className="w-full bg-white text-black hover:bg-zinc-200"
                    onClick={handleSaveSection}
                    disabled={isSaving}
                  >
                    {isSaving ? tp.creating : tp.publishTopic}
                  </Button>
                </div>
              )}

              {selectedSection.id !== "new" && (
                <div className="p-6 bg-red-500/5 border-t border-red-500/10">
                  <Button
                    variant="destructive"
                    size="sm"
                    className="w-full"
                    onClick={handleDeleteSection}
                    disabled={isSaving}
                  >
                    {isSaving ? tp.deleting : tp.deleteTopic}
                  </Button>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );

  return !canUsePro ? (
    <PremiumFeatureOverlay
      debugContext={{
        source: "dashboard/sections",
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
