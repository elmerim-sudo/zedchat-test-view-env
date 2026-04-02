"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import { PremiumFeatureOverlay } from "@/modules/billing/ui/components/PremiumFeatureOverlay";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isActiveWorkspacePro, type WorkspaceBillingState } from "@/lib/billing-access";
import { logBillingTrace } from "@/lib/billing-trace";
import { safeReadResponseJson } from "@/lib/fetch-json";
import { cn } from "@/lib/utils";
import {
  Loader2,
  MessageSquare,
  Search,
  Send,
  User,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";

interface Conversation {
  id: string;
  user: string;
  lastMessage: string;
  time: string;
}

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

const BRAND = "#7758f6";

const ConversationPage = () => {
  const { dictionary: d } = useDashboardI18n();
  const cv = d.dashboard.conversations;
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [currentMessages, setCurrentMessages] = useState<Message[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [replyContent, setReplyContent] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [billingState, setBillingState] = useState<WorkspaceBillingState>({
    plan: "free",
  });
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const buildErrorSnippet = (parsed: {
      data?: any;
      raw: string;
    }) =>
      String(parsed.data?.error || parsed.data?.message || parsed.raw || "")
        .trim()
        .slice(0, 500);

    const fetchData = async () => {
      try {
        setLoadError(null);
        const endpointConversations = "/api/conversations";
        const endpointMe = "/api/me";
        const [convRes, meRes] = await Promise.all([
          fetch(endpointConversations),
          fetch(endpointMe, { cache: "no-store" }),
        ]);

        const convParsed = await safeReadResponseJson<{ conversations?: Conversation[]; error?: string; message?: string }>(
          convRes,
          endpointConversations
        );
        const meParsed = await safeReadResponseJson<WorkspaceBillingState & { error?: string; message?: string }>(
          meRes,
          endpointMe
        );

        if (!convParsed.ok || !convParsed.data) {
          const snippet = buildErrorSnippet(convParsed);
          console.error("[CONVERSATIONS] Failed to load conversations", {
            endpoint: endpointConversations,
            status: convRes.status,
            statusText: convRes.statusText,
            bodySnippet: snippet,
          });
          setLoadError(
            cv.loadFailedDetail
              .replace("{status}", `${convRes.status} ${convRes.statusText || ""}`.trim())
              .replace("{detail}", snippet || cv.tryAgain)
          );
          setConversations([]);
        } else {
          setConversations(convParsed.data.conversations || []);
        }

        if (!meParsed.ok || !meParsed.data) {
          const snippet = buildErrorSnippet(meParsed);
          console.error("[CONVERSATIONS] Failed to load plan", {
            endpoint: endpointMe,
            status: meRes.status,
            statusText: meRes.statusText,
            bodySnippet: snippet,
          });
        } else {
          const resolvedBilling: WorkspaceBillingState = {
            organization_id: meParsed.data.organization_id ?? null,
            plan: meParsed.data.plan ?? "free",
            subscription_status: meParsed.data.subscription_status ?? null,
            current_period_end: meParsed.data.current_period_end ?? null,
            trial_end: meParsed.data.trial_end ?? null,
            cancel_at_period_end: meParsed.data.cancel_at_period_end ?? false,
            can_use_pro_features:
              typeof meParsed.data.can_use_pro_features === "boolean"
                ? meParsed.data.can_use_pro_features
                : null,
          };
          setBillingState(resolvedBilling);
        }
      } catch (error: any) {
        console.error("[CONVERSATIONS] Unexpected fetch failure", {
          endpoint: "/api/conversations",
          message: String(error?.message || "Unknown error"),
        });
        setLoadError(cv.networkConversations);
      } finally {
        setIsLoadingPlan(false);
      }
    };

    fetchData();
  }, []);

  useEffect(() => {
    if (!selectedId) return;

    const fetchMessages = async () => {
      try {
        setMessagesError(null);
        const endpoint = `/api/conversations/${selectedId}/messages`;
        const res = await fetch(endpoint);
        const parsed = await safeReadResponseJson<{ messages?: Message[]; error?: string; message?: string }>(
          res,
          endpoint
        );
        if (!parsed.ok || !parsed.data) {
          const bodySnippet = String(parsed.data?.error || parsed.data?.message || parsed.raw || "")
            .trim()
            .slice(0, 500);
          console.error("[CONVERSATIONS] Failed to load messages", {
            endpoint,
            status: res.status,
            statusText: res.statusText,
            bodySnippet,
          });
          setMessagesError(
            cv.loadMessagesDetail
              .replace("{status}", `${res.status} ${res.statusText || ""}`.trim())
              .replace("{detail}", bodySnippet || cv.tryAgainShort)
          );
          setCurrentMessages([]);
        } else {
          setCurrentMessages(parsed.data.messages || []);
        }
      } catch (error: any) {
        console.error("[CONVERSATIONS] Unexpected messages fetch failure", {
          endpoint: `/api/conversations/${selectedId}/messages`,
          message: String(error?.message || "Unknown error"),
        });
        setMessagesError(cv.networkMessages);
      }
    };

    fetchMessages();
  }, [selectedId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [currentMessages]);

  const handleSendReply = async () => {
    if (!replyContent.trim() || !selectedId) return;

    setIsSending(true);

    const res = await fetch(`/api/conversations/${selectedId}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: replyContent }),
    });

    if (res.ok) {
      setCurrentMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: replyContent,
          created_at: new Date().toISOString(),
        },
      ]);
      setReplyContent("");
    }

    setIsSending(false);
  };

  const filteredConversations = conversations.filter(
    (c) =>
      c.user.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.lastMessage.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const selectedConv = conversations.find((c) => c.id === selectedId);

  const canUsePro = isActiveWorkspacePro(billingState);
  useEffect(() => {
    logBillingTrace("conversations-overlay", {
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
    <div className="h-screen flex overflow-hidden bg-[#050509] text-white">

      {/* LEFT PANEL */}
      <div className="w-96 flex flex-col border-r border-white/5 bg-[#0a0a12]">

        {/* HEADER */}
        <div className="p-5 border-b border-white/5 space-y-4 shrink-0">
          <h1 className="font-semibold text-lg">{cv.inbox}</h1>

          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-zinc-500" />
            <Input
              placeholder={cv.searchPlaceholder}
              className="pl-10 bg-[#0f0f16] border-white/10 text-sm"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {/* LIST — OWN SCROLL */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {loadError ? (
            <div className="mx-4 mt-4 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              {loadError}
            </div>
          ) : null}
          {filteredConversations.map((conversation) => (
            <button
              key={conversation.id}
              onClick={() => setSelectedId(conversation.id)}
              className={cn(
                "w-full text-left px-5 py-4 border-b border-white/5 transition",
                selectedId === conversation.id
                  ? "bg-white/5"
                  : "hover:bg-white/3"
              )}
            >
              <div className="flex justify-between">
                <span className="text-sm font-medium truncate">
                  {conversation.user}
                </span>
                <span className="text-xs text-zinc-500">
                  {conversation.time}
                </span>
              </div>
              <div className="text-xs text-zinc-500 truncate mt-1">
                {conversation.lastMessage}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* RIGHT PANEL */}
      <div className="flex-1 flex flex-col bg-[#0b0b12] min-h-0">

        {selectedConv ? (
          <>
            {/* MESSAGES — OWN SCROLL */}
            <div className="flex-1 min-h-0 overflow-y-auto p-8">
              <div className="space-y-6 max-w-3xl mx-auto">
                {messagesError ? (
                  <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
                    {messagesError}
                  </div>
                ) : null}
                {currentMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex gap-3",
                      msg.role === "user" && "flex-row-reverse"
                    )}
                  >
                    <div
                      className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                      style={
                        msg.role === "assistant"
                          ? { backgroundColor: BRAND }
                          : {}
                      }
                    >
                      {msg.role === "user" ? (
                        <User className="w-4 h-4 text-zinc-400" />
                      ) : (
                        <span className="text-xs font-bold text-white">
                          {d.common.ai}
                        </span>
                      )}
                    </div>

                    <div className="max-w-[70%]">
                      <div
                        className={cn(
                          "p-4 rounded-2xl text-sm",
                          msg.role === "assistant"
                            ? "bg-[#141420]"
                            : "bg-zinc-800"
                        )}
                      >
                        {msg.content}
                      </div>
                    </div>
                  </div>
                ))}

                <div ref={messagesEndRef} />
              </div>
            </div>

            {/* INPUT — FIXED */}
            <div className="shrink-0 p-6 border-t border-white/5 bg-[#0f0f18]">
              <div className="flex items-center gap-3 bg-[#141420] border border-white/10 rounded-full px-4 py-2">
                <Input
                  value={replyContent}
                  onChange={(e) => setReplyContent(e.target.value)}
                  placeholder={cv.replyPlaceholder}
                  className="border-0 bg-transparent focus-visible:ring-0"
                  disabled={isSending}
                />
                <Button
                  onClick={handleSendReply}
                  disabled={!replyContent.trim() || isSending}
                  className="rounded-full h-9 w-9 p-0 text-white"
                  style={{ backgroundColor: BRAND }}
                >
                  {isSending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-zinc-500">
            <MessageSquare className="w-6 h-6 mr-2 opacity-40" />
            {cv.emptySelect}
          </div>
        )}
      </div>
    </div>
  );

  return !canUsePro ? (
    <PremiumFeatureOverlay
      debugContext={{
        source: "dashboard/conversations",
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

export default ConversationPage;