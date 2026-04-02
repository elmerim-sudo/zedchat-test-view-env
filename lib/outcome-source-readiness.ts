import type { OutcomeSourceValidation } from "@/lib/validate-outcome-sources";

export type OutcomeSourceReadinessLevel = "ready" | "weak" | "missing";

export function getSourceReadiness(v: OutcomeSourceValidation): {
  status: OutcomeSourceReadinessLevel;
  hint: string;
} {
  const label = v.mode === "product" ? "Products" : "Booking";

  if (!v.found || v.rowCount <= 0) {
    return {
      status: "missing",
      hint: `${label} source missing`,
    };
  }
  if (v.rowCount < 5) {
    return {
      status: "weak",
      hint: `${label} source found but very little data`,
    };
  }
  return {
    status: "ready",
    hint: `${label} source found`,
  };
}

export function outcomeStatusBadgeClass(status: OutcomeSourceReadinessLevel): string {
  if (status === "ready") return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
  if (status === "weak") return "bg-amber-500/15 text-amber-200 border-amber-500/30";
  return "bg-red-500/15 text-red-300 border-red-500/30";
}

export function readinessLabelHint(
  mode: "product" | "booking",
  status: OutcomeSourceReadinessLevel
): string {
  const label = mode === "product" ? "Products" : "Booking";
  if (status === "missing") return `${label} source missing`;
  if (status === "weak") return `${label} source found but very little data`;
  return `${label} source found`;
}
