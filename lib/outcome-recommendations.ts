export type OutcomeRecommendation = {
  id: string;
  level: "info" | "warning" | "opportunity";
  title: string;
  message: string;
  action?: string;
};

type MetricsLike = {
  cta_shown_count: number;
  cta_clicked_count: number;
  lead_created_count: number;
  lead_failed_count: number;
  click_through_rate: number;
  lead_conversion_rate_from_cta: number;
};

type OverviewLike = {
  outcome: {
    enabled: boolean;
    mode: "none" | "lead" | "product" | "booking";
    lead_magnet?: string | null;
    main_outcome?: string | null;
    cta_label?: string | null;
    cta_secondary_label?: string | null;
    cta_url?: string | null;
  };
  sources: {
    products: { found: boolean; rowCount: number };
    booking: { found: boolean; rowCount: number };
  };
};

export function buildOutcomeRecommendations(params: {
  metrics: MetricsLike | null;
  overview: OverviewLike | null;
}): OutcomeRecommendation[] {
  const { metrics, overview } = params;
  if (!metrics || !overview) return [];

  const recommendations: OutcomeRecommendation[] = [];

  if (metrics.cta_shown_count >= 50 && metrics.click_through_rate < 2) {
    recommendations.push({
      id: "low-ctr",
      level: "opportunity",
      title: "CTA engagement is low",
      message: "CTA is shown often but click-through is low.",
      action: "Refine CTA label and value proposition in outcome settings.",
    });
  }

  if (metrics.cta_clicked_count >= 20 && metrics.lead_conversion_rate_from_cta < 20) {
    recommendations.push({
      id: "low-click-to-lead",
      level: "opportunity",
      title: "Clicks do not convert to leads",
      message: "Users click CTA but fewer users complete the lead step.",
      action: "Simplify the lead form and reduce required fields.",
    });
  }

  if (metrics.lead_failed_count > 0) {
    recommendations.push({
      id: "lead-delivery-failed",
      level: "warning",
      title: "Lead email delivery failures detected",
      message: `${metrics.lead_failed_count} leads failed delivery in selected range.`,
      action: "Check SMTP settings and retry failed leads.",
    });
  }

  if (overview.outcome.enabled && overview.outcome.mode === "product") {
    if (!overview.sources.products.found) {
      recommendations.push({
        id: "missing-products-source",
        level: "warning",
        title: "Products source is missing",
        message: "Product mode is active but Products.csv source was not found.",
        action: "Add a Products source file for better product recommendations.",
      });
    } else if (overview.sources.products.rowCount < 3) {
      recommendations.push({
        id: "low-products-rows",
        level: "info",
        title: "Products source is very small",
        message: "Products source exists but has only a few rows.",
        action: "Expand Products.csv to improve recommendation quality.",
      });
    }
  }

  if (overview.outcome.enabled && overview.outcome.mode === "booking") {
    if (!overview.sources.booking.found) {
      recommendations.push({
        id: "missing-booking-source",
        level: "warning",
        title: "Booking source is missing",
        message: "Booking mode is active but Booking.csv source was not found.",
        action: "Add a Booking source file for stronger booking guidance.",
      });
    } else if (overview.sources.booking.rowCount < 3) {
      recommendations.push({
        id: "low-booking-rows",
        level: "info",
        title: "Booking source is very small",
        message: "Booking source exists but has only a few rows.",
        action: "Add more booking options to improve conversion paths.",
      });
    }
  }

  if (overview.outcome.enabled && overview.outcome.mode === "lead") {
    const missingLabel = !String(overview.outcome.cta_label || "").trim();
    const missingMagnet = !String(overview.outcome.lead_magnet || "").trim();
    const missingUrl = !String(overview.outcome.cta_url || "").trim();
    if (missingLabel || missingMagnet || missingUrl) {
      recommendations.push({
        id: "lead-setup-incomplete",
        level: "opportunity",
        title: "Lead mode setup is incomplete",
        message: "Lead mode is active, but CTA label, lead magnet, or CTA URL is missing.",
        action: "Complete lead mode fields in quick edit.",
      });
    }
  }

  if (metrics.cta_shown_count === 0 && overview.outcome.enabled) {
    recommendations.push({
      id: "no-cta-shown",
      level: "info",
      title: "No CTA impressions yet",
      message: "Outcome mode is enabled but CTA has not been shown in selected range.",
      action: "Review prompts, CTA URL and mode configuration.",
    });
  }

  return recommendations.slice(0, 5);
}
