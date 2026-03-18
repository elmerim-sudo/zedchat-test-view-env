"use client";

import ApperanceConfig from "@/components/dashboard/chatbot/apperanceConfig";
import ChatSimulator from "@/components/dashboard/chatbot/chatSimulator";
import EmbedCodeConfig from "@/components/dashboard/chatbot/embedCodeConfig";
import { PremiumFeatureOverlay } from "@/modules/billing/ui/components/PremiumFeatureOverlay";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import React, { useEffect, useRef, useState } from "react";

interface ChatBotMetadata {
  id: string;
  user_email: string;
  color: string;
  welcome_message: string;
  created_at: string;
  source_ids: string[];
  language?: "fi" | "en" | string;
}

const ChatbotPage = () => {
  const [metadata, setMetadata] = useState<ChatBotMetadata | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [plan, setPlan] = useState<"free" | "pro">("free");
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);

  const [messages, setMessages] = useState<any[]>([]);
  const [input, setInput] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);

  const [primaryColor, setPrimaryColor] = useState("#4f46e5");
  const [welcomeMessage, setWelcomeMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [widgetLanguage, setWidgetLanguage] = useState<"fi" | "en">("fi");
  const [isSavingLanguage, setIsSavingLanguage] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [metaRes, sectionsRes, meRes] = await Promise.all([
          fetch("/api/chatbot/metadata/fetch"),
          fetch("/api/section/fetch"),
          fetch("/api/me"),
        ]);

        const metaData = await metaRes.json();
        const meData = await meRes.json();

        setPlan(meData.plan ?? "free");
        setMetadata(metaData);
        setWidgetLanguage((metaData.language || "fi") as "fi" | "en");

        if (metaData) {
          setPrimaryColor(metaData.color || "#4f46e5");
          setWelcomeMessage(
            metaData.welcome_message || "Hei! Miten voin auttaa?"
          );
          setMessages([
            {
              role: "assistant",
              content:
                metaData.welcome_message || "Hei! Miten voin auttaa?",
              isWelcome: true,
              section: null,
            },
          ]);
        }

        if (sectionsRes.ok) {
          const sectionsData = await sectionsRes.json();
          setSections(sectionsData || []);
        }
      } catch (error) {
        console.error("Error fetching data:", error);
      } finally {
        setLoading(false);
        setIsLoadingPlan(false);
      }
    };

    fetchData();
  }, []);

  useEffect(() => {
    if (scrollViewportRef.current) {
      scrollViewportRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isTyping]);

  const handleSend = async () => {
    if (!input.trim()) return;

    const currentSection = sections.find((s) => s.name === activeSection);
    const sourceIds = currentSection?.source_ids || [];

    const userMsg = { role: "user", content: input, section: activeSection };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsTyping(true);

    const res = await fetch("/api/chat/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [...messages, userMsg],
        knowledge_source_ids: sourceIds,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: data.response, section: null },
      ]);
    }

    setIsTyping(false);
  };

  const handleKeyDown = async (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSectionClick = async (sectionName: string) => {
    setActiveSection(sectionName);

    const userMsg = { role: "user", content: sectionName, section: null };
    setMessages((prev) => [...prev, userMsg]);
    setIsTyping(true);

    setTimeout(() => {
      setIsTyping(false);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Kysy rohkeasti mitä tahansa aiheeseen "${sectionName}" liittyvää.`,
          section: sectionName,
        },
      ]);
    }, 800);
  };

  const handleReset = () => {
    setActiveSection(null);
    setMessages([
      {
        role: "assistant",
        content: welcomeMessage,
        isWelcome: true,
        section: null,
      },
    ]);
  };

  const handleSave = async () => {
    setIsSaving(true);

    try {
      const res = await fetch("/api/chatbot/metadata/update", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          color: primaryColor,
          welcome_message: welcomeMessage,
        }),
      });

      if (res.ok) {
        const updated = await res.json();
        setMetadata(updated);
      }
    } catch (error) {
      console.error("Failed to save:", error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveWidgetLanguage = async () => {
    if (!metadata?.id) return;
    setIsSavingLanguage(true);

    try {
      const res = await fetch(`/api/widgets/${metadata.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: widgetLanguage }),
      });

      if (!res.ok) {
        console.error("Failed to save widget language:", await res.text());
        return;
      }

      const updated = await res.json();
      setMetadata((prev) =>
        prev ? { ...prev, language: updated.language || widgetLanguage } : prev
      );
    } catch (error) {
      console.error("Failed to save widget language:", error);
    } finally {
      setIsSavingLanguage(false);
    }
  };

  const hasChanges = metadata
    ? primaryColor !== (metadata.color || "#4f46e5") ||
      welcomeMessage !==
        (metadata.welcome_message || "Hei! Miten voin auttaa?")
    : false;

  if (loading || isLoadingPlan) {
    return (
      <div className="p-8 text-zinc-500">
        Ladataan chatbotin asetuksia...
      </div>
    );
  }

  const content = (
    <div className="p-6 md:p-8 space-y-8 max-w-[1600px] mx-auto animate-in fade-in duration-500 h-[calc(100vh-64px)] overflow-hidden flex flex-col">
      <div className="flex justify-between items-center shrink-0">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight">
            Chatbot-testialue
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Testaa assistenttiasi, muokkaa ulkoasua ja ota se käyttöön.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 h-full min-h-0">
        <div className="lg:col-span-7 flex flex-col h-full min-h-0 space-y-4">
          <ChatSimulator
            messages={messages}
            primaryColor={primaryColor}
            sections={sections}
            input={input}
            setInput={setInput}
            handleSend={handleSend}
            handleKeyDown={handleKeyDown}
            handleSectionClick={handleSectionClick}
            activeSection={activeSection}
            isTyping={isTyping}
            handleReset={handleReset}
            scrollRef={scrollViewportRef}
          />
        </div>

        <div className="lg:col-span-5 h-full min-h-0 overflow-hidden flex flex-col">
          <ScrollArea className="h-full pr-4">
            <div className="space-y-6 pb-8">
              <ApperanceConfig
                primaryColor={primaryColor}
                setPrimaryColor={setPrimaryColor}
                welcomeMessage={welcomeMessage}
                setWelcomeMessage={setWelcomeMessage}
                handleSave={handleSave}
                isSaving={isSaving}
                hasChanges={hasChanges}
              />
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-medium text-white">Widget language</h3>
                    <p className="text-xs text-zinc-400 mt-1">
                      Valitse kieli upotukselle ja chatin UI-teksteille.
                    </p>
                  </div>
                </div>

                <select
                  value={widgetLanguage}
                  onChange={(e) =>
                    setWidgetLanguage(e.target.value as "fi" | "en")
                  }
                  className="w-full rounded-md border border-white/10 bg-[#0A0A0E] px-3 py-2 text-sm text-white"
                  disabled={!metadata}
                >
                  <option value="fi">Suomi</option>
                  <option value="en">English</option>
                </select>

                <Button
                  onClick={handleSaveWidgetLanguage}
                  disabled={!metadata || isSavingLanguage}
                  className="w-full"
                >
                  {isSavingLanguage ? "Tallennetaan..." : "Tallenna kieli"}
                </Button>
              </div>
              <EmbedCodeConfig
                chatbotId={metadata?.id}
                widgetLanguage={widgetLanguage}
              />
            </div>
          </ScrollArea>
        </div>
      </div>
    </div>
  );

  return plan !== "pro" ? (
    <PremiumFeatureOverlay>{content}</PremiumFeatureOverlay>
  ) : (
    content
  );
};

export default ChatbotPage;
