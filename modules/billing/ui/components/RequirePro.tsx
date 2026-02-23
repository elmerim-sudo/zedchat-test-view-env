"use server";

import { requireProServer } from "../../server/requireProServer";
import { PremiumFeatureOverlay } from "../components/PremiumFeatureOverlay";

interface RequireProProps {
  children: React.ReactNode;
}

export const RequirePro = async ({ children }: RequireProProps) => {
  const { allowed } = await requireProServer();

  if (!allowed) {
    return <PremiumFeatureOverlay>{children}</PremiumFeatureOverlay>;
  }

  return <>{children}</>;
};
