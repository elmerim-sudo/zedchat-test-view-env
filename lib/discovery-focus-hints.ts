/** Mirrors DiscoveryFocus in chat route — keep in sync. */
export type DiscoveryFocusHintKey =
  | "goal"
  | "current_flow"
  | "volume"
  | "pain_impact"
  | "decision_timeline"
  | "stakeholder"
  | "preferences"
  | "constraints"
  | "contact_or_demo";

/** Lightweight style hints — concrete A/B and situation questions, not abstract coaching. */
export function getDiscoveryFocusQuestionHint(
  focus: DiscoveryFocusHintKey,
  replyLang: "fi" | "en"
): string {
  const fi: Record<DiscoveryFocusHintKey, string> = {
    goal:
      "Suosi valintaa tai käyttötilannetta (esim. liidit vs aika), ei abstraktia ‘tavoitetta’ ilman vaihtoehtoja.",
    current_flow:
      "Kysy miten asiat tehdään nyt (esim. sähköposti vs chat) tai mikä vie eniten aikaa.",
    volume:
      "Kysy määrästä tai toistuvuudesta konkreettisesti (viikossa/kuussa), tai samoista kysymyksistä.",
    pain_impact:
      "Kysy vaikutuksesta lyhyesti (aika, myynti, tuki) — ei ‘suurimpia haasteita’ ilman tarkennusta.",
    decision_timeline:
      "Kysy aikataulusta kevyesti (tällä viikolla vs myöhemmin).",
    stakeholder:
      "Kysy kuka käyttää tai hyväksyy — lyhyesti.",
    preferences:
      "Kysy konkreettisista mieltymyksistä tai rajoista.",
    constraints:
      "Kysy käytännön rajoista (aika, kanava, tekninen).",
    contact_or_demo:
      "Kun kontakti/demo on relevantti, kysy yksi selkeä seuraava askel.",
  };

  const en: Record<DiscoveryFocusHintKey, string> = {
    goal:
      "Prefer a forced choice or use-case (e.g. leads vs time), not vague ‘goals’ without options.",
    current_flow:
      "Ask how they handle it today (email vs chat) or what eats the most time.",
    volume:
      "Ask volume or repeat questions in concrete terms (per week/month).",
    pain_impact:
      "Ask impact briefly (time, sales, support) — not ‘biggest challenges’ without specifics.",
    decision_timeline:
      "Ask timing lightly (this week vs later).",
    stakeholder:
      "Ask who uses or approves — keep it short.",
    preferences:
      "Ask concrete preferences or constraints.",
    constraints:
      "Ask practical constraints (time, channel, tech).",
    contact_or_demo:
      "When contact/demo fits, ask one clear next step.",
  };

  return replyLang === "fi" ? fi[focus] : en[focus];
}

export function describeWhyDiscoveryFocusWasChosen(focus: DiscoveryFocusHintKey): string {
  return `discovery_focus=${focus} (from turn intent + product type + known flags + memory guard)`;
}
