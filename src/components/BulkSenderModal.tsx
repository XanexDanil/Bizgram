import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ManualScript } from "../types";
import { ImportedRow, parseTableRows } from "../services/tableColumnImporter";
import { BulkAccountHealthBar } from "./BulkAccountHealthBar";
import {
  classifyAccountError,
  isAccountBlocked,
  loadAccountStates,
  saveAccountStates,
  type AccountSendState,
} from "../services/accountHealth";
import { probeAccountHealth } from "../services/accountHealthProbe";

export interface BulkAccountConfig {
  usernamesText: string;
  scriptId: string;
  paraphrase: boolean;
  delayMinSec: number;
  delayMaxSec: number;
  aiInstruction?: string;
}

export interface BulkRunState {
  running: boolean;
  total: number;
  sent: number;
  failed: number;
  currentUsername?: string;
  countdownSec?: number;
  logs: string[];
}

export type BulkScriptItem = ManualScript;

const BULK_CONFIG_PREFIX = "bizgram_bulk_cfg_";
const LEGACY_BULK_CONFIG_PREFIX = "bizgram_bulk_cfg_v1_";

export function parseUsernamesList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of (raw || "").split(/[\r\n,;\s]+/)) {
    let clean = token.trim();
    if (!clean) continue;
    clean = clean
      .replace(/^https?:\/\/(?:t\.me|telegram\.me|telegram\.dog)\//i, "")
      .replace(/^@+/, "")
      .split(/[/?#]/)[0]
      .trim();
    if (
      !clean ||
      /^\d+$/.test(clean) ||
      /^gmt[+-]/i.test(clean) ||
      /^utc[+-]/i.test(clean) ||
      !/^[A-Za-z0-9_]{4,32}$/.test(clean)
    ) {
      continue;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function loadBulkConfig(accountId: string): BulkAccountConfig {
  try {
    const raw =
      localStorage.getItem(`${BULK_CONFIG_PREFIX}${accountId}`) ||
      localStorage.getItem(`${LEGACY_BULK_CONFIG_PREFIX}${accountId}`);
    if (raw) {
      const p = JSON.parse(raw);
      const minVal = p.delayMinSec ?? p.minDelaySec ?? 25;
      const maxVal = p.delayMaxSec ?? p.maxDelaySec ?? 45;
      const paraVal =
        typeof p.paraphrase === "boolean"
          ? p.paraphrase
          : typeof p.rephraseWithAi === "boolean"
          ? p.rephraseWithAi
          : true;
      return {
        usernamesText: typeof p.usernamesText === "string" ? p.usernamesText : "",
        scriptId: typeof p.scriptId === "string" ? p.scriptId : "",
        paraphrase: paraVal,
        delayMinSec: Number(minVal) >= 1 ? Number(minVal) : 25,
        delayMaxSec: Number(maxVal) >= 1 ? Number(maxVal) : 45,
        aiInstruction: typeof p.aiInstruction === "string" ? p.aiInstruction : "",
      };
    }
  } catch {}
  return {
    usernamesText: "",
    scriptId: "",
    paraphrase: true,
    delayMinSec: 25,
    delayMaxSec: 45,
    aiInstruction: "",
  };
}

export function saveBulkConfig(accountId: string, cfg: BulkAccountConfig) {
  try {
    localStorage.setItem(`${BULK_CONFIG_PREFIX}${accountId}`, JSON.stringify(cfg));
  } catch {}
}

export function markAccountErrorInStorage(accountId: string, accountIds: string[], errText: string) {
  const states = loadAccountStates(accountIds);
  const classified = classifyAccountError(errText);
  states[accountId] = {
    accountId,
    enabled: classified.health !== "banned",
    health: classified.health,
    reason: classified.reason,
    checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
  };
  saveAccountStates(states);
}

function loadImportedContacts(accountId: string): ImportedRow[] {
  try {
    const raw = localStorage.getItem(`bizgram_imported_contacts_${accountId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveImportedContacts(accountId: string, rows: ImportedRow[]) {
  try {
    localStorage.setItem(`bizgram_imported_contacts_${accountId}`, JSON.stringify(rows));
  } catch {}
}

function clearImportedContacts(accountId: string) {
  try {
    localStorage.removeItem(`bizgram_imported_contacts_${accountId}`);
  } catch {}
}

function decodeTableBuffer(arrayBuffer: ArrayBuffer): string {
  const utf8Text = new TextDecoder("utf-8").decode(arrayBuffer);
  if (utf8Text.includes("\uFFFD")) {
    return new TextDecoder("windows-1251").decode(arrayBuffer);
  }
  return utf8Text;
}

interface Props {
  open: boolean;
  accountId: string | null | undefined;
  accounts?: string[];
  allAccountIds: string[];
  scripts?: BulkScriptItem[];
  runStates: Record<string, BulkRunState>;
  onSelectAccount: (accountId: string) => void;
  onStart: (accountId: string, cfg: BulkAccountConfig, script: ManualScript) => Promise<void> | void;
  onStop: (accountId: string) => void;
  onClearLogs: (accountId: string) => void;
  onClose: () => void;
}

export function BulkSenderModal({
  open,
  accountId,
  accounts,
  allAccountIds,
  scripts: externalScripts,
  runStates,
  onSelectAccount,
  onStart,
  onStop,
  onClearLogs,
  onClose,
}: Props) {
  const safeAccounts = useMemo(() => {
    const base = allAccountIds && allAccountIds.length > 0 ? allAccountIds : accounts || [];
    if (base.length > 0) return base;
    return accountId ? [accountId] : [];
  }, [allAccountIds, accounts, accountId]);

  const [scripts, setScripts] = useState<ManualScript[]>(externalScripts || []);
  const [cfg, setCfg] = useState<BulkAccountConfig>(() =>
    accountId ? loadBulkConfig(accountId) : loadBulkConfig("default")
  );
  const [contacts, setContacts] = useState<ImportedRow[]>(() =>
    accountId ? loadImportedContacts(accountId) : []
  );
  const [showContactsList, setShowContactsList] = useState<boolean>(false);
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [distributing, setDistributing] = useState(false);
  const [checkingAll, setCheckingAll] = useState(false);
  const [accountStates, setAccountStates] = useState<Record<string, AccountSendState>>(() =>
    loadAccountStates(safeAccounts)
  );

  useEffect(() => {
    if (!open) return;
    setError("");
    setInfoMsg("");
    setAccountStates(loadAccountStates(safeAccounts));
    if (accountId) {
      setContacts(loadImportedContacts(accountId));
    } else {
      setContacts([]);
    }
    invoke<ManualScript[]>("get_scripts")
      .then((list) => {
        const usable = (list || []).filter((s) => s.response_text.trim().length > 0);
        setScripts(usable.length > 0 ? usable : externalScripts || []);
        if (accountId) {
          const loaded = loadBulkConfig(accountId);
          if (!loaded.scriptId && usable.length > 0) {
            const firstMsg = usable.find(
              (s) =>
                s.name.toLowerCase().includes("первое соо") ||
                s.name.toLowerCase().includes("1 соо")
            );
            loaded.scriptId = (firstMsg || usable[0]).id;
          }
          setCfg(loaded);
        }
      })
      .catch(() => {
        if (externalScripts?.length) setScripts(externalScripts);
      });
  }, [open, accountId, safeAccounts, externalScripts]);

  const activeRun = accountId ? runStates[accountId] : undefined;
  useEffect(() => {
    if (!open || !accountId) return;
    if (activeRun?.running) {
      setCfg(loadBulkConfig(accountId));
    }
  }, [open, accountId, activeRun?.sent, activeRun?.running]);

  if (!open) return null;

  const updateCfg = (patch: Partial<BulkAccountConfig>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    if (accountId) saveBulkConfig(accountId, next);
  };

  const persistStates = (next: Record<string, AccountSendState>) => {
    setAccountStates(next);
    saveAccountStates(next);
  };

  const parsedUsernames = parseUsernamesList(cfg.usernamesText);
  const selectedScript = scripts.find((s) => s.id === cfg.scriptId) || scripts[0];
  const isRunning = Boolean(activeRun?.running);

  const countsByAccount: Record<string, number> = {};
  for (const id of safeAccounts) {
    const sourceText = id === accountId ? cfg.usernamesText : loadBulkConfig(id).usernamesText;
    countsByAccount[id] = parseUsernamesList(sourceText).length;
  }

  const activeSendableAccounts = safeAccounts.filter((acc) => {
    const st = accountStates[acc];
    return (st ? st.enabled : true) && !isAccountBlocked(st);
  });

  const handleToggleEnabled = (acc: string) => {
    const prev = accountStates[acc] || { accountId: acc, enabled: true, health: "unknown" as const };
    if (isAccountBlocked(prev)) return;
    persistStates({
      ...accountStates,
      [acc]: { ...prev, enabled: !prev.enabled },
    });
  };

  const handleCheckAccount = async (acc: string) => {
    setInfoMsg(`Проверяю ${acc}...`);
    const probed = await probeAccountHealth(acc);
    persistStates({ ...accountStates, [acc]: probed });
    setInfoMsg(`${acc}: ${probed.reason || probed.health}`);
  };

  const handleCheckAll = async () => {
    setCheckingAll(true);
    setInfoMsg("Проверяю все аккаунты...");
    try {
      const next: Record<string, AccountSendState> = { ...accountStates };
      for (const acc of safeAccounts) {
        next[acc] = await probeAccountHealth(acc);
      }
      persistStates(next);
      const bannedCount = safeAccounts.filter((a) => next[a]?.health === "banned").length;
      setInfoMsg(
        bannedCount > 0
          ? `Проверка завершена. В бане: ${bannedCount} — они отключены от рассылки.`
          : "Проверка завершена."
      );
    } finally {
      setCheckingAll(false);
    }
  };

  const handleClearBase = () => {
    if (!accountId || (parsedUsernames.length === 0 && contacts.length === 0)) return;
    if (!window.confirm(`Удалить базу для ${accountId} (${parsedUsernames.length} записей)?`)) return;
    setError("");
    updateCfg({ usernamesText: "" });
    clearImportedContacts(accountId);
    setContacts([]);
    setShowContactsList(false);
    setInfoMsg(`База и контакты для ${accountId} очищены`);
  };

  const handleCopyPhonesAndNames = async () => {
    if (contacts.length === 0) return;
    const lines = contacts.map((c) =>
      [c.username || "—", c.phone || "нет номера", c.fullName || "без ФИО"].join(" | ")
    );
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setInfoMsg(`Скопировано записей (username | телефон | ФИО): ${lines.length}`);
    } catch {
      setError("Не удалось скопировать в буфер обмена");
    }
  };

  const handleImportTxt = async () => {
    setError("");
    setInfoMsg("");
    try {
      const file = await new Promise<File | null>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".csv,.txt,.tsv";
        input.onchange = () => resolve(input.files?.[0] || null);
        input.oncancel = () => resolve(null);
        input.click();
      });

      if (file) {
        const arrayBuffer = await file.arrayBuffer();
        const tableText = decodeTableBuffer(arrayBuffer);
        const parsedRows = parseTableRows(tableText);
        const imported = parsedRows
          .map((r) => r.username.replace(/^@+/, "").trim())
          .filter(Boolean);

        if (imported.length === 0) {
          setError("В выбранном файле не найдено ни одного корректного @username");
          return;
        }

        if (accountId) {
          const prevContacts = loadImportedContacts(accountId);
          const byHandle = new Map<string, ImportedRow>();
          for (const item of [...prevContacts, ...parsedRows]) {
            const key = item.username.toLowerCase();
            if (!key) continue;
            const existingItem = byHandle.get(key);
            const cleanFullName =
              item.fullName && !/^\?+$/.test(item.fullName.replace(/\s+/g, ""))
                ? item.fullName
                : existingItem?.fullName || "";
            byHandle.set(key, {
              username: item.username,
              phone: item.phone || existingItem?.phone || "",
              fullName: cleanFullName,
            });
          }
          const mergedContacts = Array.from(byHandle.values());
          saveImportedContacts(accountId, mergedContacts);
          setContacts(mergedContacts);
        }

        const existing = parseUsernamesList(cfg.usernamesText);
        const merged = parseUsernamesList([...existing, ...imported].join("\n"));
        updateCfg({ usernamesText: merged.map((u) => `@${u}`).join("\n") });
        const withPhoneCount = parsedRows.filter((r) => Boolean(r.phone)).length;
        const withNameCount = parsedRows.filter((r) => Boolean(r.fullName)).length;
        setInfoMsg(
          `Загружено: ${imported.length} (тел.: ${withPhoneCount}, ФИО: ${withNameCount}, всего в очереди: ${merged.length})`
        );
        return;
      }

      const content = await invoke<string | null>("import_usernames_from_txt");
      if (!content) return;
      const parsedRows = parseTableRows(content);
      const imported = parsedRows.length
        ? parsedRows.map((r) => r.username.replace(/^@+/, "").trim()).filter(Boolean)
        : parseUsernamesList(content);
      if (imported.length === 0) {
        setError("В выбранном файле не найдено ни одного корректного @username");
        return;
      }
      const existing = parseUsernamesList(cfg.usernamesText);
      const merged = parseUsernamesList([...existing, ...imported].join("\n"));
      updateCfg({ usernamesText: merged.map((u) => `@${u}`).join("\n") });
      setInfoMsg(`Загружено из файла: ${imported.length} (всего в очереди: ${merged.length})`);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleDistributeEvenly = async () => {
    setError("");
    setInfoMsg("");
    const targets = activeSendableAccounts.length > 0 ? activeSendableAccounts : safeAccounts;
    if (targets.length === 0) {
      setError("Нет доступных аккаунтов для распределения");
      return;
    }
    const base = parseUsernamesList(cfg.usernamesText);
    if (base.length === 0) {
      setError("Сначала вставьте или импортируйте (.csv / .txt) базу @username");
      return;
    }
    setDistributing(true);
    try {
      let ordered = [...base];
      const userInstr = (cfg.aiInstruction || "").trim();
      if (userInstr) {
        try {
          const prompt = `Ты распределяешь базу Telegram @username по аккаунтам (${targets.join(", ")}).\nИнструкция пользователя: ${userInstr}\n\nОтсортируй/отфильтруй список ниже строго по инструкции. Верни ТОЛЬКО @username по одному в строке без комментариев и нумерации:\n\n${base.map((u) => `@${u}`).join("\n")}`;
          const aiPromise = invoke<string>("ai_assistant_chat", {
            userMessage: prompt,
            history: [],
            includeScripts: false,
          });
          const timeoutPromise = new Promise<string>((_, reject) =>
            setTimeout(() => reject(new Error("AI timeout")), 15000)
          );
          const aiRaw = await Promise.race([aiPromise, timeoutPromise]);
          const aiParsed = parseUsernamesList(aiRaw);
          if (aiParsed.length > 0) {
            ordered = aiParsed;
          }
        } catch {}
      }

      const buckets: Record<string, string[]> = {};
      for (const id of targets) buckets[id] = [];
      ordered.forEach((u, idx) => {
        const target = targets[idx % targets.length];
        buckets[target].push(u);
      });

      for (const id of targets) {
        const existingCfg = loadBulkConfig(id);
        saveBulkConfig(id, {
          ...existingCfg,
          scriptId: existingCfg.scriptId || selectedScript?.id || "",
          usernamesText: buckets[id].map((u) => `@${u}`).join("\n"),
          aiInstruction: cfg.aiInstruction || existingCfg.aiInstruction || "",
        });
      }

      if (accountId) {
        setCfg(loadBulkConfig(accountId));
      }
      const summary = targets.map((id) => `${id}: ${buckets[id].length}`).join(", ");
      setInfoMsg(`✅ База (${ordered.length}) распределена поровну — ${summary}`);
    } finally {
      setDistributing(false);
    }
  };

  const handleStart = () => {
    setError("");
    if (!accountId) {
      setError("Сначала выберите аккаунт");
      return;
    }
    const st = accountStates[accountId];
    if ((st && !st.enabled) || isAccountBlocked(st)) {
      setError(`Аккаунт ${accountId} отключён или в бане. Включите «Слать» на рабочем аккаунте.`);
      return;
    }
    if (parsedUsernames.length === 0) {
      setError("Добавьте хотя бы один корректный @username в базу");
      return;
    }
    if (!selectedScript || !selectedScript.response_text.trim()) {
      setError("Выберите скрипт в списке (или создайте его в Bizgram / ИИ)");
      return;
    }
    const minSec = Math.max(1, Math.min(3600, Math.round(cfg.delayMinSec || 1)));
    const maxSec = Math.max(minSec, Math.min(3600, Math.round(cfg.delayMaxSec || minSec)));
    const cleanCfg: BulkAccountConfig = {
      ...cfg,
      scriptId: selectedScript.id,
      delayMinSec: minSec,
      delayMaxSec: maxSec,
    };
    saveBulkConfig(accountId, cleanCfg);
    setCfg(cleanCfg);
    void onStart(accountId, cleanCfg, selectedScript);
  };

  const withPhoneTotal = contacts.filter((c) => Boolean(c.phone)).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: "740px", maxWidth: "96vw", maxHeight: "92vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" }}>
          <h3 style={{ margin: 0 }}>📨 Рассылка по базе юзернеймов</h3>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ fontSize: "12px", opacity: 0.8 }}>
              Аккаунт: <strong>{accountId || "не выбран"}</strong>
            </span>
            <button type="button" className="btn small secondary" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        {safeAccounts.length > 0 && (
          <BulkAccountHealthBar
            accounts={safeAccounts}
            activeAccount={accountId || safeAccounts[0]}
            countsByAccount={countsByAccount}
            states={accountStates}
            checkingAll={checkingAll}
            onSelectAccount={(id) => onSelectAccount(id)}
            onToggleEnabled={handleToggleEnabled}
            onCheckAccount={(acc) => void handleCheckAccount(acc)}
            onCheckAll={() => void handleCheckAll()}
          />
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "8px", gap: "8px", flexWrap: "wrap" }}>
          <span style={{ fontSize: "12px", opacity: 0.85 }}>
            База @username для <strong>{accountId || "аккаунта"}</strong> (очередь: <strong>{parsedUsernames.length}</strong>)
          </span>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn small secondary"
              disabled={isRunning || distributing}
              onClick={handleImportTxt}
              title="Загрузить список (username, телефон, ФИО) из .csv, .txt или .tsv файла"
            >
              📂 Импорт (.csv / .txt)
            </button>
            {safeAccounts.length > 1 && (
              <button
                type="button"
                className="btn small secondary"
                disabled={isRunning || distributing || parsedUsernames.length === 0}
                onClick={handleDistributeEvenly}
                title="Разделить текущую базу поровну между рабочими аккаунтами"
              >
                {distributing ? "⏳ Распределяем..." : "⚖️ Поровну на все акки"}
              </button>
            )}
            <button
              type="button"
              className="btn small secondary"
              disabled={isRunning || distributing || (parsedUsernames.length === 0 && contacts.length === 0)}
              onClick={handleClearBase}
              title="Очистить базу и сохранённые контакты для выбранного аккаунта"
              style={{ color: "#ff7b7b", borderColor: "rgba(255, 107, 107, 0.35)" }}
            >
              🗑 Удалить базу
            </button>
          </div>
        </div>

        <textarea
          rows={9}
          disabled={isRunning}
          placeholder={"@username1\n@username2\nhttps://t.me/username3"}
          value={cfg.usernamesText}
          onChange={(e) => updateCfg({ usernamesText: e.target.value })}
          style={{
            width: "100%",
            minHeight: "185px",
            height: "210px",
            resize: "vertical",
            lineHeight: 1.45,
          }}
        />

        {contacts.length > 0 && (
          <div
            style={{
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "8px",
              padding: "8px 10px",
              fontSize: "12px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span>
                Сохранено контактов: <strong>{contacts.length}</strong> · с телефоном: <strong>{withPhoneTotal}</strong>
              </span>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  className="btn small secondary"
                  onClick={() => setShowContactsList((prev) => !prev)}
                >
                  {showContactsList ? "Скрыть тел. и ФИО" : "Показать тел. и ФИО"}
                </button>
                <button
                  type="button"
                  className="btn small secondary"
                  onClick={handleCopyPhonesAndNames}
                >
                  📋 Копировать тел. и ФИО
                </button>
              </div>
            </div>

            {showContactsList && (
              <div style={{ maxHeight: "120px", overflowY: "auto", marginTop: "8px", lineHeight: 1.5 }}>
                {contacts.slice(0, 100).map((item, idx) => (
                  <div key={`${item.username}_${idx}`}>
                    <strong>{item.username || "—"}</strong> · {item.phone || "нет номера"} · {item.fullName || "без ФИО"}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <label>
          Инструкция для ИИ (при распределении базы и перефразировке сообщений)
          <textarea
            rows={2}
            disabled={isRunning}
            placeholder="Например: пиши максимально кратко и по-дружески; при распределении сначала ставь юзеров без цифр"
            value={cfg.aiInstruction || ""}
            onChange={(e) => updateCfg({ aiInstruction: e.target.value })}
          />
        </label>

        <label>
          Скрипт для отправки
          <select
            disabled={isRunning}
            value={selectedScript?.id || ""}
            onChange={(e) => updateCfg({ scriptId: e.target.value })}
          >
            {scripts.length === 0 && <option value="">Нет скриптов — создайте в Bizgram / ИИ</option>}
            {scripts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

                {selectedScript && (
          <textarea
            readOnly
            value={selectedScript.response_text}
            style={{
              width: "100%",
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "8px",
              padding: "8px 10px",
              fontSize: "12px",
              lineHeight: 1.45,
              whiteSpace: "pre-wrap",
              minHeight: "85px",
              height: "110px",
              resize: "vertical",
              overflowY: "auto",
              color: "inherit",
            }}
          />
        )}


        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
          <label>
            Таймер от (сек)
            <input
              type="number"
              min={1}
              max={3600}
              disabled={isRunning}
              value={cfg.delayMinSec}
              onChange={(e) => updateCfg({ delayMinSec: Number(e.target.value) || 1 })}
            />
          </label>
          <label>
            Таймер до (сек)
            <input
              type="number"
              min={1}
              max={3600}
              disabled={isRunning}
              value={cfg.delayMaxSec}
              onChange={(e) => updateCfg({ delayMaxSec: Number(e.target.value) || 1 })}
            />
          </label>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            disabled={isRunning}
            checked={cfg.paraphrase}
            onChange={(e) => updateCfg({ paraphrase: e.target.checked })}
          />
          <span>Перефразировать скрипт через ИИ перед отправкой каждому юзеру</span>
        </label>

        {activeRun && (activeRun.running || activeRun.logs.length > 0) && (
          <div
            style={{
              background: "rgba(0,0,0,0.28)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "8px",
              padding: "8px 10px",
              fontSize: "12px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
              <span>
                Статус:{" "}
                <strong>
                  {activeRun.running
                    ? activeRun.countdownSec && activeRun.countdownSec > 0
                      ? `Ждём ${activeRun.countdownSec} сек...`
                      : `Отправка @${activeRun.currentUsername || "..."}`
                    : "Остановлено / Завершено"}
                </strong>
              </span>
              <span>
                ✅ {activeRun.sent} / {activeRun.total} · ❌ {activeRun.failed}
              </span>
            </div>
            <div style={{ maxHeight: "105px", overflowY: "auto", lineHeight: 1.45, opacity: 0.9 }}>
              {activeRun.logs.slice(-25).map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        )}

        {infoMsg && <div style={{ fontSize: "12px", color: "#4ade80" }}>{infoMsg}</div>}
        {error && <div className="error-text">{error}</div>}

        <div className="modal-actions" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {!isRunning ? (
              <>
                <button type="button" className="btn primary" onClick={handleStart}>
                  ▶ Старт
                </button>
                {activeSendableAccounts.length > 1 && (
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => {
                      setError("");
                      setInfoMsg("");
                      let launched = 0;
                      for (const id of activeSendableAccounts) {
                        if (runStates[id]?.running) continue;
                        const accCfg = id === accountId ? cfg : loadBulkConfig(id);
                        const list = parseUsernamesList(accCfg.usernamesText);
                        if (list.length === 0) continue;
                        const scr = scripts.find((s) => s.id === accCfg.scriptId) || selectedScript;
                        if (!scr || !scr.response_text.trim()) continue;
                        const minSec = Math.max(1, Math.min(3600, Math.round(accCfg.delayMinSec || 1)));
                        const maxSec = Math.max(minSec, Math.min(3600, Math.round(accCfg.delayMaxSec || minSec)));
                        const cleanCfg: BulkAccountConfig = {
                          ...accCfg,
                          scriptId: scr.id,
                          delayMinSec: minSec,
                          delayMaxSec: maxSec,
                        };
                        saveBulkConfig(id, cleanCfg);
                        void onStart(id, cleanCfg, scr);
                        launched++;
                      }
                      if (launched === 0) {
                        setError("Нет рабочих аккаунтов с непустой базой @username и выбранным скриптом");
                      } else {
                        setInfoMsg(`🚀 Запущена рассылка по рабочим аккаунтам (запущено акков: ${launched})`);
                      }
                    }}
                    title="Запустить рассылку по базе для всех включённых аккаунтов без бана"
                  >
                    🚀 Старт (все акки: {activeSendableAccounts.length})
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className="btn"
                style={{ background: "#dc2626", color: "#fff" }}
                onClick={() => accountId && onStop(accountId)}
              >
                ⏹ Стоп
              </button>
            )}
            {!isRunning && activeRun && activeRun.logs.length > 0 && accountId && (
              <button type="button" className="btn secondary" onClick={() => onClearLogs(accountId)}>
                Очистить лог
              </button>
            )}
          </div>
          <button type="button" className="btn secondary" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
