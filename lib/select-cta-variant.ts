export type CtaVariant = "primary" | "secondary";

function normalizeLabel(value: unknown) {
  return String(value ?? "").trim();
}

function simpleHash(input: string) {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function selectCtaVariant(params: {
  conversationId: string;
  primaryLabel?: string;
  secondaryLabel?: string;
}): {
  variant: CtaVariant;
  label: string;
} {
  const primary = normalizeLabel(params.primaryLabel);
  const secondary = normalizeLabel(params.secondaryLabel);
  if (!secondary) {
    return {
      variant: "primary",
      label: primary,
    };
  }
  if (!primary) {
    return {
      variant: "secondary",
      label: secondary,
    };
  }

  const key = normalizeLabel(params.conversationId) || `${primary}|${secondary}`;
  const bucket = simpleHash(key) % 2;
  return bucket === 0
    ? { variant: "primary", label: primary }
    : { variant: "secondary", label: secondary };
}
