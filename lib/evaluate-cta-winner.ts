export type CtaWinnerResult = {
  status: "not_enough_data" | "winner";
  winnerVariant?: "primary" | "secondary";
  reason?: string;
};

export function evaluateCtaWinner(params: {
  primary: { shown: number; clicked: number };
  secondary: { shown: number; clicked: number };
  minSamplePerVariant?: number;
}): CtaWinnerResult {
  const minSample = Math.max(1, Number(params.minSamplePerVariant || 20));
  const primaryShown = Math.max(0, Number(params.primary.shown || 0));
  const secondaryShown = Math.max(0, Number(params.secondary.shown || 0));
  if (primaryShown < minSample || secondaryShown < minSample) {
    return {
      status: "not_enough_data",
      reason: `Need at least ${minSample} shown per variant.`,
    };
  }

  const primaryCtr = primaryShown > 0 ? params.primary.clicked / primaryShown : 0;
  const secondaryCtr = secondaryShown > 0 ? params.secondary.clicked / secondaryShown : 0;
  if (secondaryCtr > primaryCtr) {
    return { status: "winner", winnerVariant: "secondary" };
  }
  if (primaryCtr > secondaryCtr) {
    return { status: "winner", winnerVariant: "primary" };
  }
  return {
    status: "not_enough_data",
    reason: "CTR tie. Keep collecting data.",
  };
}
