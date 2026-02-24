"use client";

import SectionFormFields from "@/components/dashboard/sections/sectionFormFields";
import SectionsTable from "@/components/dashboard/sections/sectionTable";
import { PremiumFeatureOverlay } from "@/modules/billing/ui/components/PremiumFeatureOverlay";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
  const [plan, setPlan] = useState<"free" | "pro">("free");
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);

  useEffect(() => {
    fetchSections();

    const fetchPlan = async () => {
      const res = await fetch("/api/me");
      const data = await res.json();
      setPlan(data.plan ?? "free");
      setIsLoadingPlan(false);
    };

    fetchPlan();
  }, []);

  const fetchSections = async () => {
    try {
      setIsLoadingSections(true);
      const res = await fetch("/api/section/fetch");
      const data = await res.json();

      const transformedSections: Section[] = data.map((section: any) => ({
        id: section.id,
        name: section.name,
        description: section.description,
        sourceCount: section.source_ids?.length || 0,
        source_ids: section.source_ids || [],
        tone: section.tone,
        scopeLabel: section.allowed_topics || "Yleinen",
        allowed_topics: section.allowed_topics,
        blocked_topics: section.blocked_topics,
        status: section.status,
      }));

      setSections(transformedSections);
    } catch (error) {
      console.error("Osioiden haku epäonnistui:", error);
    } finally {
      setIsLoadingSections(false);
    }
  };

  useEffect(() => {
    const fetchKnowledgeSources = async () => {
      try {
        const res = await fetch("/api/knowledge/fetch");
        const data = await res.json();
        setKnowledgeSources(data.sources || []);
      } catch (error) {
        console.error("Tietolähteiden haku epäonnistui:", error);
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
    if (!formData.name.trim()) return alert("Anna osion nimi!");
    if (!formData.description.trim()) return alert("Anna kuvaus");
    if (selectedSources.length === 0)
      return alert("Valitse vähintään yksi tietolähde");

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
        throw new Error("Osion luonti epäonnistui");

      await fetchSections();
      setIsSheetOpen(false);
    } catch (error) {
      console.error("Osion tallennus epäonnistui:", error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteSection = async () => {
    if (!selectedSection || selectedSection.id === "new") return;

    if (!confirm(`Poista osio "${selectedSection.name}"?`)) return;

    try {
      setIsSaving(true);

      const response = await fetch(`/api/section/delete`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selectedSection.id }),
      });

      if (!response.ok)
        throw new Error("Osion poisto epäonnistui");

      await fetchSections();
      setIsSheetOpen(false);
    } catch (error) {
      console.error("Osion poisto epäonnistui:", error);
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

  if (isLoadingPlan) return null;

  const content = (
    <div className="p-8 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-white">Aiheet</h1>
          <p className="text-zinc-400 mt-1">
            Määritä teemoittain avustajan käyttäytyminen ja sävy.
          </p>
        </div>
        <Button
          onClick={handleCreateSection}
          className="bg-white text-black hover:bg-zinc-200"
        >
          <Plus className="w-4 h-4 mr-2" />
          Luo uusi aihe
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
                    ? "Luo uusi aihe"
                    : "Tarkastele osastoa"}
                </SheetTitle>
                <SheetDescription className="text-zinc-500">
                  {selectedSection.id === "new"
                    ? "Määritä avustajan käyttäytyminen tässä teemassa."
                    : "Tarkista osion asetukset."}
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
                    {isSaving ? "Luodaan..." : "Julkaise aihe"}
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
                    {isSaving ? "Poistetaan..." : "Poista aihe"}
                  </Button>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );

  return plan !== "pro" ? (
    <PremiumFeatureOverlay>{content}</PremiumFeatureOverlay>
  ) : (
    content
  );
};

export default Page;
