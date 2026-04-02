export interface WorkspaceBillingState {
  organization_id?: string | null;
  plan?: string | null;
  subscription_status?: string | null;
  cancel_at_period_end?: boolean | null;
  current_period_end?: string | null;
  trial_end?: string | null;
  can_use_pro_features?: boolean | null;
}

function toMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function isActiveWorkspacePro(state: WorkspaceBillingState): boolean {
  if (typeof state.can_use_pro_features === "boolean") {
    return state.can_use_pro_features;
  }

  const plan = String(state.plan || "").toLowerCase();
  const status = String(state.subscription_status || "").toLowerCase();
  const cancelAtPeriodEnd = Boolean(state.cancel_at_period_end);
  const currentPeriodEndMs = toMs(state.current_period_end);
  const now = Date.now();

  if (plan === "pro" || plan === "starter" || plan === "growth") return true;
  if (status === "active") return true;

  // Keep access during period-end cancel if period is still running.
  if (
    cancelAtPeriodEnd &&
    (status === "active" || status === "canceled") &&
    currentPeriodEndMs !== null &&
    currentPeriodEndMs > now
  ) {
    return true;
  }

  if (
    status === "canceled" ||
    status === "unpaid" ||
    status === "incomplete_expired"
  ) {
    return false;
  }

  return false;
}

export const canUseProFeatures = isActiveWorkspacePro;

/** Workspace switcher badge: PRO if organization_billing.plan is pro, else follow API effective plan. */
export function isWorkspaceProForSwitcher(workspace: {
  billing_plan?: string | null;
  plan?: string | null;
}): boolean {
  const bp = String(workspace.billing_plan || "").toLowerCase().trim();
  if (bp === "pro" || bp === "growth" || bp === "starter") {
    return true;
  }
  const p = String(workspace.plan || "").toLowerCase().trim();
  return p === "pro" || p === "growth" || p === "starter";
}
