export const SUPPORTED_WIDGET_LANGS = [
  "fi",
  "en",
  "fr",
  "sv",
  "de",
  "es",
  "pt",
] as const;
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
  leadSavedHint: string;
  leadAlreadySavedHint: string;
};

export function normalizeWidgetLang(lang: string | null | undefined): WidgetLang | null {
  if (!lang) return null;
  const normalized = String(lang).trim().toLowerCase();
  if (normalized === "fi") return "fi";
  if (normalized === "en") return "en";
  if (normalized === "fr") return "fr";
  if (normalized === "sv") return "sv";
  if (normalized === "de") return "de";
  if (normalized === "es") return "es";
  if (normalized === "pt") return "pt";
  return null;
}

export function getWidgetStrings(lang: WidgetLang): WidgetStrings {
  const translations: Record<WidgetLang, WidgetStrings> = {
    fi: {
      avatarAlt: "Asiakaspalvelija",
      chatbotTitle: "Asiakaspalvelu",
      chatbotSubtitle: "Puhut tekoälyn kanssa",
      minimizeAriaLabel: "Pienennä chat",
      inputPlaceholder: "Kirjoita viestisi...",
      selectSectionPlaceholder: "Valitse ensin aihe...",
      welcomeFallback: "Hei! Miten voin auttaa?",
      sectionAssistantPromptTemplate:
        'Moi! Jatketaan aiheesta "{{section}}". Mitä haluaisit tietää siitä?',
      serviceProviderText: "Palvelun tarjoaa Zedchat.fi",
      sendButtonText: "Lähetä",
      sendAriaLabel: "Lähetä viesti",
      loadWidgetError: "Chatin lataus epäonnistui. Yritä myöhemmin uudelleen.",
      sessionTokenMissingError: "Istuntotunnus puuttuu",
      sendErrorPrefix: "Virhe:",
      leadSavedHint: "Yhteystiedot tallennettu.",
      leadAlreadySavedHint: "Tämä sähköposti on jo tallennettu.",
    },
    en: {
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
      leadSavedHint: "Your details were saved.",
      leadAlreadySavedHint: "We already have this email.",
    },
    fr: {
      avatarAlt: "Agent du support",
      chatbotTitle: "Support",
      chatbotSubtitle: "Discutez avec l'IA",
      minimizeAriaLabel: "Réduire le chat",
      inputPlaceholder: "Tapez votre message...",
      selectSectionPlaceholder: "Sélectionnez d'abord un sujet...",
      welcomeFallback: "Bonjour ! Comment puis-je vous aider ?",
      sectionAssistantPromptTemplate:
        'Vous pouvez me poser toute question liée à "{{section}}".',
      serviceProviderText: "Fourni par Zedchat.fi",
      sendButtonText: "Envoyer",
      sendAriaLabel: "Envoyer le message",
      loadWidgetError:
        "Échec du chargement du chat. Veuillez réessayer plus tard.",
      sessionTokenMissingError: "Le jeton de session est manquant",
      sendErrorPrefix: "Erreur :",
      leadSavedHint: "Your details were saved.",
      leadAlreadySavedHint: "We already have this email.",
    },
    sv: {
      avatarAlt: "Supportagent",
      chatbotTitle: "Support",
      chatbotSubtitle: "Chatta med AI",
      minimizeAriaLabel: "Minimera chatten",
      inputPlaceholder: "Skriv ditt meddelande...",
      selectSectionPlaceholder: "Välj först ett ämne...",
      welcomeFallback: "Hej! Hur kan jag hjälpa dig?",
      sectionAssistantPromptTemplate:
        'Du kan fråga mig vad som helst om "{{section}}".',
      serviceProviderText: "Tillhandahålls av Zedchat.fi",
      sendButtonText: "Skicka",
      sendAriaLabel: "Skicka meddelande",
      loadWidgetError: "Det gick inte att ladda chatten. Försök igen senare.",
      sessionTokenMissingError: "Sessionstoken saknas",
      sendErrorPrefix: "Fel:",
      leadSavedHint: "Your details were saved.",
      leadAlreadySavedHint: "We already have this email.",
    },
    de: {
      avatarAlt: "Support-Mitarbeiter",
      chatbotTitle: "Support",
      chatbotSubtitle: "Chatte mit KI",
      minimizeAriaLabel: "Chat minimieren",
      inputPlaceholder: "Schreibe deine Nachricht...",
      selectSectionPlaceholder: "Wähle zuerst ein Thema...",
      welcomeFallback: "Hallo! Wie kann ich helfen?",
      sectionAssistantPromptTemplate:
        'Du kannst mich alles zu "{{section}}" fragen.',
      serviceProviderText: "Bereitgestellt von Zedchat.fi",
      sendButtonText: "Senden",
      sendAriaLabel: "Nachricht senden",
      loadWidgetError:
        "Chat konnte nicht geladen werden. Bitte später erneut versuchen.",
      sessionTokenMissingError: "Sitzungstoken fehlt",
      sendErrorPrefix: "Fehler:",
      leadSavedHint: "Your details were saved.",
      leadAlreadySavedHint: "We already have this email.",
    },
    es: {
      avatarAlt: "Agente de soporte",
      chatbotTitle: "Soporte",
      chatbotSubtitle: "Chatea con IA",
      minimizeAriaLabel: "Minimizar chat",
      inputPlaceholder: "Escribe tu mensaje...",
      selectSectionPlaceholder: "Selecciona primero un tema...",
      welcomeFallback: "Hola, ¿cómo puedo ayudarte?",
      sectionAssistantPromptTemplate:
        'Puedes preguntarme cualquier cosa relacionada con "{{section}}".',
      serviceProviderText: "Ofrecido por Zedchat.fi",
      sendButtonText: "Enviar",
      sendAriaLabel: "Enviar mensaje",
      loadWidgetError:
        "No se pudo cargar el chat. Inténtalo de nuevo más tarde.",
      sessionTokenMissingError: "Falta el token de sesión",
      sendErrorPrefix: "Error:",
      leadSavedHint: "Your details were saved.",
      leadAlreadySavedHint: "We already have this email.",
    },
    pt: {
      avatarAlt: "Agente de suporte",
      chatbotTitle: "Suporte",
      chatbotSubtitle: "Converse com IA",
      minimizeAriaLabel: "Minimizar chat",
      inputPlaceholder: "Digite sua mensagem...",
      selectSectionPlaceholder: "Selecione um tópico primeiro...",
      welcomeFallback: "Olá! Como posso ajudar?",
      sectionAssistantPromptTemplate:
        'Você pode me perguntar qualquer coisa relacionada a "{{section}}".',
      serviceProviderText: "Fornecido por Zedchat.fi",
      sendButtonText: "Enviar",
      sendAriaLabel: "Enviar mensagem",
      loadWidgetError:
        "Falha ao carregar o chat. Tente novamente mais tarde.",
      sessionTokenMissingError: "Token de sessão ausente",
      sendErrorPrefix: "Erro:",
      leadSavedHint: "Your details were saved.",
      leadAlreadySavedHint: "We already have this email.",
    },
  };

  return translations[lang] ?? translations.en;
}

