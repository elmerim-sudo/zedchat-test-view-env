"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import { Badge } from "@/components/ui/badge";

export function SectionStatusBadge({ status }: { status: SectionStatus }) {
  const { dictionary: d } = useDashboardI18n();
  const s = d.dashboard.topics.sectionStatus;
  switch (status) {
    case "active":
      return (
        <Badge
          variant="success"
          className="bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 border-emerald-500/20"
        >
          {s.active}
        </Badge>
      );
    case "draft":
      return <Badge variant="secondary">{s.draft}</Badge>;
    case "disabled":
      return (
        <Badge variant="outline" className="text-zinc-500 border-zinc-700">
          {s.disabled}
        </Badge>
      );
  }
}

export function SectionToneBadge({ tone }: { tone: Tone }) {
  const { dictionary: d } = useDashboardI18n();
  const b = d.dashboard.topics.toneBadge;
  switch (tone) {
    case "strict":
      return (
        <Badge
          variant="outline"
          className="border-red-500/30 text-red-500 bg-red-500/5"
        >
          {b.strict}
        </Badge>
      );
    case "neutral":
      return (
        <Badge
          variant="outline"
          className="border-blue-500/30 text-blue-500 bg-blue-500/5"
        >
          {b.neutral}
        </Badge>
      );
    case "friendly":
      return (
        <Badge
          variant="outline"
          className="border-indigo-500/30 text-indigo-500 bg-indigo-500/5"
        >
          {b.friendly}
        </Badge>
      );
    case "empathetic":
      return (
        <Badge
          variant="outline"
          className="border-purple-500/30 text-purple-500 bg-purple-500/5"
        >
          {b.empathetic}
        </Badge>
      );
  }
}

/** @deprecated Use SectionStatusBadge */
export function getStatusBadge(status: SectionStatus) {
  return <SectionStatusBadge status={status} />;
}

/** @deprecated Use SectionToneBadge */
export function getToneBadge(tone: Tone) {
  return <SectionToneBadge tone={tone} />;
}
