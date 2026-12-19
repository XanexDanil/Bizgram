export type AccountHealthState =
  | "unknown"
  | "ok"
  | "spamblock"
  | "frozen"
  | "flood_wait"
  | "revoked"
  | "unavailable";

export interface AccountHealthStatus {
  accountId: string;
  state: AccountHealthState;
  label: string;
  detail: string;
  checkedAt: string;
  spamBotChatId?: number;
  untilTimestamp?: number;
}

const HEALTH_STORAGE_KEY = "bizgram_account_health_v1";

export function loadAccountHealthMap(): Record<string, AccountHealthStatus> {
  try {
    const raw = localStorage.getItem(HEALTH_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveAccountHealthMap(map: Record<string, AccountHealthStatus>): void {
  try {
    localStorage.setItem(HEALTH_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export function isAccountUnavailable(status?: AccountHealthStatus | null): boolean {
  if (!status) return false;
  return (
    status.state === "spamblock" ||
    status.state === "frozen" ||
    status.state === "revoked" ||
    status.state === "unavailable"
  );
}

export function parseSpamBotText(accountId: string, text: string, chatId?: number): AccountHealthStatus {
  const clean = (text || "").trim();
  const low = clean.toLowerCase();
  const checkedAt = new Date().toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  if (!clean) {
    return {
      accountId,
      state: "unknown",
      label: "Не проверен",
      detail: "SpamBot не вернул текст ответа",
      checkedAt,
      spamBotChatId: chatId,
    };
  }

  // Frozen / permanently restricted / violation
  if (
    low.includes("frozen") ||
    low.includes("заморожен") ||
    low.includes("деактивирован") ||
    low.includes("permanently") ||
    low.includes("навсегда") ||
    low.includes("account was deleted")
  ) {
    return {
      accountId,
      state: "frozen",
      label: "МОРОЗ / БАН",
      detail: clean.slice(0, 220),
      checkedAt,
      spamBotChatId: chatId,
    };
  }

  // Flood wait / temporary limit
  const waitMatch = clean.match(/(\d{1,3})\s*(?:hours?|часов?|час|days?|дней|дня|minutes?|минут)/i);
  if (
    low.includes("flood") ||
    low.includes("temporarily") ||
    low.includes("временно") ||
    low.includes("ограничен до") ||
    low.includes("limited until")
  ) {
    return {
      accountId,
      state: "flood_wait",
      label: waitMatch ? `ЛИМИТ (${waitMatch[0]})` : "ВРЕМ. ЛИМИТ",
      detail: clean.slice(0, 220),
      checkedAt,
      spamBotChatId: chatId,
    };
  }

  // Spamblock / restrictions
  if (
    low.includes("spam") ||
    low.includes("ограничен") ||
    low.includes("limited") ||
    low.includes("не можете отправлять") ||
    low.includes("can't send") ||
    low.includes("cannot send") ||
    low.includes("жалоб") ||
    low.includes("violation")
  ) {
    return {
      accountId,
      state: "spamblock",
      label: "СПАМБЛОК",
      detail: clean.slice(0, 220),
      checkedAt,
      spamBotChatId: chatId,
    };
  }

  // Clean / no limitations
  if (
    low.includes("no limits") ||
    low.includes("free as a bird") ||
    low.includes("ограничений нет") ||
    low.includes("никаких ограничений") ||
    low.includes("добрый день") ||
    low.includes("good news")
  ) {
    return {
      accountId,
      state: "ok",
      label: "OK",
      detail: clean.slice(0, 220),
      checkedAt,
      spamBotChatId: chatId,
    };
  }

  return {
    accountId,
    state: "unknown",
    label: "ПРОВЕРИТЬ",
    detail: clean.slice(0, 220),
    checkedAt,
    spamBotChatId: chatId,
  };
}

export function isPrivacyPremiumError(code?: number, message?: string): boolean {
  const msg = String(message || "").toUpperCase();
  return (
    msg.includes("PRIVACY_PREMIUM_REQUIRED") ||
    msg.includes("USER_PRIVACY_RESTRICTED") ||
    (code === 400 && msg.includes("PREMIUM"))
  );
}
