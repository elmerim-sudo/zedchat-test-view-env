"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import React, { useEffect, useState } from "react";
import { safeReadResponseJson } from "@/lib/fetch-json";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AtSign, Server, Shield, SlidersHorizontal } from "lucide-react";

interface AccountSmtpSettings {
  smtp_enabled: boolean;
  smtp_host: string;
  smtp_port: string;
  smtp_secure: boolean;
  smtp_username: string;
  smtp_from_email: string;
  smtp_from_name: string;
  smtp_reply_to: string;
  smtp_use_custom_sender: boolean;
  has_password: boolean;
}

type SmtpAlert = {
  kind: "success" | "error";
  title: string;
  message: string;
  suggestions?: string[];
  technicalDetails?: string;
  code?: string;
};

const DEFAULT_SMTP_SETTINGS: AccountSmtpSettings = {
  smtp_enabled: false,
  smtp_host: "",
  smtp_port: "587",
  smtp_secure: false,
  smtp_username: "",
  smtp_from_email: "",
  smtp_from_name: "",
  smtp_reply_to: "",
  smtp_use_custom_sender: false,
  has_password: false,
};

export default function GlobalSettingsPage() {
  const { dictionary: d } = useDashboardI18n();
  const gs = d.dashboard.globalSettings;
  const [smtpSettings, setSmtpSettings] =
    useState<AccountSmtpSettings>(DEFAULT_SMTP_SETTINGS);
  const [smtpPassword, setSmtpPassword] = useState("");
  const [showSmtpPassword, setShowSmtpPassword] = useState(false);
  const [loadingSmtp, setLoadingSmtp] = useState(true);
  const [savingSmtp, setSavingSmtp] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpAlert, setSmtpAlert] = useState<SmtpAlert | null>(null);

  const fetchWithTimeout = async (input: RequestInfo | URL, init: RequestInit, timeoutMs = 15000) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
    }
  };

  useEffect(() => {
    const loadSmtpSettings = async () => {
      setLoadingSmtp(true);
      setSmtpAlert(null);
      try {
        const res = await fetch("/api/account/smtp", { cache: "no-store" });
        const parsed = await safeReadResponseJson<AccountSmtpSettings & { error?: string }>(
          res,
          "/api/account/smtp"
        );
        if (parsed.ok && parsed.data) {
          setSmtpSettings({
            smtp_enabled: Boolean(parsed.data.smtp_enabled),
            smtp_host: parsed.data.smtp_host || "",
            smtp_port: parsed.data.smtp_port || "587",
            smtp_secure: Boolean(parsed.data.smtp_secure),
            smtp_username: parsed.data.smtp_username || "",
            smtp_from_email: parsed.data.smtp_from_email || "",
            smtp_from_name: parsed.data.smtp_from_name || "",
            smtp_reply_to: parsed.data.smtp_reply_to || "",
            smtp_use_custom_sender: Boolean(parsed.data.smtp_use_custom_sender),
            has_password: Boolean(parsed.data.has_password),
          });
        } else {
          setSmtpAlert({
            kind: "error",
            title: gs.loadFailedTitle,
            message: gs.loadFailedMessage,
          });
        }
      } finally {
        setLoadingSmtp(false);
      }
    };

    void loadSmtpSettings();
  }, []);

  const handleSaveSmtp = async () => {
    setSavingSmtp(true);
    setSmtpAlert(null);
    try {
      const payload = {
        ...smtpSettings,
        smtp_password: smtpPassword,
      };
      const res = await fetch("/api/account/smtp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const parsed = await safeReadResponseJson<AccountSmtpSettings & { error?: string }>(
        res,
        "/api/account/smtp"
      );
      if (parsed.ok && parsed.data) {
        setSmtpSettings({
          smtp_enabled: Boolean(parsed.data.smtp_enabled),
          smtp_host: parsed.data.smtp_host || "",
          smtp_port: parsed.data.smtp_port || "587",
          smtp_secure: Boolean(parsed.data.smtp_secure),
          smtp_username: parsed.data.smtp_username || "",
          smtp_from_email: parsed.data.smtp_from_email || "",
          smtp_from_name: parsed.data.smtp_from_name || "",
          smtp_reply_to: parsed.data.smtp_reply_to || "",
          smtp_use_custom_sender: Boolean(parsed.data.smtp_use_custom_sender),
          has_password: Boolean(parsed.data.has_password),
        });
        setSmtpPassword("");
        setSmtpAlert({
          kind: "success",
          title: gs.savedTitle,
          message: gs.savedMessage,
        });
      } else {
        setSmtpAlert({
          kind: "error",
          title: gs.saveFailedTitle,
          message: parsed.data?.error || gs.saveFailedMessage,
        });
      }
    } finally {
      setSavingSmtp(false);
    }
  };

  const handleTestSmtp = async () => {
    setTestingSmtp(true);
    setSmtpAlert(null);
    try {
      const res = await fetchWithTimeout("/api/account/smtp/test", { method: "POST" }, 15000);
      const parsed = await safeReadResponseJson<{
        ok?: boolean;
        source?: string;
        message?: string;
        error?: string;
        suggestions?: string[];
        technicalDetails?: string;
        code?: string;
      }>(res, "/api/account/smtp/test");
      if (parsed.ok && parsed.data?.ok) {
        const sourceLabel =
          parsed.data.source === "custom_smtp" ? gs.sourceAccountSmtp : gs.sourceDefault;
        setSmtpAlert({
          kind: "success",
          title: gs.connectionOkTitle,
          message: gs.connectionOkMessage.replace("{source}", sourceLabel),
        });
      } else {
        setSmtpAlert({
          kind: "error",
          title: parsed.data?.error || gs.testFailedTitle,
          message:
            parsed.data?.message || gs.testFailedGeneric,
          suggestions: parsed.data?.suggestions || [],
          technicalDetails: parsed.data?.technicalDetails,
          code: parsed.data?.code,
        });
      }
    } catch (error: unknown) {
      const isAbort = error instanceof DOMException && error.name === "AbortError";
      if (isAbort) {
        setSmtpAlert({
          kind: "error",
          title: gs.timedOutTitle,
          message: gs.timedOutMessage,
          suggestions: [...gs.timeoutSuggestions],
          technicalDetails: "Client-side request timeout after 15000ms.",
          code: "CLIENT_TIMEOUT",
        });
      } else {
        setSmtpAlert({
          kind: "error",
          title: gs.testFailedTitle,
          message: gs.testRequestFailed,
          suggestions: [...gs.testFailedSuggestions],
          technicalDetails: error instanceof Error ? error.message : String(error || d.common.unknownError),
        });
      }
    } finally {
      setTestingSmtp(false);
    }
  };

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-5xl mx-auto animate-in fade-in duration-500">
      <div className="rounded-2xl border border-[#7A5BF8]/25 bg-gradient-to-br from-[#141222] to-[#0f0f18] p-5 md:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold text-white tracking-tight">{gs.pageTitle}</h1>
            <p className="text-sm text-zinc-300 max-w-2xl">
              {gs.pageSubtitle}
            </p>
            <p className="text-xs text-zinc-400">
              {gs.pageNote}
            </p>
          </div>
          <div className="rounded-xl border border-white/15 bg-[#0b0b12]/80 px-4 py-3 min-w-[220px]">
            <p className="text-[11px] uppercase tracking-wide text-zinc-400">{gs.accountWideLabel}</p>
            <p className="mt-1 text-sm font-medium text-white">{gs.oneSmtpProfile}</p>
            <p className="text-xs text-zinc-400 mt-1">{gs.sharedWorkspaces}</p>
          </div>
        </div>
      </div>

      <Card className="border-white/10 bg-[#0B0B12]">
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[#7A5BF8]" />
            <CardTitle className="text-base font-semibold text-white">{gs.sendingBehaviorTitle}</CardTitle>
          </div>
          <CardDescription>
            {gs.sendingBehaviorDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div
            className={`flex items-start justify-between rounded-xl border p-3.5 ${
              smtpSettings.smtp_enabled
                ? "border-[#7A5BF8]/45 bg-[#7A5BF8]/10"
                : "border-white/10 bg-white/[0.02]"
            }`}
          >
            <div className="pr-4">
              <p className="text-sm text-white font-medium">{gs.enableCustomSmtp}</p>
              <p className="text-xs text-zinc-400 mt-1">
                {gs.enableCustomSmtpDesc}
              </p>
            </div>
            <Switch
              checked={smtpSettings.smtp_enabled}
              onCheckedChange={(checked) =>
                setSmtpSettings((prev) => ({ ...prev, smtp_enabled: checked }))
              }
              disabled={loadingSmtp || savingSmtp}
              className="data-[state=checked]:bg-[#7A5BF8]"
            />
          </div>

          <div
            className={`flex items-start justify-between rounded-xl border p-3.5 ${
              smtpSettings.smtp_use_custom_sender
                ? "border-[#7A5BF8]/45 bg-[#7A5BF8]/10"
                : "border-white/10 bg-white/[0.02]"
            }`}
          >
            <div className="pr-4">
              <p className="text-sm text-white font-medium">Use custom sender</p>
              <p className="text-xs text-zinc-400 mt-1">
                Use your own sender identity instead of the platform default.
              </p>
            </div>
            <Switch
              checked={smtpSettings.smtp_use_custom_sender}
              onCheckedChange={(checked) =>
                setSmtpSettings((prev) => ({
                  ...prev,
                  smtp_use_custom_sender: checked,
                }))
              }
              disabled={loadingSmtp || savingSmtp}
              className="data-[state=checked]:bg-[#7A5BF8]"
            />
          </div>
          <div
            className={`flex items-start justify-between rounded-xl border p-3.5 ${
              smtpSettings.smtp_secure
                ? "border-[#7A5BF8]/45 bg-[#7A5BF8]/10"
                : "border-white/10 bg-white/[0.02]"
            }`}
          >
            <div className="pr-4">
              <p className="text-sm text-white font-medium">{gs.useSecureTls}</p>
              <p className="text-xs text-zinc-400 mt-1">
                {gs.useSecureTlsDesc}
              </p>
            </div>
            <Switch
              checked={smtpSettings.smtp_secure}
              onCheckedChange={(checked) =>
                setSmtpSettings((prev) => ({ ...prev, smtp_secure: checked }))
              }
              disabled={loadingSmtp || savingSmtp}
              className="data-[state=checked]:bg-[#7A5BF8]"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="border-white/10 bg-[#0B0B12]">
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[#7A5BF8]" />
            <CardTitle className="text-base font-semibold text-white">{gs.smtpConnectionTitle}</CardTitle>
          </div>
          <CardDescription>
            {gs.smtpConnectionDesc}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-zinc-300">{gs.smtpHost}</Label>
              <Input
                value={smtpSettings.smtp_host}
                onChange={(e) =>
                  setSmtpSettings((prev) => ({ ...prev, smtp_host: e.target.value }))
                }
                placeholder="smtp.example.com"
                className="bg-[#11111A] border-white/10 text-white focus-visible:ring-[#7A5BF8]"
                disabled={loadingSmtp || savingSmtp}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-zinc-300">{gs.smtpPort}</Label>
              <Input
                value={smtpSettings.smtp_port}
                onChange={(e) =>
                  setSmtpSettings((prev) => ({ ...prev, smtp_port: e.target.value }))
                }
                placeholder="587"
                className="bg-[#11111A] border-white/10 text-white focus-visible:ring-[#7A5BF8]"
                disabled={loadingSmtp || savingSmtp}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-zinc-300">{gs.username}</Label>
              <Input
                value={smtpSettings.smtp_username}
                onChange={(e) =>
                  setSmtpSettings((prev) => ({ ...prev, smtp_username: e.target.value }))
                }
                placeholder="smtp-user"
                className="bg-[#11111A] border-white/10 text-white focus-visible:ring-[#7A5BF8]"
                disabled={loadingSmtp || savingSmtp}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-zinc-300">{gs.password}</Label>
              <div className="relative">
                <Input
                  type={showSmtpPassword ? "text" : "password"}
                  value={smtpPassword}
                  onChange={(e) => setSmtpPassword(e.target.value)}
                  placeholder={smtpSettings.has_password ? "••••••••" : gs.passwordPlaceholderNew}
                  className="bg-[#11111A] border-white/10 text-white pr-28 focus-visible:ring-[#7A5BF8]"
                  disabled={loadingSmtp || savingSmtp}
                />
                <button
                  type="button"
                  onClick={() => setShowSmtpPassword((prev) => !prev)}
                  className="absolute inset-y-0 right-0 px-3 text-xs text-zinc-400 hover:text-zinc-200"
                  disabled={loadingSmtp || savingSmtp}
                >
                  {showSmtpPassword ? gs.hide : gs.show}
                </button>
              </div>
              <p className="text-[11px] text-zinc-500">
                {smtpSettings.has_password
                  ? gs.passwordHintStored
                  : gs.passwordHintNew}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-white/10 bg-[#0B0B12]">
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2">
            <AtSign className="h-4 w-4 text-[#7A5BF8]" />
            <CardTitle className="text-base font-semibold text-white">{gs.senderIdentityTitle}</CardTitle>
          </div>
          <CardDescription>
            {gs.senderIdentityDesc}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-zinc-300">{gs.fromEmail}</Label>
              <Input
                value={smtpSettings.smtp_from_email}
                onChange={(e) =>
                  setSmtpSettings((prev) => ({ ...prev, smtp_from_email: e.target.value }))
                }
                placeholder="noreply@example.com"
                className="bg-[#11111A] border-white/10 text-white focus-visible:ring-[#7A5BF8]"
                disabled={loadingSmtp || savingSmtp}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-zinc-300">{gs.fromName}</Label>
              <Input
                value={smtpSettings.smtp_from_name}
                onChange={(e) =>
                  setSmtpSettings((prev) => ({ ...prev, smtp_from_name: e.target.value }))
                }
                placeholder="Your account"
                className="bg-[#11111A] border-white/10 text-white focus-visible:ring-[#7A5BF8]"
                disabled={loadingSmtp || savingSmtp}
              />
            </div>
            <div className="space-y-2">
              <Label className="text-zinc-300">{gs.replyTo}</Label>
              <Input
                value={smtpSettings.smtp_reply_to}
                onChange={(e) =>
                  setSmtpSettings((prev) => ({ ...prev, smtp_reply_to: e.target.value }))
                }
                placeholder="support@example.com"
                className="bg-[#11111A] border-white/10 text-white focus-visible:ring-[#7A5BF8]"
                disabled={loadingSmtp || savingSmtp}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-white/10 bg-[#0B0B12]">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#7A5BF8]" />
            <CardTitle className="text-base font-semibold text-white">{gs.actionsTitle}</CardTitle>
          </div>
          <CardDescription>
            {gs.actionsDesc}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <Button
              type="button"
              onClick={() => void handleSaveSmtp()}
              disabled={loadingSmtp || savingSmtp}
              className="sm:w-auto bg-[#7A5BF8] hover:bg-[#6B4DE7] text-white"
            >
              {savingSmtp ? gs.savingDots : gs.saveGlobalSmtp}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="sm:w-auto border-white/15 bg-transparent text-zinc-300 hover:bg-white/5"
              onClick={() => void handleTestSmtp()}
              disabled={loadingSmtp || savingSmtp || testingSmtp}
            >
              {testingSmtp ? gs.testingDots : gs.testConnection}
            </Button>
          </div>
          <p className="text-xs text-zinc-400">
            {gs.testBeforeSaveHint}
          </p>
          {smtpAlert ? (
            <div
              className={`rounded-lg border px-3 py-3 space-y-2 ${
                smtpAlert.kind === "error"
                  ? "text-red-100 border-red-500/30 bg-red-500/10"
                  : "text-emerald-100 border-emerald-500/30 bg-emerald-500/10"
              }`}
            >
              <p className="text-sm font-semibold">{smtpAlert.title}</p>
              <p className="text-xs">{smtpAlert.message}</p>
              {smtpAlert.suggestions && smtpAlert.suggestions.length > 0 ? (
                <ul className="list-disc pl-4 text-xs space-y-1">
                  {smtpAlert.suggestions.map((suggestion) => (
                    <li key={suggestion}>{suggestion}</li>
                  ))}
                </ul>
              ) : null}
              {smtpAlert.technicalDetails ? (
                <details className="text-xs">
                  <summary className="cursor-pointer text-zinc-300">
                    {gs.technicalDetails}{smtpAlert.code ? ` (${smtpAlert.code})` : ""}
                  </summary>
                  <p className="mt-2 break-words text-zinc-300">{smtpAlert.technicalDetails}</p>
                </details>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
