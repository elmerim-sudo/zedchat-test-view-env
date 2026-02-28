"use client";

import { cn } from "@/lib/utils";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  Globe,
  Loader2,
  MoreHorizontal,
  Plus,
  Upload,
} from "lucide-react";
import Link from "next/link";
import React, { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { useRouter } from "next/navigation";

const DashboardOverView = () => {
  const [data, setData] = useState<any>(null);
  const [copied, setCopied] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [origin, setOrigin] = useState("");
  const [plan, setPlan] = useState<"free" | "pro">("free");
  const [isUpgrading, setIsUpgrading] = useState(false);
  const router = useRouter();

  useEffect(() => {
    setOrigin(window.location.origin);

    Promise.all([fetch("/api/overview"), fetch("/api/me")])
      .then(async ([overviewRes, meRes]) => {
        const overviewData = await overviewRes.json();
        const meData = await meRes.json();

        setData(overviewData);
        setPlan(meData.plan ?? "free");
        setIsLoading(false);
      })
      .catch((error) => {
        console.log(error);
        setIsLoading(false);
      });
  }, []);

  const handleCopy = () => {
    const code = `<script src="${origin}/widget.js" data-id="${data?.botId}"></script>`;
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // ✅ Stripe Checkout avaus (parempi virheenkäsittely)
  const handleUpgrade = async () => {
    if (isUpgrading) return;

    try {
      setIsUpgrading(true);

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
      });

      const payload = await res.json().catch(() => null);

      if (!res.ok) {
        console.error("[UPGRADE ERROR] /api/stripe/checkout failed", {
          status: res.status,
          payload,
        });

        alert(
          payload?.message
            ? `${payload?.error || "Virhe"}: ${payload.message}`
            : payload?.error || `Stripe checkout failed (${res.status})`
        );
        return;
      }

      if (!payload?.url || typeof payload.url !== "string") {
        console.error("[UPGRADE ERROR] Missing checkout URL", payload);
        alert("Maksusivun URL puuttuu palvelimen vastauksesta.");
        return;
      }

      window.location.assign(payload.url);
    } catch (err) {
      console.error("[UPGRADE ERROR] Checkout request crashed:", err);
      alert("Maksusivun avaus epäonnistui. Katso console ja Vercel logs.");
    } finally {
      setIsUpgrading(false);
    }
  };

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center text-zinc-500 h-96">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!data) return null;

  const { knowledge, sections, chats, counts } = data;

  const setupSteps = [
    { label: "Lisää sivusto", complete: true, href: "#" },
    {
      label: "Lisää tietoa tietopankkiin",
      complete: counts.knowledge > 0,
      href: "/dashboard/knowledge",
    },
    {
      label: "Aseta aiheet",
      complete: counts.sections > 0,
      href: "/dashboard/sections",
    },
    {
      label: "Asenna widget",
      complete: counts.conversations > 0,
      href: "#widget",
    },
  ];

  return (
    <div className="p-6 md:p-8 space-y-8 max-w-7xl mx-auto animate-in fade-in duration-500">
      {/* ================= ASENNUS STEPS ================= */}
      <section className="space-y-4">
        <h3 className="text-lg font-medium text-white">
          Asennuksen eteneminen
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {setupSteps.map((step, i) => (
            <Link key={i} href={step.href} className="block group">
              <Card
                className={cn(
                  "border-white/5 bg-white/2 hover:bg-white/4 transition-colors",
                  step.complete
                    ? "opacity-60"
                    : "border-indigo-500/30 bg-indigo-500/5 hover:bg-indigo-500/10"
                )}
              >
                <CardContent className="p-4 flex items-center justify-between">
                  <span
                    className={cn(
                      "text-sm font-medium",
                      step.complete ? "text-zinc-500" : "text-white"
                    )}
                  >
                    {step.label}
                  </span>

                  {step.complete ? (
                    <Check className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <ArrowUpRight className="w-4 h-4 text-indigo-400 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                  )}
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      {/* ================= MAIN GRID ================= */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* LEFT SIDE */}
        <div className="lg:col-span-2 space-y-8">
          {/* TIETOPANKKI */}
          <Card className="border-white/5 bg-[#0A0A0E]">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-base font-medium text-white">
                Tietopankki
              </CardTitle>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs border-white/10 bg-transparent text-zinc-400 hover:text-white hover:bg-white/12"
                asChild
              >
                <Link href="/dashboard/knowledge">Hallitse lähteitä</Link>
              </Button>
            </CardHeader>

            <CardContent className="grid grid-cols-3 gap-4">
              <div className="p-3 rounded-lg bg-white/2 border border-white/5">
                <div className="flex items-center gap-2 mb-1">
                  <Globe className="w-4 h-4 text-blue-400" />
                  <span className="text-xs text-zinc-500 font-medium">
                    Sivut
                  </span>
                </div>
                <span className="text-2xl font-semibold text-white">
                  {knowledge.website || 0}
                </span>
              </div>

              <div className="p-3 rounded-lg bg-white/2 border border-white/5">
                <div className="flex items-center gap-2 mb-1">
                  <FileText className="w-4 h-4 text-purple-400" />
                  <span className="text-xs text-zinc-500 font-medium">
                    Manuaaliset tekstit
                  </span>
                </div>
                <span className="text-2xl font-semibold text-white">
                  {knowledge.text || 0}
                </span>
              </div>

              <div className="p-3 rounded-lg bg-white/2 border border-white/5">
                <div className="flex items-center gap-2 mb-1">
                  <Upload className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs text-zinc-500 font-medium">
                    Lataukset
                  </span>
                </div>
                <span className="text-2xl font-semibold text-white">
                  {knowledge.upload || 0}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* RIGHT SIDE */}
        <div className="space-y-8">
          {/* ================= WIDGET CARD ================= */}
          <Card
            className={cn(
              "relative border-white/5 bg-[#0A0A0E]",
              plan !== "pro" && "overflow-hidden"
            )}
            id="widget"
          >
            <CardHeader>
              <CardTitle className="text-base font-medium text-white">
                Asenna widget
              </CardTitle>
              <CardDescription>
                Lisää tämä koodi verkkosivustosi.
              </CardDescription>
            </CardHeader>

            <CardContent className="relative">
              {plan === "pro" ? (
                <div className="relative group">
                  <pre className="bg-[#050509] p-4 rounded-lg text-xs text-zinc-400 overflow-x-auto border border-white/5">
                    <code className="text-[10px] font-mono block whitespace-pre">
{`<script src="${origin}/widget.js"
  data-id="${data?.botId || "..."}"
  defer>
</script>`}
                    </code>
                  </pre>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="absolute top-2 right-2 h-7 w-7 bg-white/10 hover:bg-white/20 text-white border-none"
                    onClick={handleCopy}
                  >
                    {copied ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </Button>
                </div>
              ) : (
                <>
                  <div className="blur-sm opacity-40 select-none pointer-events-none">
                    <pre className="bg-[#050509] p-4 rounded-lg text-xs border border-white/5">
                      <code className="text-[10px] font-mono block whitespace-pre">
{`<script src="https://example.com/widget.js"
  data-id="your-bot-id"
  defer>
</script>`}
                      </code>
                    </pre>
                  </div>

                  <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm">
                    <div className="text-center space-y-3">
                      <p className="text-sm text-white font-medium">
                        Tämä ominaisuus vaatii Pro-tilauksen
                      </p>

                      <Button
                        onClick={handleUpgrade}
                        disabled={isUpgrading}
                        className="bg-indigo-600 hover:bg-indigo-500 text-white"
                      >
                        {isUpgrading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin mr-2" />
                            Ohjataan...
                          </>
                        ) : (
                          "Aloita 7-päivän kokeilu"
                        )}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default DashboardOverView;