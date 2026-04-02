"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import { useUser } from "@/hooks/useUser";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { logBillingTrace } from "@/lib/billing-trace";
import { isWorkspaceProForSwitcher } from "@/lib/billing-access";
import { ZEDCHAT_WORKSPACES_REFRESH_EVENT } from "@/lib/workspace-events";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  BookOpen,
  Bot,
  Check,
  ChevronsUpDown,
  Layers,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  PlusCircle,
  SlidersHorizontal,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

const Sidebar = () => {
  const { dictionary: d } = useDashboardI18n();
  const navItems = useMemo(
    () => [
      { label: d.dashboard.nav.dashboard, href: "/dashboard", icon: LayoutDashboard },
      { label: d.dashboard.nav.knowledge, href: "/dashboard/knowledge", icon: BookOpen },
      { label: d.dashboard.nav.topics, href: "/dashboard/sections", icon: Layers },
      { label: d.dashboard.nav.chatbot, href: "/dashboard/chatbot", icon: Bot },
      {
        label: d.dashboard.nav.conversations,
        href: "/dashboard/conversations",
        icon: MessageSquare,
      },
      { label: d.dashboard.nav.settings, href: "/dashboard/settings", icon: Settings },
    ],
    [d]
  );
  const { email } = useUser();
  const [metadata, setMetadata] = useState<any>();
  const [isLoading, setIsLoading] = useState(true);
  const [workspaces, setWorkspaces] = useState<
    {
      id: string;
      name: string;
      plan: string;
      role?: string | null;
      current_user_role?: "owner" | "admin" | "member" | null;
      owner_name?: string | null;
      owner_email?: string | null;
      is_owner_for_current_user?: boolean;
      is_admin_for_current_user?: boolean;
      billing_plan?: string | null;
      subscription_status?: string | null;
      active: boolean;
    }[]
  >([]);
  const [isSwitchingWorkspace, setIsSwitchingWorkspace] = useState(false);
  const [isCreatingWorkspace, setIsCreatingWorkspace] = useState(false);
  const [isCreateWorkspaceModalOpen, setIsCreateWorkspaceModalOpen] =
    useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [workspaceCreateError, setWorkspaceCreateError] = useState("");
  const [workspaceSwitchError, setWorkspaceSwitchError] = useState<string | null>(null);
  const didFetchMetadataRef = useRef(false);
  const [workspaceSwitcherMounted, setWorkspaceSwitcherMounted] = useState(false);

  const pathname = usePathname();
  const searchParams = useSearchParams();
  const workspacesRefreshKey = `${pathname}?${searchParams.toString()}`;

  const activeWorkspace = workspaces.find((w) => w.active) || null;

  useEffect(() => {
    setWorkspaceSwitcherMounted(true);
  }, []);

  useEffect(() => {
    if (didFetchMetadataRef.current) return;
    didFetchMetadataRef.current = true;
    const fetchMetadata = async () => {
      const response = await fetch("/api/metadata/fetch");
      const res = await response.json();
      setMetadata(res.data);
      setIsLoading(false);
    };
    fetchMetadata();
  }, []);

  const loadWorkspaces = useCallback(async () => {
    const [workspacesRes, meRes] = await Promise.all([
      fetch("/api/workspaces", { cache: "no-store" }),
      fetch("/api/me", { cache: "no-store" }),
    ]);
    const [payload, mePayload] = await Promise.all([
      workspacesRes.json().catch(() => ({})),
      meRes.json().catch(() => ({})),
    ]);
    const ws = Array.isArray(payload?.workspaces) ? payload.workspaces : [];
    setWorkspaces(ws);
    const activeWs = ws.find((w: any) => w?.active) || null;
    logBillingTrace("sidebar-fetch", {
      activeOrganizationIdUI: activeWs?.id ?? null,
      checkoutOrganizationId: null,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: mePayload?.organization_id ?? null,
      apiWorkspacesActiveOrganizationId: activeWs?.id ?? null,
      can_use_pro_features: mePayload?.can_use_pro_features ?? null,
    });
    if (process.env.NODE_ENV !== "production") {
      console.log("[SIDEBAR] workspaces snapshot (plan badge inputs)", {
        refreshKey: workspacesRefreshKey,
        workspaces: ws.map((w: any) => ({
          id: w?.id,
          name: w?.name,
          plan: w?.plan,
          billing_plan: w?.billing_plan ?? null,
          subscription_status: w?.subscription_status ?? null,
          renderedPlanBadge: isWorkspaceProForSwitcher({
            billing_plan: w?.billing_plan,
            plan: w?.plan,
          })
            ? "PRO"
            : "FREE",
        })),
      });
    }
  }, [workspacesRefreshKey]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    const onRefresh = () => void loadWorkspaces();
    window.addEventListener(ZEDCHAT_WORKSPACES_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(ZEDCHAT_WORKSPACES_REFRESH_EVENT, onRefresh);
  }, [loadWorkspaces]);

  const handleSwitchWorkspace = async (organizationId: string) => {
    if (!organizationId || organizationId === activeWorkspace?.id) return;
    setIsSwitchingWorkspace(true);
    setWorkspaceSwitchError(null);
    try {
      const res = await fetch("/api/workspaces/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId }),
      });
      const payload = await res.json().catch(() => ({}));
      if (res.ok) {
        window.location.reload();
      } else {
        setWorkspaceSwitchError(payload?.error || d.dashboard.sidebarErrors.switchFailed);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || d.common.unknownError);
      setWorkspaceSwitchError(message);
    } finally {
      setIsSwitchingWorkspace(false);
    }
  };

  const handleCreateWorkspace = async () => {
    const name = newWorkspaceName.trim();
    if (!name) {
      setWorkspaceCreateError(d.dashboard.sidebarErrors.nameRequired);
      return;
    }
    setIsCreatingWorkspace(true);
    setWorkspaceCreateError("");
    try {
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (res.ok) {
        setIsCreateWorkspaceModalOpen(false);
        setNewWorkspaceName("");
        window.location.reload();
        return;
      }
      const payload = await res.json().catch(() => ({}));
      setWorkspaceCreateError(
        payload?.error || d.dashboard.sidebarErrors.createFailed
      );
    } finally {
      setIsCreatingWorkspace(false);
    }
  };

  return (
    <aside className="w-64 border-r border-white/5 bg-[#050509] flex-col h-screen fixed left-0 top-0 z-40 hidden md:flex">
      <div className="h-16 flex items-center px-6 border-b border-white/5">
        <Link href={"/"} className="flex items-center gap-2">
          {/* Logo Mark */}
          <div className="w-5 h-5 bg-white rounded-sm flex items-center justify-center">
            <div className="w-2.5 h-2.5 bg-black rounded-[1px]"></div>
          </div>
          <span className="text-sm font-medium tracking-tight text-white/90">
            ZedChat
          </span>
        </Link>
      </div>

      <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
        <div className="mb-4 p-3 rounded-md border border-white/10 bg-white/[0.02]">
          <p className="text-[10px] uppercase tracking-wider text-zinc-500 mb-2">
            {d.dashboard.sidebar.workspace}
          </p>
          {!workspaceSwitcherMounted ? (
            <button
              type="button"
              disabled
              className="group flex w-full items-center justify-between rounded-md border border-white/10 bg-[#0A0A0E] px-3 py-2.5 text-left shadow-[0_8px_24px_rgba(0,0,0,0.2)]"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-100">
                  {activeWorkspace?.name || d.dashboard.sidebar.selectWorkspace}
                </p>
              </div>
              <div className="ml-3 flex items-center gap-2">
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
                    activeWorkspace && isWorkspaceProForSwitcher(activeWorkspace)
                      ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                      : "border-zinc-500/30 bg-zinc-500/10 text-zinc-300"
                  )}
                >
                  {activeWorkspace && isWorkspaceProForSwitcher(activeWorkspace) ? d.dashboard.badges.pro : d.dashboard.badges.free}
                </span>
                <ChevronsUpDown className="h-3.5 w-3.5 text-zinc-500" />
              </div>
            </button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={isSwitchingWorkspace || workspaces.length === 0}>
                <button
                  type="button"
                  className="group flex w-full items-center justify-between rounded-md border border-white/10 bg-[#0A0A0E] px-3 py-2.5 text-left shadow-[0_8px_24px_rgba(0,0,0,0.2)] transition-colors hover:border-white/20 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-100">
                      {activeWorkspace?.name || d.dashboard.sidebar.selectWorkspace}
                    </p>
                  </div>
                  <div className="ml-3 flex items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
                        activeWorkspace && isWorkspaceProForSwitcher(activeWorkspace)
                          ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                          : "border-zinc-500/30 bg-zinc-500/10 text-zinc-300"
                      )}
                    >
                      {activeWorkspace && isWorkspaceProForSwitcher(activeWorkspace) ? d.dashboard.badges.pro : d.dashboard.badges.free}
                    </span>
                    <ChevronsUpDown className="h-3.5 w-3.5 text-zinc-500 group-hover:text-zinc-300" />
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                sideOffset={8}
                className="w-[--radix-dropdown-menu-trigger-width] rounded-md border border-white/10 bg-[#0D0D12] p-1.5 text-zinc-100 shadow-[0_14px_36px_rgba(0,0,0,0.45)]"
              >
                {workspaces.map((workspace) => {
                  const isActiveWorkspace = workspace.id === activeWorkspace?.id;
                  const isPro = isWorkspaceProForSwitcher(workspace);

                  return (
                    <DropdownMenuItem
                      key={workspace.id}
                      onClick={() => handleSwitchWorkspace(workspace.id)}
                      disabled={isSwitchingWorkspace}
                      className={cn(
                        "flex items-center justify-between rounded-md px-2.5 py-2 text-sm outline-none",
                        isActiveWorkspace
                          ? "bg-white/10 text-white"
                          : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0">
                          <span className="truncate block">{workspace.name}</span>
                        </div>
                        {isActiveWorkspace ? (
                          <Check className="h-3.5 w-3.5 text-zinc-300" />
                        ) : null}
                      </div>
                      <div className="ml-3 flex items-center gap-1.5">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
                            isPro
                              ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                              : "border-zinc-500/30 bg-zinc-500/10 text-zinc-300"
                          )}
                        >
                          {isPro ? d.dashboard.badges.pro : d.dashboard.badges.free}
                        </span>
                      </div>
                    </DropdownMenuItem>
                  );
                })}
                <DropdownMenuSeparator className="my-1 bg-white/10" />
                <DropdownMenuItem
                  onClick={() => {
                    setWorkspaceCreateError("");
                    setNewWorkspaceName("");
                    setIsCreateWorkspaceModalOpen(true);
                  }}
                  disabled={isCreatingWorkspace}
                  className="rounded-md px-2.5 py-2 text-sm text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                >
                  <span className="inline-flex items-center gap-2">
                    <PlusCircle className="h-3.5 w-3.5" />
                    {isCreatingWorkspace
                      ? d.dashboard.sidebar.creatingWorkspace
                      : d.dashboard.sidebar.createWorkspace}
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {workspaceSwitchError ? (
            <p className="mt-2 text-xs text-red-300">{workspaceSwitchError}</p>
          ) : null}
        </div>

        {navItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                isActive
                  ? "bg-white/5 text-white"
                  : "text-zinc-400 hover:text-white hover:bg-white/5"
              )}
            >
              <item.icon className="w-4 h-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {/* Profile / Bottom Area */}
      <div className="p-4 border-t border-white/5">
        <Link
          href="/dashboard/global-settings"
          className={cn(
            "mb-2 flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
            pathname === "/dashboard/global-settings"
              ? "bg-white/5 text-white"
              : "text-zinc-400 hover:bg-white/5 hover:text-white"
          )}
        >
          <SlidersHorizontal className="h-4 w-4" />
          {d.dashboard.sidebar.globalSettings}
        </Link>
        <div className="flex items-center gap-3 px-3 py-2 rounded-md hover:bg-white/5 cursor-pointer transition-colors group">
          <div className="w-8 h-8 rounded-full bg-zinc-800 flex items-center justify-center border border-white/10">
            <span className="text-xs text-zinc-400 group-hover:text-white">
              {metadata?.business_name?.slice(0, 2).toUpperCase() || ".."}
            </span>
          </div>

          <div className="flex flex-col overflow-hidden">
            <span className="text-sm font-medium text-zinc-300 truncate group-hover:text-white">
              {isLoading
                ? d.dashboard.sidebar.loading
                : `${metadata?.business_name || d.dashboard.sidebar.workspace}`}
            </span>
            <span className="text-xs text-zinc-500 truncate">{email}</span>
          </div>
        </div>
      </div>

      <Dialog
        open={isCreateWorkspaceModalOpen}
        onOpenChange={(open) => {
          if (!isCreatingWorkspace) {
            setIsCreateWorkspaceModalOpen(open);
          }
          if (!open) {
            setWorkspaceCreateError("");
            setNewWorkspaceName("");
          }
        }}
      >
        <DialogContent
          showCloseButton={!isCreatingWorkspace}
          className="sm:max-w-md bg-[#0E0E12] border-white/10 text-zinc-100 p-0 overflow-hidden gap-0"
        >
          <DialogHeader className="px-6 pt-6 pb-3">
            <DialogTitle className="text-base font-semibold text-zinc-100">
              {d.dashboard.workspaceDialog.title}
            </DialogTitle>
            <DialogDescription className="text-sm text-zinc-400">
              {d.dashboard.workspaceDialog.description}
            </DialogDescription>
          </DialogHeader>

          <div className="px-6 pb-5">
            <label
              htmlFor="workspace-name-input"
              className="mb-2 block text-xs font-medium uppercase tracking-wider text-zinc-500"
            >
              {d.dashboard.workspaceDialog.nameLabel}
            </label>
            <input
              id="workspace-name-input"
              type="text"
              value={newWorkspaceName}
              onChange={(e) => {
                setNewWorkspaceName(e.target.value);
                if (workspaceCreateError) setWorkspaceCreateError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (!isCreatingWorkspace) void handleCreateWorkspace();
                }
              }}
              disabled={isCreatingWorkspace}
              placeholder={d.dashboard.workspaceDialog.namePlaceholder}
              className={cn(
                "w-full rounded-md border bg-[#0A0A0E] px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors",
                workspaceCreateError
                  ? "border-red-500/60 focus:border-red-500"
                  : "border-white/10 focus:border-white/25"
              )}
            />
            <p className="mt-2 text-xs text-zinc-500">{d.dashboard.workspaceDialog.cannotRename}</p>
            {workspaceCreateError ? (
              <p className="mt-2 text-xs text-red-400">{workspaceCreateError}</p>
            ) : null}
          </div>

          <DialogFooter className="px-6 py-4 border-t border-white/5 bg-black/20 sm:justify-end">
            <button
              type="button"
              onClick={() => setIsCreateWorkspaceModalOpen(false)}
              disabled={isCreatingWorkspace}
              className="rounded-md px-3.5 py-2 text-sm text-zinc-400 hover:text-white hover:bg-white/5 disabled:opacity-60"
            >
              {d.dashboard.workspaceDialog.cancel}
            </button>
            <button
              type="button"
              onClick={() => void handleCreateWorkspace()}
              disabled={isCreatingWorkspace}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-white px-4 py-2 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-70"
            >
              {isCreatingWorkspace ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {d.dashboard.sidebar.creatingWorkspace}
                </>
              ) : (
                d.dashboard.workspaceDialog.create
              )}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
};

export default Sidebar;