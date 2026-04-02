import type { OutcomeSourceReadinessLevel } from "@/lib/outcome-source-readiness";

export function outcomeSourceWarningCopy(
  mode: "product" | "booking",
  status: Extract<OutcomeSourceReadinessLevel, "missing" | "weak">
): string {
  if (mode === "product") {
    if (status === "missing") {
      return "Products source is missing. Add a Products CSV to start product recommendations.";
    }
    return "Products source has very little data. Add more rows for better recommendations.";
  }
  if (status === "missing") {
    return "Booking source is missing. Add a Booking CSV to start booking recommendations.";
  }
  return "Booking source has very little data. Add more rows for better booking suggestions.";
}
