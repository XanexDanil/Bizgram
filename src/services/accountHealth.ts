export type AccountHealthStatus = "unknown" | "ok" | "banned" | "flood" | "frozen";

export interface AccountSendState {
  accountId: string;
  enabled: boolean;
  health: AccountHealthStatus;
  reason?: string;
  checkedAt?: string;
}

const ACCOUNT_HEALTH_KEY = "bizgram_account_send_health_v1";

export function loadAccountStates(accountIds: string[]): Record<string, AccountSendState> {
  let saved: Record<string, AccountSendState> = {};
  try {
    const raw = localStorage.getItem(ACCOUNT_HEALTH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") saved = parsed;
    }
  } catch {}

  const result: Record<string, AccountSendState> = {};
  for (const id of accountIds) {
    const prev = saved[id];
    result[id] = {
      accountId: id,
      enabled: prev ? prev.enabled !== false : true,
      health: prev?.health || "unknown",
      reason: prev?.reason || "",
      checkedAt: prev?.checkedAt || "",
    };
  }
  return result;
}

export function saveAccountStates(states: Record<string, AccountSendState>) {
  try {
    localStorage.setItem(ACCOUNT_HEALTH_KEY, JSON.stringify(states));
  } catch {}
}

export function classifyAccountError(errText: string): { health: AccountHealthStatus; reason: string } {
  const low = (errText || "").toLowerCase();
  if (/banned|deactivated|user_deactivated|account_banned|deleted|забанен|бан/.test(low)) {
    return { health: "banned", reason: "Бан / деактивация" };
  }
  if (/frozen|restricted|spambot|peer_flood|flood_wait|ограничен|лимит/.test(low)) {
    return { health: "flood", reason: "Ограничение / флуд" };
  }
  return { health: "ok", reason: "Активен" };
}

export function isAccountBlocked(state?: AccountSendState): boolean {
  if (!state) return false;
  return state.health === "banned" || state.health === "frozen";
}

export function getAccountBadgeLabel(state?: AccountSendState): string {
  if (!state) return "";
  if (state.health === "banned") return "БАН";
  if (state.health === "frozen") return "ЗАМОРОЖЕН";
  if (state.health === "flood") return "ЛИМИТ";
  if (state.health === "ok") return "OK";
  return "";
}