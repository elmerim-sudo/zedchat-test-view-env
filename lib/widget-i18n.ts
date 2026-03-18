export const SUPPORTED_WIDGET_LANGS = ["fi", "en"] as const;
export type WidgetLang = (typeof SUPPORTED_WIDGET_LANGS)[number];

export type WidgetStrings = {
  avatarAlt: string;
  chatbotTitle: string;
  chatbotSubtitle: string;
  minimizeAriaLabel: string;
  inputPlaceholder: string;
  selectSectionPlaceholder: string;
  welcomeFallback: string;
  sectionAssistantPromptTemplate: string; // Use {{section}} placeholder
  serviceProviderText: string;
  sendButtonText: string;
  sendAriaLabel: string;
  loadWidgetError: string;
  sessionTokenMissingError: string;
  sendErrorPrefix: string;
};

export function normalizeWidgetLang(lang: string | null | undefined): WidgetLang | null {
  if (!lang) return null;
  const normalized = String(lang).trim().toLowerCase();
  if (normalized === "fi") return "fi";
  if (normalized === "en") return "en";
  return null;
}

export function getWidgetStrings(lang: WidgetLang): WidgetStrings {
  if (lang === "en") {
    return {
      avatarAlt: "Support agent",
      chatbotTitle: "Support",
      chatbotSubtitle: "Chat with AI",
      minimizeAriaLabel: "Minimize chat",
      inputPlaceholder: "Type your message...",
      selectSectionPlaceholder: "Select a topic first...",
      welcomeFallback: "Hi! How can I help?",
      sectionAssistantPromptTemplate:
        'You can ask me anything related to "{{section}}".',
      serviceProviderText: "Provided by Zedchat.fi",
      sendButtonText: "Send",
      sendAriaLabel: "Send message",
      loadWidgetError: "Failed to load chat. Please try again later.",
      sessionTokenMissingError: "Session token is missing",
      sendErrorPrefix: "Error:",
    };
  }

  return {
    avatarAlt: "Asiakaspalvelija",
    chatbotTitle: "Asiakaspalvelu",
    chatbotSubtitle: "Puhut tekoälyn kanssa",
    minimizeAriaLabel: "Pienennä chat",
    inputPlaceholder: "Kirjoita viestisi...",
    selectSectionPlaceholder: "Valitse ensin aihe...",
    welcomeFallback: "Hei! Miten voin auttaa?",
    sectionAssistantPromptTemplate:
      'Voit kysyä minulta mitä tahansa liittyen aiheeseen "{{section}}".',
    serviceProviderText: "Palvelun tarjoaa Zedchat.fi",
    sendButtonText: "Lähetä",
    sendAriaLabel: "Lähetä viesti",
    loadWidgetError: "Chatin lataus epäonnistui. Yritä myöhemmin uudelleen.",
    sessionTokenMissingError: "Istuntotunnus puuttuu",
    sendErrorPrefix: "Virhe:",
  };
}

