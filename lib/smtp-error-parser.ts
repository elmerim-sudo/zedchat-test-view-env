export type ParsedSmtpError = {
  title: string;
  message: string;
  suggestions: string[];
  technicalDetails?: string;
  code?: string;
};

function toErrorText(error: unknown): string {
  if (error instanceof Error) return error.message || "Unknown error";
  return String(error || "Unknown error");
}

function extractCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const rawCode = (error as { code?: unknown }).code;
    if (typeof rawCode === "string" && rawCode.trim()) return rawCode.trim();
  }
  return undefined;
}

export function parseSmtpError(error: unknown): ParsedSmtpError {
  const technicalDetails = toErrorText(error).slice(0, 800);
  const code = extractCode(error);
  const normalized = `${technicalDetails} ${code || ""}`.toLowerCase();

  if (normalized.includes("wrong version number")) {
    return {
      title: "SMTP connection failed",
      message: "The selected port and encryption settings do not match.",
      suggestions: [
        "Use port 587 with STARTTLS / TLS upgrade",
        "Use port 465 with SSL/TLS",
        "Check that the SMTP host is correct",
        "Make sure the provider supports the selected security mode",
      ],
      technicalDetails,
      code,
    };
  }

  if (
    normalized.includes("invalid login") ||
    normalized.includes("authentication failed") ||
    normalized.includes("eauth")
  ) {
    return {
      title: "SMTP authentication failed",
      message: "The username or password was rejected by the mail server.",
      suggestions: [
        "Check the SMTP username",
        "Check the SMTP password",
        "If you use Gmail or Microsoft, verify app passwords or SMTP access rules",
      ],
      technicalDetails,
      code,
    };
  }

  if (
    normalized.includes("etimedout") ||
    normalized.includes("econnrefused") ||
    normalized.includes("enotfound")
  ) {
    return {
      title: "Could not reach the SMTP server",
      message: "The app could not connect to the SMTP host.",
      suggestions: [
        "Check the SMTP host name",
        "Check the SMTP port",
        "Verify firewall or hosting restrictions",
        "Make sure the SMTP server is online",
      ],
      technicalDetails,
      code,
    };
  }

  if (normalized.includes("self signed certificate") || normalized.includes("certificate")) {
    return {
      title: "TLS certificate validation failed",
      message: "The SMTP server certificate could not be validated.",
      suggestions: [
        "Check the server TLS configuration",
        "Use the correct host name",
        "Only bypass certificate validation in controlled environments if absolutely necessary",
      ],
      technicalDetails,
      code,
    };
  }

  return {
    title: "SMTP test failed",
    message: "The connection could not be completed with the current settings.",
    suggestions: [
      "Check host, port, username and password",
      "Verify the selected encryption mode",
      "Try your SMTP provider's recommended settings",
    ],
    technicalDetails,
    code,
  };
}
