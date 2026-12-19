import { invoke } from "@tauri-apps/api/core";
import {
  classifyAccountError,
  type AccountSendState,
} from "./accountHealth";

export async function probeAccountHealth(accountId: string): Promise<AccountSendState> {
  const checkedAt = new Date().toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });

  try {
    const res = await invoke<string>("check_account_health", { accountId });
    const text = typeof res === "string" ? res : "ok";
    const classified = classifyAccountError(text);
    return {
      accountId,
      enabled: classified.health !== "banned",
      health: classified.health,
      reason: classified.reason,
      checkedAt,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || "");
    if (/unknown command|not found|invokable/i.test(msg)) {
      return {
        accountId,
        enabled: true,
        health: "unknown",
        reason: "Нет Tauri-команды проверки (помечается при ошибке отправки)",
        checkedAt,
      };
    }
    const classified = classifyAccountError(msg);
    return {
      accountId,
      enabled: classified.health !== "banned",
      health: classified.health === "ok" ? "unknown" : classified.health,
      reason: classified.reason || msg.slice(0, 80),
      checkedAt,
    };
  }
}