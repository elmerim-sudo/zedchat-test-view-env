"use client";

import { PremiumFeatureOverlay } from "@/modules/billing/ui/components/PremiumFeatureOverlay";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [currentMessages, setCurrentMessages] = useState<Message[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [replyContent, setReplyContent] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [plan, setPlan] = useState<"free" | "pro">("free");
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fetchData = async () => {
      const [convRes, meRes] = await Promise.all([
        fetch("/api/conversations"),
        fetch("/api/me"),
      ]);

      const convData = await convRes.json();
      const meData = await meRes.json();

      setConversations(convData.conversations || []);
      setPlan(meData.plan ?? "free");
      setIsLoadingPlan(false);
    };

    fetchData();
  }, []);

  useEffect(() => {
    if (!selectedId) return;

    const fetchMessages = async () => {
      const res = await fetch(`/api/conversations/${selectedId}/messages`);
      const data = await res.json();
      setCurrentMessages(data.messages || []);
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

  if (isLoadingPlan) return null;

  const content = (
    <div className="h-screen flex overflow-hidden bg-[#050509] text-white">

      {/* LEFT PANEL */}
      <div className="w-96 flex flex-col border-r border-white/5 bg-[#0a0a12]">

        {/* HEADER */}
        <div className="p-5 border-b border-white/5 space-y-4 shrink-0">
          <h1 className="font-semibold text-lg">Postilaatikko</h1>

          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-zinc-500" />
            <Input
              placeholder="Hae keskusteluja..."
              className="pl-10 bg-[#0f0f16] border-white/10 text-sm"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {/* LIST — OWN SCROLL */}
        <div className="flex-1 min-h-0 overflow-y-auto">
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
                          AI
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
                  placeholder="Kirjoita vastauksesi..."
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
            Valitse keskustelu aloittaaksesi
          </div>
        )}
      </div>
    </div>
  );

  return plan !== "pro" ? (
    <PremiumFeatureOverlay>{content}</PremiumFeatureOverlay>
  ) : (
    content
  );
};

export default ConversationPage;