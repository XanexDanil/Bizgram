import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AccountSwitcher } from "./components/AccountSwitcher";
import { AccountSettingsModal } from "./components/AccountSettingsModal";
import { SideDrawer } from "./components/SideDrawer";
import { ContactsModal } from "./components/ContactsModal";
import { QuickScriptModal } from "./components/QuickScriptModal";
import { BulkSenderModal, type BulkAccountConfig, type BulkRunState, loadBulkConfig, parseUsernamesList, saveBulkConfig } from "./components/BulkSenderModal";
import { ScreenshotAiModal } from "./components/ScreenshotAiModal";
import { WebSiteAiModal } from "./components/WebSiteAiModal";
import { PanelProfilesModal, loadActivePanelId, loadPanelProfiles, saveActivePanelId } from "./components/PanelProfilesModal";
import { ActiveLeadTask, TwoStepLeadWorkflow, WatchedLinkTask } from "./services/twoStepWorkflow";
import {
  type AccountHealthStatus,
  isPrivacyPremiumError,
  loadAccountHealthMap,
  parseSpamBotText,
  saveAccountHealthMap,
} from "./services/accountHealthCheck";
import { analyzeAndDraftReply, buildRecentTurns } from "./services/replyAdvisor";
import { findImportedContact, normalizePhoneForPanel, splitFullName } from "./services/importedContactResolver";
import { LinkVisitArtifactResult, runLinkVisitAutomation } from "./services/linkVisitAutomation";
import { type Lang, tr } from "./i18n";
import { AI_ANALYZER_CHAT_ID, AI_CHAT_ID, ChatList } from "./components/ChatList";
import { ChatWindow } from "./components/ChatWindow";
import { BotControlPanel } from "./components/BotControlPanel";
import type {
  AccountInfo,
  AccountSettingsPrefs,
  ActiveSessionItem,
  AiAnalysisResult,
  AiChatTurn,
  BotLogEvent,
  ChatMessage,
  ChatSummary,
  MediaAttachment,
  ProxyConfig,
  ScreenshotPromptContext,
  StickerItem,
  UserProfileInfo,
} from "./types";

interface TdLibUpdateEvent {
  account_id: string;
  payload: Record<string, any>;
}

const SAVED_ACCOUNTS_KEY = "tg_saved_accounts";
const AI_CHAT_STORAGE_KEY = "tg_ai_chat_history";
const DELETED_CHATS_KEY = "tg_deleted_chats";
const DEFAULT_ABUSE_KEYWORDS = "иди нахуй, нахуй, пошел ты, пошёл ты, кину жалобу, жалоба, в спам, мошенник, скам, отвали, отстань, не пиши мне";

function loadDeletedChats(): Record<string, number[]> {
  try {
    const raw = localStorage.getItem(DELETED_CHATS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function loadAiHistory(): Record<string, ChatMessage[]> {
  try {
    const raw = localStorage.getItem(AI_CHAT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

interface SavedAccountConfig {
  accountId: string;
  apiId: number;
  apiHash: string;
  proxy: ProxyConfig;
}

function loadSavedAccounts(): SavedAccountConfig[] {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAccountConfig(item: SavedAccountConfig) {
  const existing = loadSavedAccounts().filter((a) => a.accountId !== item.accountId);
  localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify([...existing, item]));
}

function updateSavedAccountProxy(accountId: string, proxy: ProxyConfig) {
  const updated = loadSavedAccounts().map((a) =>
    a.accountId === accountId ? { ...a, proxy } : a
  );
  localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(updated));
}

const PREFS_STORAGE_KEY = "tg_account_prefs";

function loadSavedPrefs(): AccountSettingsPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      return {
        autoDownloadMedia: true,
        markReadOnOpen: true,
        sendByEnter: true,
        aiAutoReplyPrivate: false,
  aiAutoAnalyzeIncoming: true,
        screenshotAskAfterScript: true,
        screenshotFolderPath: "%USERPROFILE%\\Desktop\\tg-screenshots",
        screenshotDisabledScriptIds: [],
        webSiteUrl: "https://www.google.com",
        webSiteAiInstructions: "",
        ...JSON.parse(raw),
      };
    }
  } catch {}
  return {
    autoDownloadMedia: true,
    markReadOnOpen: true,
    sendByEnter: true,
    aiAutoReplyPrivate: false,
  aiAutoAnalyzeIncoming: true,
    screenshotAskAfterScript: true,
    screenshotFolderPath: "%USERPROFILE%\\Desktop\\tg-screenshots",
    screenshotDisabledScriptIds: [],
    webSiteUrl: "https://www.google.com",
    webSiteAiInstructions: "",
  };
}

function playNotificationSound() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.14, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };
    playTone(587.33, now, 0.11);
    playTone(880, now + 0.09, 0.16);
    setTimeout(() => ctx.close().catch(() => {}), 500);
  } catch {}
}

function isInArchiveChatList(chat: Record<string, any>): boolean {
  if (!Array.isArray(chat.positions)) return false;
  return chat.positions.some(
    (p: any) =>
      p.list?.["@type"] === "chatListArchive" &&
      p.order !== undefined &&
      String(p.order) !== "0"
  );
}

function isInMainChatList(chat: Record<string, any>): boolean {
  if (!Array.isArray(chat.positions)) return false;
  return chat.positions.some(
    (p: any) =>
      p.list?.["@type"] === "chatListMain" &&
      p.order !== undefined &&
      String(p.order) !== "0"
  );
}

function formatUserStatus(status?: Record<string, any>): string {
  if (!status) return "";
  const t = status["@type"];
  if (t === "userStatusOnline") return "в сети";
  if (t === "userStatusRecently") return "был(а) недавно";
  if (t === "userStatusLastWeek") return "был(а) на этой неделе";
  if (t === "userStatusLastMonth") return "был(а) в этом месяце";
  if (t === "userStatusOffline" && status.was_online) {
    const d = new Date(status.was_online * 1000);
    const now = new Date();
    const hm = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return `был(а) в сети в ${hm}`;
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      d.getFullYear() === yesterday.getFullYear() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getDate() === yesterday.getDate();
    if (isYesterday) return `был(а) в сети вчера в ${hm}`;
    const dm = d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
    return `был(а) в сети ${dm} в ${hm}`;
  }
  return "";
}

function formatUnixTime(ts?: number): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function extractMedia(msg: Record<string, any>): MediaAttachment | undefined {
  const c = msg.content;
  if (!c) return undefined;
  if (c["@type"] === "messagePhoto" && c.photo?.sizes?.length) {
    const best = c.photo.sizes[c.photo.sizes.length - 1];
    if (best?.photo?.id) {
      return {
        kind: "photo",
        fileId: best.photo.id,
        mimeType: "image/jpeg",
        localPath: best.photo.local?.is_downloading_completed ? best.photo.local.path : undefined,
      };
    }
  }
  if (c["@type"] === "messageVideo" && c.video?.video?.id) {
    return {
      kind: "video",
      fileId: c.video.video.id,
      fileName: c.video.file_name,
      mimeType: c.video.mime_type || "video/mp4",
      localPath: c.video.video.local?.is_downloading_completed ? c.video.video.local.path : undefined,
    };
  }
  if (c["@type"] === "messageDocument" && c.document?.document?.id) {
    return {
      kind: "document",
      fileId: c.document.document.id,
      fileName: c.document.file_name,
      mimeType: c.document.mime_type || "application/octet-stream",
      localPath: c.document.document.local?.is_downloading_completed ? c.document.document.local.path : undefined,
    };
  }
  if (c["@type"] === "messageSticker" && c.sticker) {
    const fmt = c.sticker.format?.["@type"] || "";
    const isWebm = fmt === "stickerFormatWebm";
    const isTgs = fmt === "stickerFormatTgs";
    const targetFile = c.sticker.sticker?.id ? c.sticker.sticker : c.sticker.thumbnail?.file;
    if (targetFile?.id) {
      return {
        kind: "sticker",
        fileId: targetFile.id,
        mimeType: isWebm ? "video/webm" : isTgs ? "application/x-tgsticker" : "image/webp",
        emoji: c.sticker.emoji || "🎭",
        setId: c.sticker.set_id ? String(c.sticker.set_id) : undefined,
        localPath: targetFile.local?.is_downloading_completed ? targetFile.local.path : undefined,
      };
    }
  }
  return undefined;
}

function formatMessage(msg: Record<string, any>): ChatMessage {
  const media = extractMedia(msg);
  let baseText = msg.content?.text?.text || msg.content?.caption?.text || "";
  if (!baseText && msg.content?.["@type"] === "messageAnimatedEmoji") {
    baseText = msg.content?.emoji || msg.content?.animated_emoji?.sticker?.emoji || "😀";
  }
  if (!baseText && !media) {
    baseText = `[${msg.content?.["@type"] || "media"}]`;
  }
  const sendState = msg.sending_state?.["@type"];
  const suffix =
    sendState === "messageSendingStatePending"
      ? " ⏳"
      : sendState === "messageSendingStateFailed"
      ? " ❌"
      : "";
  return {
    id: msg.id,
    sender: msg.is_outgoing ? "Вы" : "Собеседник",
    text: `${baseText}${suffix}`,
    time: formatUnixTime(msg.date),
    isOutgoing: Boolean(msg.is_outgoing),
    media,
    isEdited: Boolean(msg.edit_date && msg.edit_date > 0),
  };
}

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map<number, ChatMessage>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) {
    const prev = byId.get(m.id);
    if (prev?.media?.dataUrl && m.media && !m.media.dataUrl) {
      m.media.dataUrl = prev.media.dataUrl;
    }
    if (prev?.isDeleted) m.isDeleted = true;
    if (prev?.isEdited) m.isEdited = true;
    byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort((a, b) => a.id - b.id);
}

const PANEL_CREDS_STORAGE_KEY = "bizgram_active_panel_creds_v1";

interface SavedPanelCreds {
  panelId?: string;
  url?: string;
  login: string;
  password: string;
}

function loadSavedPanelCreds(): SavedPanelCreds {
  try {
    const raw = localStorage.getItem(PANEL_CREDS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        panelId: parsed.panelId || "",
        url: parsed.url || "",
        login: String(parsed.login || "").trim(),
        password: String(parsed.password || "").trim(),
      };
    }
  } catch {}
  return { panelId: "", url: "", login: "", password: "" };
}

function getPanelCredentials(prefs: AccountSettingsPrefs) {
  const panelUrl = prefs.webSiteUrl?.trim() || "https://egisz.pro/panel/login";
  const instr = prefs.webSiteAiInstructions || "";
  const loginMatch = instr.match(/логин\s*:\s*([^\r\n]+)/i);
  const passMatch = instr.match(/пароль\s*:\s*([^\r\n]+)/i);
  const saved = loadSavedPanelCreds();

  return {
    panelUrl,
    loginVal: saved.login || (loginMatch ? loginMatch[1].trim() : ""),
    passwordVal: saved.password || (passMatch ? passMatch[1].trim() : ""),
  };
}


export default function App() {
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [chatsByAccount, setChatsByAccount] = useState<Record<string, ChatSummary[]>>({});
  const [archiveChatsByAccount, setArchiveChatsByAccount] = useState<Record<string, ChatSummary[]>>({});
  const [folder, setFolder] = useState<"main" | "archive">("main");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [quickScriptOpen, setQuickScriptOpen] = useState(false);
  const [bulkSenderOpen, setBulkSenderOpen] = useState(false);
  const [accountsRailCollapsed, setAccountsRailCollapsed] = useState<boolean>(() => localStorage.getItem("bizgram_rail_collapsed") === "1");
  const [postLoginSecurityAccId, setPostLoginSecurityAccId] = useState<string | null>(null);
  const prevAuthStatesRef = useRef<Record<string, string>>({});
  const revokedHandledRef = useRef<Set<string>>(new Set());
  const [bulkRunsByAccount, setBulkRunsByAccount] = useState<Record<string, BulkRunState>>({});
  const bulkCancelRefs = useRef<Record<string, { cancelled: boolean }>>({});
  const [screenshotModalOpen, setScreenshotModalOpen] = useState(false);
  const [webSiteModalOpen, setWebSiteModalOpen] = useState(false);
  const [panelProfilesModalOpen, setPanelProfilesModalOpen] = useState(false);
  const [leadTasks, setLeadTasks] = useState<ActiveLeadTask[]>([]);
  const [activeLeadTask, setActiveLeadTask] = useState<ActiveLeadTask | null>(null);
  const [watchedLinks, setWatchedLinks] = useState<WatchedLinkTask[]>([]);
  const [linkVisitAlert, setLinkVisitAlert] = useState<(WatchedLinkTask & { artifact?: LinkVisitArtifactResult }) | null>(null);
  const [stackCollapsed, setStackCollapsed] = useState<boolean>(false);
  const [manualLinkModeByTask, setManualLinkModeByTask] = useState<Record<string, boolean>>({});
  const [manualLinkInputByTask, setManualLinkInputByTask] = useState<Record<string, string>>({});
  const capturedVisitIdsRef = useRef<Set<string>>(new Set());
  const linkCheckBusyRef = useRef(false);
  const [screenshotCtx, setScreenshotCtx] = useState<ScreenshotPromptContext | null>(null);

  const upsertLeadTask = (nextTask: ActiveLeadTask) => {
    setActiveLeadTask(nextTask);
    setLeadTasks((prev) => {
      const idx = prev.findIndex((t) => t.id === nextTask.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = nextTask;
        return copy;
      }
      return [...prev, nextTask];
    });
  };

  const patchLeadTaskById = (taskId: string, updater: (prev: ActiveLeadTask) => ActiveLeadTask) => {
    setActiveLeadTask((prev) => (prev && prev.id === taskId ? updater(prev) : prev));
    setLeadTasks((prev) => prev.map((t) => (t.id === taskId ? updater(t) : t)));
  };

  const dismissLeadTaskById = (taskId: string) => {
    setActiveLeadTask((prev) => (prev && prev.id === taskId ? null : prev));
    setLeadTasks((prev) => prev.filter((t) => t.id !== taskId));
  };

  const checkWatchedLinksOnce = async (tasks: WatchedLinkTask[]) => {
    if (linkCheckBusyRef.current || tasks.length === 0) return;
    linkCheckBusyRef.current = true;
    try {
      const now = Date.now();
      for (const task of tasks) {
        if (now - task.startedAt > 30 * 60 * 1000) continue;
        if (task.hasVisited && task.hasClicked) continue;
        try {
          const status = await TwoStepLeadWorkflow.checkLinkVisitStatus({
            panelUrl: task.panelUrl,
            loginVal: task.loginVal,
            passwordVal: task.passwordVal,
            targetLink: task.link,
            targetPhone: task.phone,
          });
          if (status.has_visited || status.has_clicked) {
            const newlyVisited = !task.hasVisited && status.has_visited;
            const newlyClicked = !task.hasClicked && status.has_clicked;
            const detectedAt = status.visited_at || new Date().toLocaleString("ru-RU");
            const updated: WatchedLinkTask = {
              ...task,
              hasVisited: task.hasVisited || status.has_visited,
              hasClicked: task.hasClicked || status.has_clicked,
              visitedAt: status.visited_at ?? task.visitedAt ?? detectedAt,
              clickedAt: status.clicked_at ?? task.clickedAt,
            };
            setWatchedLinks((prev) =>
              prev.map((w) => (w.id === task.id ? updated : w))
            );
            if (newlyVisited || newlyClicked) {
              let artifactRes: LinkVisitArtifactResult | undefined;
              const artifactKey = `${updated.id}:${updated.hasClicked ? "clicked" : "visited"}`;
              if (!capturedVisitIdsRef.current.has(artifactKey)) {
                capturedVisitIdsRef.current.add(artifactKey);
                const meta = chatContactMetaRef.current[`${updated.accountId}:${updated.chatId}`];
                const baseFolder =
                  prefsRef.current.screenshotFolderPath?.trim() ||
                  "%USERPROFILE%\\Desktop\\tg-screenshots";
                try {
                  artifactRes = await runLinkVisitAutomation({
                    task: updated,
                    baseScreenshotFolder: baseFolder,
                    username: meta?.username,
                    onBeforeScreenshot: async () => {
                      setActiveAccountId(updated.accountId);
                      openAndLoadChat(updated.accountId, updated.chatId);
                      await new Promise((r) => setTimeout(r, 450));
                    },
                  });
                } catch (autoErr) {
                  console.error("runLinkVisitAutomation error:", autoErr);
                }
              }
              setLinkVisitAlert({ ...updated, artifact: artifactRes });
            }
          }
        } catch (err) {
          console.error("checkLinkVisitStatus error:", err);
        }
      }
    } finally {
      linkCheckBusyRef.current = false;
    }
  };

  useEffect(() => {
    const active = watchedLinks.filter((w) => !(w.hasVisited && w.hasClicked));
    if (active.length === 0) return;
    const timer = setInterval(() => {
      void checkWatchedLinksOnce(active);
    }, 15000);
    return () => clearInterval(timer);
  }, [watchedLinks]);

  const triggerScreenshotPrompt = (ctx: ScreenshotPromptContext) => {
    if (prefsRef.current.screenshotAskAfterScript === false) return;
    if (ctx.chatId === 777000 || ctx.chatId === 1271266957 || ctx.peerName === "Telegram") return;
    const disabled = prefsRef.current.screenshotDisabledScriptIds || [];
    if (ctx.scriptId && disabled.includes(ctx.scriptId)) return;
    setScreenshotCtx(ctx);
    setScreenshotModalOpen(true);
  };
  const [settingsInitialTab, setSettingsInitialTab] = useState<"profile" | "sessions" | "proxy" | "messages" | "privacy">("profile");
  const [privacyByAccount, setPrivacyByAccount] = useState<Record<string, Record<string, "all" | "contacts" | "nobody">>>({});
  const [securityByAccount, setSecurityByAccount] = useState<Record<string, { has2fa?: boolean; autoDeleteDays?: number; blockedCount?: number }>>({});
  const [blockedUsersByAccount, setBlockedUsersByAccount] = useState<Record<string, Array<{ id: number; name: string; username?: string }>>>({});
  const [openAddTrigger, setOpenAddTrigger] = useState(0);
  const [theme, setTheme] = useState<"dark" | "light">(() => (localStorage.getItem("tg_theme") === "light" ? "light" : "dark"));
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem("tg_lang");
    return saved === "en" || saved === "uk" ? saved : "ru";
  });
  const [previewChat, setPreviewChat] = useState<ChatSummary | null>(null);
  const [avatarUrls, setAvatarUrls] = useState<Record<number, string>>({});
  const [avatarUrlsByAccount, setAvatarUrlsByAccount] = useState<Record<string, Record<number, string>>>({});
  const [usersByAccount, setUsersByAccount] = useState<Record<string, Record<number, UserProfileInfo>>>({});
  const [contactIdsByAccount, setContactIdsByAccount] = useState<Record<string, number[]>>({});
  const [stickersByAccount, setStickersByAccount] = useState<Record<string, StickerItem[]>>({});
  const [searchResultsByAccount, setSearchResultsByAccount] = useState<Record<string, ChatSummary[]>>({});
  const [messagesByChat, setMessagesByChat] = useState<Record<string, ChatMessage[]>>(() => loadAiHistory());
  const [activeChatId, setActiveChatId] = useState<number | null>(null);
  const [serviceBotUsername, setServiceBotUsername] = useState<string>("");
  const [showBotPanel, setShowBotPanel] = useState<boolean>(false);
  const [settingsAccountId, setSettingsAccountId] = useState<string | null>(null);
  const [meByAccount, setMeByAccount] = useState<Record<string, UserProfileInfo>>({});
  const [sessionsByAccount, setSessionsByAccount] = useState<Record<string, ActiveSessionItem[]>>({});
  const [peerProfile, setPeerProfile] = useState<UserProfileInfo | null>(null);
  const [userStatusByAccount, setUserStatusByAccount] = useState<Record<string, Record<number, string>>>({});
  const [connectionStates, setConnectionStates] = useState<Record<string, string>>({});
  const [ipGeoByAccount, setIpGeoByAccount] = useState<Record<string, { ip: string; country: string; country_code: string }>>({});
  const [accountHealthByAccount, setAccountHealthByAccount] = useState<Record<string, AccountHealthStatus>>(() => loadAccountHealthMap());
  const [checkingHealth, setCheckingHealth] = useState<boolean>(false);
  const spamBotChatByAccountRef = useRef<Record<string, number>>({});
  const pendingSendWaitersRef = useRef<Record<string, { resolve: (res: { ok: boolean; code?: number; message?: string; isPremium?: boolean }) => void }>>({});


  const updateAccountHealth = (status: AccountHealthStatus) => {
    setAccountHealthByAccount((prev) => {
      const next = { ...prev, [status.accountId]: status };
      saveAccountHealthMap(next);
      return next;
    });
  };

  const checkAccountHealth = async (accountId: string) => {
    const extra = `health_spambot:${accountId}:${Date.now()}`;
    setAccountHealthByAccount((prev) => {
      const next: Record<string, AccountHealthStatus> = {
        ...prev,
        [accountId]: {
          accountId,
          state: "unknown" as const,
          label: "ПРОВЕРКА...",
          detail: "Запрашиваем @SpamBot...",
          checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
        },
      };
      saveAccountHealthMap(next);
      return next;
    });
    await invoke("send_tdlib_request", {
      accountId,
      requestJson: JSON.stringify({
        "@type": "searchPublicChat",
        username: "SpamBot",
        "@extra": extra,
      }),
    }).catch((e) => {
      updateAccountHealth({
        accountId,
        state: "unavailable",
        label: "НЕДОСТУПЕН",
        detail: String(e),
        checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
      });
    });
  };

  const checkAllAccountsHealth = async (targetAccountId?: string) => {
    setCheckingHealth(true);
    try {
      const list = targetAccountId
        ? accounts.filter((a) => a.account_id === targetAccountId)
        : accounts;
      for (const acc of list) {
        if (acc.auth_state !== "authorizationStateReady") {
          updateAccountHealth({
            accountId: acc.account_id,
            state: "unavailable",
            label: "НЕ АВТОР.",
            detail: `Состояние: ${acc.auth_state}`,
            checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
          });
          continue;
        }
        await checkAccountHealth(acc.account_id);
        await new Promise((r) => setTimeout(r, 400));
      }
    } finally {
      setTimeout(() => setCheckingHealth(false), 1800);
    }
  };

  const refreshIpGeo = (accountId: string) => {
    invoke<{ ip: string; country: string; country_code: string }>("check_account_ip_geo", {
      accountId,
    })
      .then((geo) => {
        if (geo?.ip) {
          setIpGeoByAccount((prev) => ({ ...prev, [accountId]: geo }));
        }
      })
      .catch(console.error);
  };
  const [proxyConfigsByAccount, setProxyConfigsByAccount] = useState<Record<string, ProxyConfig>>(() => {
    const map: Record<string, ProxyConfig> = {};
    for (const acc of loadSavedAccounts()) {
      map[acc.accountId] = acc.proxy;
    }
    return map;
  });
  const [botLogs, setBotLogs] = useState<BotLogEvent[]>([]);
  const [prefs, setPrefs] = useState<AccountSettingsPrefs>(() => loadSavedPrefs());
  const [toast, setToast] = useState<{ accountId: string; chatId: number; title: string; text: string } | null>(null);
  const activeChatIdRef = useRef<number | null>(null);
  const downloadedAvatarIdsRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("tg_theme", theme);
  }, [theme]);
  useEffect(() => {
    localStorage.setItem("tg_lang", lang);
  }, [lang]);
  activeChatIdRef.current = activeChatId;
  const chatsByAccountRef = useRef(chatsByAccount);
  const knownChatsRef = useRef<Record<string, ChatSummary>>({});
  const userInteractedChatsRef = useRef<Set<string>>(new Set());
  const deletedChatsRef = useRef<Record<string, number[]>>(loadDeletedChats());
  const messagesByChatRef = useRef(messagesByChat);
  messagesByChatRef.current = messagesByChat;
  const meByAccountRef = useRef(meByAccount);
  meByAccountRef.current = meByAccount;
  const usersByAccountRef = useRef(usersByAccount);
  usersByAccountRef.current = usersByAccount;
  chatsByAccountRef.current = chatsByAccount;

  const updatePrefs = (next: AccountSettingsPrefs) => {
    setPrefs(next);
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
  };

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const searchIdsRef = useRef<Set<number>>(new Set());
  const pendingPhonesRef = useRef<Record<string, string>>({});
  const pendingQuickSendRef = useRef<Record<string, { accountId: string; text: string; username: string; scriptId?: string; scriptName?: string; silent?: boolean; onResult?: (ok: boolean, errMsg?: string) => void }>>({});
  const chatContactMetaRef = useRef<Record<string, { username?: string; fullName?: string; phone?: string }>>({});
  const restoredRef = useRef(false);
  const repliedMsgIdsRef = useRef<Set<number>>(new Set());
  const locallyDeletedIdsRef = useRef<Set<number>>(new Set());

  const refreshAccounts = async () => {
    const list = await invoke<AccountInfo[]>("list_accounts");
    setAccounts(list);
    if (!activeAccountId && list.length > 0) {
      setActiveAccountId(list[0].account_id);
    }
  };

  const loadMediaDataUrl = async (accountId: string, fileId: number, path: string, mime = "image/jpeg") => {
    try {
      const b64 = await invoke<string>("read_local_file_base64", { path });
      const dataUrl = `data:${mime};base64,${b64}`;
      setAvatarUrls((prev) => ({ ...prev, [fileId]: dataUrl }));
      setAvatarUrlsByAccount((prev) => ({
        ...prev,
        [accountId]: { ...(prev[accountId] || {}), [fileId]: dataUrl },
      }));
      setMessagesByChat((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(next)) {
          if (!key.startsWith(`${accountId}:`)) continue;
          next[key] = next[key].map((m) =>
            m.media?.fileId === fileId ? { ...m, media: { ...m.media, localPath: path, dataUrl } } : m
          );
        }
        return next;
      });
    } catch {
      // ignore huge files
    }
  };

  const ensureSmallFileDownloaded = (accountId: string, fileObj?: any) => {
    if (!fileObj?.id) return;
    if (fileObj.local?.is_downloading_completed && fileObj.local.path) {
      if (!downloadedAvatarIdsRef.current.has(fileObj.id)) {
        downloadedAvatarIdsRef.current.add(fileObj.id);
        loadMediaDataUrl(accountId, fileObj.id, fileObj.local.path, "image/webp");
      }
    } else if (!downloadedAvatarIdsRef.current.has(fileObj.id)) {
      downloadedAvatarIdsRef.current.add(fileObj.id);
      invoke("send_tdlib_request", {
        accountId,
        requestJson: JSON.stringify({
          "@type": "downloadFile",
          file_id: fileObj.id,
          priority: 10,
          offset: 0,
          limit: 0,
          synchronous: false,
        }),
      }).catch(console.error);
    }
  };

  const triggerMediaDownloads = (accountId: string, list: ChatMessage[]) => {
    for (const m of list) {
      if (!m.media) continue;
      if (m.media.localPath) {
        if (!m.media.dataUrl) {
          loadMediaDataUrl(accountId, m.media.fileId, m.media.localPath, m.media.mimeType);
        }
      } else if (prefsRef.current.autoDownloadMedia) {
        invoke("send_tdlib_request", {
          accountId,
          requestJson: JSON.stringify({
            "@type": "downloadFile",
            file_id: m.media.fileId,
            priority: 1,
            offset: 0,
            limit: 0,
            synchronous: false,
          }),
        }).catch(console.error);
      }
    }
  };

  const openAndLoadChat = (accountId: string, chatId: number, userId?: number) => {
    if (chatId !== -999001 && chatId !== -999002 && chatId !== -999003) {
      userInteractedChatsRef.current.add(`${accountId}:${chatId}`);
    }
    setShowBotPanel(false);
    setActiveChatId(chatId);
    setPeerProfile(null);
    if (prefsRef.current.markReadOnOpen && !prefsRef.current.ghostMode && chatId !== -999001 && chatId !== -999002 && chatId !== -999003) {
      setChatsByAccount((prev) => ({
        ...prev,
        [accountId]: (prev[accountId] || []).map((c) =>
          c.id === chatId ? { ...c, unreadCount: 0 } : c
        ),
      }));
    }
    if (chatId < 0 && (chatId === -999001 || chatId === -999002 || chatId === -999003)) return;
    if (userId) {
      invoke("send_tdlib_request", {
        accountId,
        requestJson: JSON.stringify({ "@type": "getUser", user_id: userId, "@extra": "peer_info" }),
      }).catch(console.error);
    }

    invoke("send_tdlib_request", {
      accountId,
      requestJson: JSON.stringify({ "@type": "openChat", chat_id: chatId }),
    }).catch(console.error);
    invoke("send_tdlib_request", {
      accountId,
      requestJson: JSON.stringify({
        "@type": "getChatHistory",
        chat_id: chatId,
        from_message_id: 0,
        offset: 0,
        limit: 50,
        only_local: false,
        "@extra": `init_hist:${chatId}:0`,
      }),
    }).catch(console.error);
  };

  const refreshAccountDetails = (accountId: string) => {
    invoke("send_tdlib_request", {
      accountId,
      requestJson: JSON.stringify({ "@type": "getMe", "@extra": "me_info" }),
    }).catch(console.error);
    invoke("send_tdlib_request", {
      accountId,
      requestJson: JSON.stringify({ "@type": "getActiveSessions" }),
    }).catch(console.error);
  };

  useEffect(() => {
    const restoreSavedAccounts = async () => {
      if (restoredRef.current) return;
      restoredRef.current = true;
      const saved = loadSavedAccounts();
      const running = await invoke<AccountInfo[]>("list_accounts").catch(() => []);
      const runningIds = new Set(running.map((a) => a.account_id));
      for (const acc of saved) {
        if (!runningIds.has(acc.accountId)) {
          await invoke("start_account", {
            accountId: acc.accountId,
            apiId: acc.apiId,
            apiHash: acc.apiHash,
            proxy: acc.proxy,
          }).catch(console.error);
        }
      }
      await refreshAccounts().catch(console.error);
    };
    restoreSavedAccounts();

    const unlistenTd = listen<TdLibUpdateEvent>("tdlib-update", (event) => {
      const { account_id, payload } = event.payload;
      const type = payload["@type"];

      if (type === "error") {
        console.error(`[${account_id}] TDLib error:`, payload.code, payload.message);
        const extra = typeof payload["@extra"] === "string" ? payload["@extra"] : "";
        if (extra.startsWith("quick_send:") && pendingQuickSendRef.current[extra]) {
          const item = pendingQuickSendRef.current[extra];
          delete pendingQuickSendRef.current[extra];
          if (item.onResult) item.onResult(false, payload.message);
          if (!item.silent) {
            alert(`Не удалось найти @${item.username}: ${payload.message}`);
          }
        } else if (payload.message === "FRESH_RESET_AUTHORISATION_FORBIDDEN") {
          alert("Telegram запрещает завершать другие сессии первые ~24 часа после входа с нового устройства. Попробуйте позже.");
        } else if (
          payload.code === 401 ||
          /SESSION_REVOKED|AUTH_KEY_UNREGISTERED|USER_DEACTIVATED|AUTH_KEY_DUPLICATED/i.test(String(payload.message || ""))
        ) {
          if (!revokedHandledRef.current.has(account_id)) {
            revokedHandledRef.current.add(account_id);
            const saved = loadSavedAccounts().filter((a) => a.accountId !== account_id);
            localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(saved));
            invoke("stop_account", { accountId: account_id }).catch(() => {});
            setAccounts((prev) => {
              const next = prev.filter((a) => a.account_id !== account_id);
              setActiveAccountId((cur) => (cur === account_id ? (next[0]?.account_id || null) : cur));
              return next;
            });
            setToast({
              accountId: account_id,
              chatId: 0,
              title: `⚠️ Аккаунт ${account_id} удалён`,
              text: "Сессия была отозвана или аккаунт отключён.",
            });
            setTimeout(() => setToast(null), 5000);
          }
        } else if (payload.code === 500 && String(payload.message || "").includes("Request aborted")) {
          // тихо игнорируем отменённые запросы при закрытии/переключении сессии
        } else if (payload.code >= 400) {
          const msgStr = String(payload.message || "");
          const isFlood = /FLOOD_WAIT|FLOOD_PREMIUM_WAIT/i.test(msgStr);
          const isFrozen = /FROZEN|USER_DEACTIVATED|ACCOUNT_RESTRICTED/i.test(msgStr);
          if (isFlood || isFrozen) {
            updateAccountHealth({
              accountId: account_id,
              state: isFrozen ? "frozen" : "flood_wait",
              label: isFrozen ? "МОРОЗ" : "FLOOD WAIT",
              detail: msgStr,
              checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
            });
          }
          if (extra.startsWith("health_spambot:")) {
            updateAccountHealth({
              accountId: account_id,
              state: isFrozen ? "frozen" : "unavailable",
              label: isFrozen ? "МОРОЗ" : "НЕДОСТУПЕН",
              detail: msgStr || "SpamBot недоступен",
              checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
            });
          } else if (isPrivacyPremiumError(payload.code, msgStr)) {
            console.warn(`[${account_id}] Suppressed PRIVACY_PREMIUM_REQUIRED popup:`, msgStr);
          } else if (/user not found|username_not_occupied|username_invalid|chat not found|peer_id_invalid/i.test(msgStr)) {
            console.warn(`[${account_id}] Suppressed non-fatal TDLib lookup error (${payload.code}): ${msgStr}`);
          } else {
            alert(`Telegram (${payload.code}): ${payload.message}`);
          }
        }
      }

      if (type === "ok" && typeof payload["@extra"] === "string" && payload["@extra"].startsWith("terminate_session:")) {
        invoke("send_tdlib_request", {
          accountId: account_id,
          requestJson: JSON.stringify({ "@type": "getActiveSessions" }),
        }).catch(console.error);
      }

      if (type === "updateMessageSendFailed") {
        const failedCode = Number(payload.error?.code || 0);
        const failedMsg = String(payload.error?.message || "");
        const isPrem = isPrivacyPremiumError(failedCode, failedMsg);
        const waiterKey = `${account_id}:${payload.message?.chat_id || ""}:${payload.old_message_id || ""}`;
        const chatWaiterPrefix = `${account_id}:${payload.message?.chat_id || ""}:`;
        let matchedKey: string | undefined;
        if (pendingSendWaitersRef.current[waiterKey]) {
          matchedKey = waiterKey;
        } else {
          matchedKey = Object.keys(pendingSendWaitersRef.current).find((k) => k.startsWith(chatWaiterPrefix));
        }
        if (matchedKey && pendingSendWaitersRef.current[matchedKey]) {
          const w = pendingSendWaitersRef.current[matchedKey];
          delete pendingSendWaitersRef.current[matchedKey];
          w.resolve({ ok: false, code: failedCode, message: failedMsg, isPremium: isPrem });
          return;
        }
        if (/FLOOD_WAIT|FROZEN|USER_DEACTIVATED/i.test(failedMsg)) {
          updateAccountHealth({
            accountId: account_id,
            state: /FROZEN|USER_DEACTIVATED/i.test(failedMsg) ? "frozen" : "flood_wait",
            label: /FROZEN|USER_DEACTIVATED/i.test(failedMsg) ? "МОРОЗ" : "FLOOD WAIT",
            detail: failedMsg,
            checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
          });
        }
        if (isPrem) {
          setToast({
            accountId: account_id,
            chatId: Number(payload.message?.chat_id || 0),
            title: "⏭ Пропуск (только Premium)",
            text: "Собеседник принимает сообщения только от Telegram Premium.",
          });
          setTimeout(() => setToast(null), 3500);
          return;
        }
        alert(`Ошибка отправки (${failedCode}): ${failedMsg}`);
      }

      if (type === "updateMessageSendSucceeded" && payload.message) {
        const msg = payload.message;
        const key = `${account_id}:${msg.chat_id}`;
        const parsed = formatMessage(msg);
        setMessagesByChat((prev) => {
          const filtered = (prev[key] || []).filter((m) => m.id !== payload.old_message_id);
          return { ...prev, [key]: mergeMessages(filtered, [parsed]) };
        });
        triggerMediaDownloads(account_id, [parsed]);
      }

      if (type === "updateConnectionState" && payload.state?.["@type"]) {
        setConnectionStates((prev) => ({
          ...prev,
          [account_id]: payload.state["@type"],
        }));
      }

      if (type === "updateAuthorizationState") {
        refreshAccounts().catch(console.error);
        const authType = payload.authorization_state?.["@type"];
        if (authType === "authorizationStateWaitPhoneNumber") {
          const pendingPhone = pendingPhonesRef.current[account_id];
          if (pendingPhone) {
            delete pendingPhonesRef.current[account_id];
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "setAuthenticationPhoneNumber",
                phone_number: pendingPhone,
              }),
            }).catch(console.error);
          }
        }
        const prevAuth = prevAuthStatesRef.current[account_id];
        prevAuthStatesRef.current[account_id] = authType || "";
        if (authType === "authorizationStateReady") {
          if (
            prevAuth === "authorizationStateWaitCode" ||
            prevAuth === "authorizationStateWaitPassword" ||
            prevAuth === "authorizationStateWaitPhoneNumber"
          ) {
            setPostLoginSecurityAccId(account_id);
          }
          if (prefsRef.current.ghostMode) {
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "setOption",
                name: "online",
                value: { "@type": "optionValueBoolean", value: false },
              }),
            }).catch(() => {});
          }
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({
              "@type": "loadChats",
              chat_list: { "@type": "chatListMain" },
              limit: 40,
            }),
          }).catch(console.error);
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({
              "@type": "loadChats",
              chat_list: { "@type": "chatListArchive" },
              limit: 40,
            }),
          }).catch(console.error);
          refreshAccountDetails(account_id);
          refreshIpGeo(account_id);
        }
      }

      if (type === "user" && payload.id) {
        const photoFile = payload.profile_photo?.big || payload.profile_photo?.small;
        if (photoFile) ensureSmallFileDownloaded(account_id, photoFile);
        const u: UserProfileInfo = {
          id: payload.id,
          first_name: payload.first_name || "",
          last_name: payload.last_name || "",
          username: payload.usernames?.editable_username || payload.username,
          phone_number: payload.phone_number,
          photoFileId: photoFile?.id,
        };
        setUsersByAccount((prev) => ({
          ...prev,
          [account_id]: {
            ...(prev[account_id] || {}),
            [u.id]: { ...(prev[account_id]?.[u.id] || {}), ...u },
          },
        }));
        if (payload.status) {
          const st = formatUserStatus(payload.status);
          setUserStatusByAccount((prev) => ({
            ...prev,
            [account_id]: { ...(prev[account_id] || {}), [payload.id]: st },
          }));
        }
        setMeByAccount((prev) => {
          if (payload["@extra"] === "me_info" || prev[account_id]?.id === u.id) {
            return { ...prev, [account_id]: u };
          }
          return prev;
        });
        if (payload["@extra"] !== "me_info") {
          setPeerProfile((prev) => (prev && prev.id === u.id ? { ...prev, ...u } : u));
        }
      }

      if (type === "updateUserStatus" && payload.user_id) {
        const st = formatUserStatus(payload.status);
        setUserStatusByAccount((prev) => ({
          ...prev,
          [account_id]: { ...(prev[account_id] || {}), [payload.user_id]: st },
        }));
      }

      if (type === "userFullInfo") {
        const bioText = payload.bio?.text || "";
        if (bioText) {
          setPeerProfile((prev) => (prev ? { ...prev, bio: bioText } : prev));
        }
      }

      if (type === "users" && Array.isArray(payload.user_ids)) {
        setContactIdsByAccount((prev) => ({ ...prev, [account_id]: payload.user_ids }));
        for (const uid of payload.user_ids.slice(0, 60)) {
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({ "@type": "getUser", user_id: uid, "@extra": "contact_info" }),
          }).catch(console.error);
        }
      }

      if (type === "stickerSets" && Array.isArray(payload.sets)) {
        for (const st of payload.sets.slice(0, 5)) {
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({ "@type": "getStickerSet", set_id: st.id }),
          }).catch(console.error);
        }
      }

      if ((type === "stickerSet" || type === "stickers") && Array.isArray(payload.stickers)) {
        const items: StickerItem[] = [];
        for (const s of payload.stickers.slice(0, 30)) {
          const fid = s.sticker?.id;
          if (!fid) continue;
          const fmt = s.format?.["@type"] || "";
          const mimeType =
            fmt === "stickerFormatWebm"
              ? "video/webm"
              : fmt === "stickerFormatTgs"
              ? "application/x-tgsticker"
              : "image/webp";
          ensureSmallFileDownloaded(account_id, s.sticker);
          items.push({
            fileId: fid,
            emoji: s.emoji || "🎭",
            format: fmt,
            mimeType,
          });
        }
        setStickersByAccount((prev) => {
          const cur = prev[account_id] || [];
          const seen = new Set(cur.map((x) => x.fileId));
          const merged = type === "stickers"
            ? [...items.filter((x) => !seen.has(x.fileId)), ...cur]
            : [...cur, ...items.filter((x) => !seen.has(x.fileId))];
          return {
            ...prev,
            [account_id]: merged.slice(0, 100),
          };
        });
      }

      if (type === "passwordState") {
        setSecurityByAccount((prev) => ({
          ...prev,
          [account_id]: { ...(prev[account_id] || {}), has2fa: Boolean(payload.has_password) },
        }));
      }

      if (type === "messageAutoDeleteTime") {
        const days = Math.round(Number(payload.time || 0) / 86400);
        setSecurityByAccount((prev) => ({
          ...prev,
          [account_id]: { ...(prev[account_id] || {}), autoDeleteDays: days },
        }));
      }

      if (type === "messageSenders" && (payload["@extra"] === "blocked_count" || payload["@extra"] === "blocked_list")) {
        setSecurityByAccount((prev) => ({
          ...prev,
          [account_id]: { ...(prev[account_id] || {}), blockedCount: Number(payload.total_count || 0) },
        }));
        if (payload["@extra"] === "blocked_list" && Array.isArray(payload.senders)) {
          const items: Array<{ id: number; name: string; username?: string }> = [];
          for (const s of payload.senders) {
            if (s["@type"] === "messageSenderUser" && s.user_id) {
              const uid = Number(s.user_id);
              const knownChat = (chatsByAccountRef.current[account_id] || []).find((c) => c.userId === uid || c.id === uid);
              items.push({
                id: uid,
                name: knownChat?.title || `ID ${uid}`,
                username: knownChat?.username,
              });
              if (!knownChat?.title) {
                invoke("send_tdlib_request", {
                  accountId: account_id,
                  requestJson: JSON.stringify({ "@type": "getUser", user_id: uid, "@extra": "blocked_user_info" }),
                }).catch(console.error);
              }
            }
          }
          setBlockedUsersByAccount((prev) => ({ ...prev, [account_id]: items }));
        }
      }

      if (type === "user" && payload["@extra"] === "blocked_user_info" && payload.id) {
        const uid = Number(payload.id);
        const fullName = [payload.first_name, payload.last_name].filter(Boolean).join(" ") || `ID ${uid}`;
        const uname = payload.usernames?.editable_username || payload.username || undefined;
        setBlockedUsersByAccount((prev) => ({
          ...prev,
          [account_id]: (prev[account_id] || []).map((u) =>
            u.id === uid ? { ...u, name: fullName, username: uname } : u
          ),
        }));
      }

      if (type === "userPrivacySettingRules" && Array.isArray(payload.rules)) {
        const extra = typeof payload["@extra"] === "string" ? payload["@extra"] : "";
        if (extra.startsWith("privacy:")) {
          const settingKey = extra.slice("privacy:".length);
          const hasAll = payload.rules.some((r: any) => r["@type"] === "userPrivacySettingRuleAllowAll");
          const hasContacts = payload.rules.some((r: any) => r["@type"] === "userPrivacySettingRuleAllowContacts");
          const val: "all" | "contacts" | "nobody" = hasAll ? "all" : hasContacts ? "contacts" : "nobody";
          setPrivacyByAccount((prev) => ({
            ...prev,
            [account_id]: { ...(prev[account_id] || {}), [settingKey]: val },
          }));
        }
      }

      if (type === "sessions" && Array.isArray(payload.sessions)) {
        setSessionsByAccount((prev) => ({ ...prev, [account_id]: payload.sessions }));
        const cur = payload.sessions.find((s: any) => s.is_current);
        if (cur?.ip && cur?.country) {
          setIpGeoByAccount((prev) =>
            prev[account_id]?.ip ? prev : { ...prev, [account_id]: { ip: cur.ip, country: cur.country, country_code: "" } }
          );
        }
      }

      if (type === "chats" && Array.isArray(payload.chat_ids)) {
        searchIdsRef.current = new Set(payload.chat_ids);
        setSearchResultsByAccount((prev) => ({ ...prev, [account_id]: [] }));
        for (const cid of payload.chat_ids.slice(0, 10)) {
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({ "@type": "getChat", chat_id: cid }),
          }).catch(console.error);
        }
      }

      if ((type === "updateNewChat" && payload.chat) || (type === "chat" && payload.id)) {
        const chat = type === "chat" ? payload : payload.chat;
        const isBot =
          Boolean(serviceBotUsername) &&
          chat.title?.toLowerCase().includes(serviceBotUsername.replace(/^@/, "").toLowerCase());
        const userId = chat.type?.["@type"] === "chatTypePrivate" ? chat.type.user_id : undefined;
        const lastMsgText = chat.last_message?.content?.text?.text || "";
        const lastMsgTime = formatUnixTime(chat.last_message?.date);
        const chatPhoto = chat.photo?.small || chat.photo?.big;
        if (chatPhoto) ensureSmallFileDownloaded(account_id, chatPhoto);
        const inMain = isInMainChatList(chat);
        const inArch = isInArchiveChatList(chat);
        const myId = meByAccountRef.current[account_id]?.id;
        const isSaved = Boolean(myId && (chat.id === myId || userId === myId));
        const isPinned = Array.isArray(chat.positions)
          ? chat.positions.some((p: any) => Boolean(p.is_pinned) && String(p.order ?? "0") !== "0")
          : false;
        const isMuted = Boolean(chat.notification_settings?.mute_for && chat.notification_settings.mute_for > 0);
        const summary: ChatSummary = {
          id: chat.id,
          title: isSaved ? "Избранное" : chat.title || `Chat ${chat.id}`,
          userId,
          avatarFileId: chatPhoto?.id,
          lastMessage: lastMsgText,
          lastMessageTime: lastMsgTime,
          lastMessageTimestamp: chat.last_message?.date || 0,
          isServiceBot: isBot,
          unreadCount: chat.unread_count || 0,
          isArchived: inArch && !inMain,
          isPinned,
          isMuted,
          isSavedMessages: isSaved,
          lastMessageId: chat.last_message?.id,
        };

        knownChatsRef.current[`${account_id}:${chat.id}`] = summary;
        const isLocallyDeleted = (deletedChatsRef.current[account_id] || []).includes(chat.id);

        if (inMain && !isLocallyDeleted) {
          setChatsByAccount((prev) => {
            const existing = prev[account_id] || [];
            const filtered = existing.filter((c) => c.id !== chat.id);
            return { ...prev, [account_id]: [...filtered, summary] };
          });
        }
        if (inArch) {
          setArchiveChatsByAccount((prev) => {
            const existing = prev[account_id] || [];
            const filtered = existing.filter((c) => c.id !== chat.id);
            return { ...prev, [account_id]: [...filtered, summary] };
          });
        }

        const chatExtra = typeof payload["@extra"] === "string" ? payload["@extra"] : "";
        if (type === "chat" && chatExtra.startsWith("health_spambot:")) {
          spamBotChatByAccountRef.current[account_id] = chat.id;
          const histExtra = `health_spambot_hist:${account_id}:${chat.id}`;
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({
              "@type": "getChatHistory",
              chat_id: chat.id,
              from_message_id: 0,
              offset: 0,
              limit: 8,
              only_local: false,
              "@extra": histExtra,
            }),
          }).catch(console.error);
          if (!lastMsgText) {
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "sendMessage",
                chat_id: chat.id,
                input_message_content: {
                  "@type": "inputMessageText",
                  text: { "@type": "formattedText", text: "/start" },
                },
              }),
            }).catch(console.error);
          } else {
            updateAccountHealth(parseSpamBotText(account_id, lastMsgText, chat.id));
          }
        }
        if (type === "chat" && chatExtra.startsWith("quick_send:") && pendingQuickSendRef.current[chatExtra]) {
          const qs = pendingQuickSendRef.current[chatExtra];
          delete pendingQuickSendRef.current[chatExtra];
          userInteractedChatsRef.current.add(`${account_id}:${chat.id}`);
          const matchedDb = findImportedContact({
            accountId: qs.accountId,
            username: qs.username,
            displayName: summary.title,
          });
          const normalizedPhone = normalizePhoneForPanel(matchedDb?.phone);
          chatContactMetaRef.current[`${account_id}:${chat.id}`] = {
            username: qs.username,
            fullName: matchedDb?.fullName || summary.title,
            phone: normalizedPhone || matchedDb?.phone || "",
          };
          const renamedTitle = matchedDb?.fullName?.trim() || summary.title;
          const updatedSummary: ChatSummary = { ...summary, title: renamedTitle };
          knownChatsRef.current[`${account_id}:${chat.id}`] = updatedSummary;
          setChatsByAccount((prev) => {
            const existing = (prev[account_id] || []).filter((c) => c.id !== chat.id);
            return { ...prev, [account_id]: [...existing, updatedSummary] };
          });
          if (matchedDb?.fullName?.trim() && userId) {
            const { firstName, lastName } = splitFullName(matchedDb.fullName);
            invoke("send_tdlib_request", {
              accountId: qs.accountId,
              requestJson: JSON.stringify({
                "@type": "addContact",
                contact: {
                  "@type": "contact",
                  phone_number: normalizedPhone || matchedDb.phone || "",
                  first_name: firstName || matchedDb.fullName.trim(),
                  last_name: lastName,
                  user_id: userId,
                  vcard: "",
                },
                share_phone_number: false,
              }),
            }).catch(console.error);
          }
          const waiterKey = `${qs.accountId}:${chat.id}:${Date.now()}`;
          const sendWaitPromise = new Promise<{ ok: boolean; isPremium?: boolean; message?: string }>((resolve) => {
            pendingSendWaitersRef.current[waiterKey] = {
              resolve: (r) => resolve({ ok: r.ok, isPremium: r.isPremium, message: r.message }),
            };
            setTimeout(() => {
              if (pendingSendWaitersRef.current[waiterKey]) {
                delete pendingSendWaitersRef.current[waiterKey];
                resolve({ ok: true });
              }
            }, 2200);
          });
          invoke("send_tdlib_request", {
            accountId: qs.accountId,
            requestJson: JSON.stringify({
              "@type": "sendMessage",
              chat_id: chat.id,
              input_message_content: {
                "@type": "inputMessageText",
                text: { "@type": "formattedText", text: qs.text },
              },
            }),
          })
            .then(async () => {
              const outcome = await sendWaitPromise;
              if (!outcome.ok) {
                if (qs.onResult) qs.onResult(false, outcome.isPremium ? "PRIVACY_PREMIUM_REQUIRED" : (outcome.message || "Ошибка отправки"));
                return;
              }
              if (qs.onResult) qs.onResult(true);
              if (!qs.silent) {
                openAndLoadChat(qs.accountId, chat.id, summary.userId);
                setToast({
                  accountId: qs.accountId,
                  chatId: chat.id,
                  title: `🚀 Отправлено @${qs.username}`,
                  text: qs.text,
                });
                setTimeout(() => setToast(null), 4000);
                triggerScreenshotPrompt({
                  accountId: qs.accountId,
                  chatId: chat.id,
                  peerName: summary.title || `@${qs.username}`,
                  scriptId: qs.scriptId,
                  scriptName: qs.scriptName || "Быстрая отправка",
                  replyText: qs.text,
                  triggeredAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                });
              }
            })
            .catch((e) => {
              if (qs.onResult) qs.onResult(false, String(e));
              else console.error(e);
            });
        } else if (type === "chat" && searchIdsRef.current.has(chat.id)) {
          setSearchResultsByAccount((prev) => {
            const existing = (prev[account_id] || []).filter((c) => c.id !== chat.id);
            return { ...prev, [account_id]: [...existing, summary] };
          });
        } else if (type === "chat" && chatExtra !== "sync_main_chat") {
          openAndLoadChat(account_id, chat.id);
        }
      }

      if (
        type === "updateChatPosition" &&
        payload.chat_id &&
        payload.position?.list?.["@type"] === "chatListArchive"
      ) {
        const order = String(payload.position.order ?? "0");
        if (order === "0") {
          setArchiveChatsByAccount((prev) => ({
            ...prev,
            [account_id]: (prev[account_id] || []).filter((c) => c.id !== payload.chat_id),
          }));
        } else {
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({
              "@type": "getChat",
              chat_id: payload.chat_id,
              "@extra": "sync_main_chat",
            }),
          }).catch(console.error);
        }
      }

      if (
        type === "updateChatPosition" &&
        payload.chat_id &&
        payload.position?.list?.["@type"] === "chatListMain"
      ) {
        const order = String(payload.position.order ?? "0");
        if (order === "0") {
          setChatsByAccount((prev) => ({
            ...prev,
            [account_id]: (prev[account_id] || []).filter((c) => c.id !== payload.chat_id),
          }));
        } else {
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({
              "@type": "getChat",
              chat_id: payload.chat_id,
              "@extra": "sync_main_chat",
            }),
          }).catch(console.error);
        }
      }

      if (type === "updateChatNotificationSettings" && payload.chat_id && payload.notification_settings) {
        const muted = Boolean(payload.notification_settings.mute_for && payload.notification_settings.mute_for > 0);
        const patchMute = (list: ChatSummary[]) =>
          list.map((c) => (c.id === payload.chat_id ? { ...c, isMuted: muted } : c));
        setChatsByAccount((prev) => ({ ...prev, [account_id]: patchMute(prev[account_id] || []) }));
        setArchiveChatsByAccount((prev) => ({ ...prev, [account_id]: patchMute(prev[account_id] || []) }));
      }

      if (type === "updateChatReadInbox" && payload.chat_id) {
        setChatsByAccount((prev) => ({
          ...prev,
          [account_id]: (prev[account_id] || []).map((c) =>
            c.id === payload.chat_id ? { ...c, unreadCount: payload.unread_count || 0 } : c
          ),
        }));
      }

      if (type === "updateDeleteMessages" && payload.chat_id && Array.isArray(payload.message_ids) && !payload.from_cache) {
        const delSet = new Set<number>(payload.message_ids);
        const key = `${account_id}:${payload.chat_id}`;
        setMessagesByChat((prev) => ({
          ...prev,
          [key]: (prev[key] || [])
            .filter((m) => !(delSet.has(m.id) && locallyDeletedIdsRef.current.has(m.id)))
            .map((m) => (delSet.has(m.id) ? { ...m, isDeleted: true } : m)),
        }));
      }

      if (type === "updateMessageContent" && payload.chat_id && payload.message_id && payload.new_content) {
        const key = `${account_id}:${payload.chat_id}`;
        const newText = payload.new_content?.text?.text || payload.new_content?.caption?.text;
        setMessagesByChat((prev) => ({
          ...prev,
          [key]: (prev[key] || []).map((m) =>
            m.id === payload.message_id
              ? { ...m, text: newText !== undefined ? newText : m.text, isEdited: true }
              : m
          ),
        }));
      }

      if (type === "updateChatLastMessage" && payload.chat_id && payload.last_message) {
        const lm = payload.last_message;
        const text = lm.content?.text?.text || `[${lm.content?.["@type"] || "media"}]`;
        const ts = lm.date || Math.floor(Date.now() / 1000);
        const timeStr = formatUnixTime(ts);
        let missingFromMain = false;

        setChatsByAccount((prev) => {
          const list = prev[account_id] || [];
          const found = list.some((c) => c.id === payload.chat_id);
          if (found) {
            return {
              ...prev,
              [account_id]: list.map((c) =>
                c.id === payload.chat_id
                  ? {
                      ...c,
                      lastMessage: text,
                      lastMessageTime: timeStr,
                      lastMessageTimestamp: ts,
                      lastMessageId: lm.id ?? c.lastMessageId,
                    }
                  : c
              ),
            };
          }
          const known = knownChatsRef.current[`${account_id}:${payload.chat_id}`];
          const isInteracted = userInteractedChatsRef.current.has(`${account_id}:${payload.chat_id}`);
          const isLocallyDeleted = (deletedChatsRef.current[account_id] || []).includes(payload.chat_id);
          if (known && !known.isArchived && isInteracted && !isLocallyDeleted) {
            return {
              ...prev,
              [account_id]: [
                ...list,
                {
                  ...known,
                  lastMessage: text,
                  lastMessageTime: timeStr,
                  lastMessageTimestamp: ts,
                  lastMessageId: lm.id ?? known.lastMessageId,
                },
              ],
            };
          }
          missingFromMain = true;
          return prev;
        });

        if (missingFromMain && userInteractedChatsRef.current.has(`${account_id}:${payload.chat_id}`)) {
          invoke("send_tdlib_request", {
            accountId: account_id,
            requestJson: JSON.stringify({
              "@type": "getChat",
              chat_id: payload.chat_id,
              "@extra": "sync_main_chat",
            }),
          }).catch(console.error);
        }
      }

      if (type === "updateFile" && payload.file?.local?.is_downloading_completed) {
        const file = payload.file;
        loadMediaDataUrl(account_id, file.id, file.local.path);
      }

      if (type === "messages" && Array.isArray(payload.messages)) {
        const extra = typeof payload["@extra"] === "string" ? payload["@extra"] : "";
        if (extra.startsWith("health_spambot_hist:") && payload.messages.length > 0) {
          const incomingSpamText = payload.messages
            .filter((m: any) => !m.is_outgoing)
            .map((m: any) => m.content?.text?.text || "")
            .filter(Boolean)
            .join(" \n ");
          if (incomingSpamText) {
            updateAccountHealth(parseSpamBotText(account_id, incomingSpamText, payload.messages[0].chat_id));
          }
        }
        if (payload.messages.length > 0) {
          const chatId = payload.messages[0].chat_id;
          const key = `${account_id}:${chatId}`;
          const parsed = payload.messages.map(formatMessage);
          setMessagesByChat((prev) => ({
            ...prev,
            [key]: mergeMessages(prev[key] || [], parsed),
          }));
          triggerMediaDownloads(account_id, parsed);
          if (!extra.startsWith("preview_hist") && prefsRef.current.markReadOnOpen && activeChatIdRef.current === chatId) {
            const ids = payload.messages.map((m: any) => m.id).filter(Boolean);
            if (ids.length > 0) {
              invoke("send_tdlib_request", {
                accountId: account_id,
                requestJson: JSON.stringify({
                  "@type": "viewMessages",
                  chat_id: chatId,
                  message_ids: ids,
                  force_read: true,
                }),
              }).catch(console.error);
            }
          }

          // Если TDLib отдал только 1-15 локальных сообщений, догружаем ещё с сервера
          if (extra.startsWith("init_hist:") || extra.startsWith("older_hist:")) {
            const step = Number(extra.split(":")[2] || "0");
            if (payload.messages.length < 15 && step < 2) {
              const oldestId = payload.messages[payload.messages.length - 1].id;
              invoke("send_tdlib_request", {
                accountId: account_id,
                requestJson: JSON.stringify({
                  "@type": "getChatHistory",
                  chat_id: chatId,
                  from_message_id: oldestId,
                  offset: 0,
                  limit: 50,
                  only_local: false,
                  "@extra": `older_hist:${chatId}:${step + 1}`,
                }),
              }).catch(console.error);
            }
          }
        } else if (extra.startsWith("init_hist:") && extra.endsWith(":0")) {
          const chatId = Number(extra.split(":")[1]);
          setTimeout(() => {
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "getChatHistory",
                chat_id: chatId,
                from_message_id: 0,
                offset: 0,
                limit: 50,
                only_local: false,
                "@extra": `init_hist:${chatId}:1`,
              }),
            }).catch(console.error);
          }, 500);
        }
      }

      if (type === "updateNewMessage" && payload.message) {
        const msg = payload.message;
        const key = `${account_id}:${msg.chat_id}`;
        const parsed = formatMessage(msg);
        setMessagesByChat((prev) => ({
          ...prev,
          [key]: mergeMessages(prev[key] || [], [parsed]),
        }));
        triggerMediaDownloads(account_id, [parsed]);

        const isFresh = !msg.date || Math.abs(Date.now() / 1000 - msg.date) < 1800;
        if (isFresh && msg.chat_id) {
          const existsInMain = (chatsByAccountRef.current[account_id] || []).some((c) => c.id === msg.chat_id);
          const known = knownChatsRef.current[`${account_id}:${msg.chat_id}`];
          const isInteracted = userInteractedChatsRef.current.has(`${account_id}:${msg.chat_id}`);
          if (!existsInMain && known && !known.isArchived && (isInteracted || !msg.is_outgoing)) {
            const msgTs = msg.date || Math.floor(Date.now() / 1000);
            setChatsByAccount((prev) => {
              const list = prev[account_id] || [];
              if (list.some((c) => c.id === msg.chat_id)) return prev;
              return {
                ...prev,
                [account_id]: [
                  ...list,
                  {
                    ...known,
                    lastMessage: parsed.text || "Вложение",
                    lastMessageTime: formatUnixTime(msgTs),
                    lastMessageTimestamp: msgTs,
                    lastMessageId: msg.id,
                  },
                ],
              };
            });
          }
        }
        if (!msg.is_outgoing && isFresh) {
          playNotificationSound();
          if (activeChatIdRef.current !== msg.chat_id) {
            const chatTitle =
              (chatsByAccountRef.current[account_id] || []).find((c) => c.id === msg.chat_id)?.title ||
              "Новое сообщение";
            setToast({
              accountId: account_id,
              chatId: msg.chat_id,
              title: chatTitle,
              text: parsed.text || "Вложение",
            });
            setTimeout(() => setToast(null), 4500);
          } else if (prefsRef.current.markReadOnOpen && !prefsRef.current.ghostMode) {
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "viewMessages",
                chat_id: msg.chat_id,
                message_ids: [msg.id],
                force_read: true,
              }),
            }).catch(console.error);
          }
        }

        const mySelfId = meByAccountRef.current[account_id]?.id;
        if (
          !msg.is_outgoing &&
          spamBotChatByAccountRef.current[account_id] &&
          msg.chat_id === spamBotChatByAccountRef.current[account_id] &&
          msg.content?.text?.text
        ) {
          updateAccountHealth(parseSpamBotText(account_id, msg.content.text.text, msg.chat_id));
        }
        const incomingRawText = String(msg.content?.text?.text || msg.content?.caption?.text || "");
        const isWithinStopWordWindow = !msg.date || Math.abs(Date.now() / 1000 - msg.date) < 86400;
        if (
          !msg.is_outgoing &&
          isWithinStopWordWindow &&
          !repliedMsgIdsRef.current.has(msg.id) &&
          msg.chat_id > 0 &&
          msg.chat_id !== mySelfId &&
          msg.chat_id !== 777000 &&
          msg.chat_id !== 1271266957 &&
          incomingRawText.trim().length > 0 &&
          prefsRef.current.autoDeleteOnAbuse !== false
        ) {
          const lowerIncoming = incomingRawText.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
          const keywords = (prefsRef.current.abuseKeywords || DEFAULT_ABUSE_KEYWORDS)
            .split(/[,;\n]+/)
            .map((w) => w.trim().toLowerCase().replace(/ё/g, "е"))
            .filter((w) => w.length >= 2);
          const matchedAbuse = keywords.find((kw) => lowerIncoming.includes(kw));
          if (matchedAbuse) {
            repliedMsgIdsRef.current.add(msg.id);
            const peerChat = (chatsByAccountRef.current[account_id] || []).find((c) => c.id === msg.chat_id);
            const peerLabel = peerChat?.title
              ? `${peerChat.title}${peerChat.username ? ` (@${peerChat.username})` : ""}`
              : String(msg.chat_id);

            const prevDel = deletedChatsRef.current[account_id] || [];
            if (!prevDel.includes(msg.chat_id)) {
              deletedChatsRef.current[account_id] = [...prevDel, msg.chat_id];
              localStorage.setItem(DELETED_CHATS_KEY, JSON.stringify(deletedChatsRef.current));
            }
            setChatsByAccount((prev) => ({
              ...prev,
              [account_id]: (prev[account_id] || []).filter((c) => c.id !== msg.chat_id),
            }));
            setArchiveChatsByAccount((prev) => ({
              ...prev,
              [account_id]: (prev[account_id] || []).filter((c) => c.id !== msg.chat_id),
            }));
            if (activeChatIdRef.current === msg.chat_id) {
              setActiveChatId(null);
            }
            // Блокируем пользователя
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "setMessageSenderBlockList",
                sender_id: { "@type": "messageSenderUser", user_id: msg.chat_id },
                block_list: { "@type": "blockListMain" },
              }),
            }).catch(console.error);
            // Удаляем чат
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "deleteChatHistory",
                chat_id: msg.chat_id,
                remove_from_chat_list: true,
                revoke: true,
              }),
            }).catch(console.error);

            setToast({
              accountId: account_id,
              chatId: 0,
              title: `🚫 Стоп-слово: ${matchedAbuse}`,
              text: `${peerLabel} заблокирован и чат удалён.`,
            });
            setTimeout(() => setToast(null), 5000);

            setBotLogs((prev) => [
              {
                timestamp: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
                user: `${account_id} ← ${peerLabel}`,
                message: incomingRawText,
                matched_script: "__abuse_autodelete__",
                confidence: 1,
                status: `🚫 Заблокирован и удалён (стоп-слово: ${matchedAbuse})`,
              },
              ...prev,
            ].slice(0, 50));

            const analyzerKey = `${account_id}:${AI_ANALYZER_CHAT_ID}`;
            const noticeMsg: ChatMessage = {
              id: Date.now() + Math.floor(Math.random() * 1000),
              sender: "ИИ-Аналитик",
              text: `🗑 Чат с «${peerLabel}» автоматически удалён.\nПричина: сработал стоп-триггер «${matchedAbuse}» на сообщение «${msg.content.text.text}».`,
              time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
              isOutgoing: false,
            };
            setMessagesByChat((prev) => {
              const nextList = [...(prev[analyzerKey] || []), noticeMsg].slice(-100);
              const saved = loadAiHistory();
              saved[analyzerKey] = nextList;
              localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
              return { ...prev, [analyzerKey]: nextList };
            });
            return;
          }
        }

        if (
          (prefsRef.current.aiAutoReplyPrivate || prefsRef.current.aiAutoAnalyzeIncoming !== false) &&
          !msg.is_outgoing &&
          isFresh &&
          msg.chat_id > 0 &&
          msg.chat_id !== mySelfId &&
          msg.chat_id !== 777000 &&
          msg.chat_id !== 1271266957 &&
          msg.content?.text?.text &&
          !repliedMsgIdsRef.current.has(msg.id)
        ) {
          repliedMsgIdsRef.current.add(msg.id);
          const incomingText = msg.content.text.text;
          const peerChat = (chatsByAccountRef.current[account_id] || []).find((c) => c.id === msg.chat_id);
          const peerLabel = peerChat?.title
            ? `${peerChat.title}${peerChat.username ? ` (@${peerChat.username})` : ""}`
            : String(msg.chat_id);
          const recentHistory: AiChatTurn[] = (messagesByChatRef.current[key] || [])
            .slice(-6)
            .filter((m) => Boolean(m.text))
            .map((m) => ({ role: m.isOutgoing ? "model" : "user", text: m.text }));

          Promise.all([
            invoke<AiAnalysisResult>("ai_analyze_incoming", {
              userMessage: incomingText,
              peerName: peerLabel,
              history: recentHistory,
            }),
            invoke<{ reply_delay_sec?: number }>("get_bot_config").catch(() => ({ reply_delay_sec: 0 })),
          ])
            .then(([res, cfg]) => {
              const reply = res.final_reply;
              const isExcludedChat =
                msg.chat_id === 777000 ||
                msg.chat_id === 1271266957 ||
                (msg.chat_id <= -999001 && msg.chat_id >= -999003);
              const isTwoStepTarget =
                !isExcludedChat &&
                TwoStepLeadWorkflow.shouldIntercept(
                  res.matched_script_name,
                  reply || res.exact_reply,
                  incomingText
                );
              const passed85 = res.confidence >= 0.85 || Boolean(res.blocked_by_guard);
              const willAutoSend = Boolean(
                !isTwoStepTarget && prefsRef.current.aiAutoReplyPrivate && reply && passed85
              );

              if (isTwoStepTarget && !res.blocked_by_guard) {
                const meta = chatContactMetaRef.current[`${account_id}:${msg.chat_id}`];
                const userInfo = usersByAccountRef.current[account_id]?.[msg.chat_id];
                const resolvedUsername = meta?.username || peerChat?.username || userInfo?.username;
                const displayCandidates = [
                  meta?.fullName,
                  peerChat?.title,
                  [userInfo?.first_name, userInfo?.last_name].filter(Boolean).join(" "),
                  [userInfo?.last_name, userInfo?.first_name].filter(Boolean).join(" "),
                  peerLabel,
                ].filter((v): v is string => Boolean(v && v.trim()));

                let dbContact = null as ReturnType<typeof findImportedContact>;
                for (const candidateName of displayCandidates) {
                  dbContact = findImportedContact({
                    accountId: account_id,
                    username: resolvedUsername,
                    displayName: candidateName,
                  });
                  if (dbContact?.phone) break;
                }

                const autoPhone = normalizePhoneForPanel(
                  dbContact?.phone || meta?.phone || userInfo?.phone_number || ""
                );
                const resolvedPeerName =
                  dbContact?.fullName?.trim() || meta?.fullName?.trim() || peerLabel;

                if (typeof console !== "undefined") {
                  console.info("[LeadPhoneLookup]", {
                    account_id,
                    chat_id: msg.chat_id,
                    resolvedUsername,
                    displayCandidates,
                    foundPhone: autoPhone || "(empty)",
                  });
                }
                const taskId = `${account_id}:${msg.chat_id}:${msg.id}`;
                const baseText = reply || res.exact_reply || "";

                if (autoPhone && /^\+?\d{10,15}$/.test(autoPhone)) {
                  upsertLeadTask({
                    id: taskId,
                    accountId: account_id,
                    chatId: msg.chat_id,
                    peerName: resolvedPeerName,
                    incomingText,
                    scriptId: res.matched_script_id || "",
                    scriptName: res.matched_script_name || "Целевой скрипт",
                    baseScriptText: baseText,
                    stage: "generating_link",
                    phoneInput: autoPhone,
                  });

                  void (async () => {
                    try {
                     const { panelUrl, loginVal, passwordVal } = getPanelCredentials(prefsRef.current);

                      const link = await TwoStepLeadWorkflow.generateLinkOnPanel({
                        panelUrl,
                        loginVal,
                        passwordVal,
                        phoneNumber: autoPhone,
                        fullName: resolvedPeerName,
                        panelInstructions: prefsRef.current.webSiteAiInstructions || "",
                      } as any);
                      let composed = TwoStepLeadWorkflow.composeScriptWithLink(baseText, link);
                      try {
                        const paraphrased = await invoke<string>("ai_assistant_chat", {
                          userMessage: `Перефразируй этот текст скрипта естественно и вежливо, сохранив ссылку ${link} и весь смысл без изменений. Верни ТОЛЬКО готовый текст:\n\n${composed}`,
                          history: [],
                          includeScripts: false,
                        });
                        if (paraphrased && paraphrased.includes(link) && !paraphrased.startsWith("⚠️")) {
                          composed = paraphrased.trim();
                        }
                      } catch {}

                      upsertLeadTask({
                        id: taskId,
                        accountId: account_id,
                        chatId: msg.chat_id,
                        peerName: resolvedPeerName,
                        incomingText,
                        scriptId: res.matched_script_id || "",
                        scriptName: res.matched_script_name || "Целевой скрипт",
                        baseScriptText: baseText,
                        stage: "sending",
                        phoneInput: autoPhone,
                        generatedLink: link,
                        finalComposedText: composed,
                      });

                      await invoke("send_tdlib_request", {
                        accountId: account_id,
                        requestJson: JSON.stringify({
                          "@type": "sendMessage",
                          chat_id: msg.chat_id,
                          input_message_content: {
                            "@type": "inputMessageText",
                            text: { "@type": "formattedText", text: composed },
                          },
                        }),
                      });

                      setWatchedLinks((prev) => [
                        {
                          id: taskId,
                          accountId: account_id,
                          chatId: msg.chat_id,
                          peerName: resolvedPeerName,
                          phone: autoPhone,
                          link,
                          panelUrl,
                          loginVal,
                          passwordVal,
                          scriptId: res.matched_script_id || "",
                          scriptName: res.matched_script_name || "Целевой скрипт",
                          sentText: composed,
                          startedAt: Date.now(),
                          hasVisited: false,
                          hasClicked: false,
                        },
                        ...prev.filter((w) => w.id !== taskId),
                      ].slice(0, 10));

                      dismissLeadTaskById(taskId);
                      setToast({
                        accountId: account_id,
                        chatId: msg.chat_id,
                        title: "🚀 Скрипт со ссылкой отправлен",
                        text: `${resolvedPeerName} (${autoPhone}) — ссылка создана и отправлена.`,
                      });
                      setTimeout(() => setToast(null), 4000);
                    } catch (e: any) {
                      patchLeadTaskById(taskId, (prev) => ({
                        ...prev,
                        stage: "awaiting_phone",
                        errorMsg: String(e),
                      }));
                    }
                  })();
                } else {
                  upsertLeadTask({
                    id: taskId,
                    accountId: account_id,
                    chatId: msg.chat_id,
                    peerName: resolvedPeerName,
                    incomingText,
                    scriptId: res.matched_script_id || "",
                    scriptName: res.matched_script_name || "Целевой скрипт",
                    baseScriptText: baseText,
                    stage: "awaiting_phone",
                    phoneInput: autoPhone,
                  });
                }
              }

              if (prefsRef.current.aiAutoAnalyzeIncoming !== false) {
                const analyzerKey = `${account_id}:${AI_ANALYZER_CHAT_ID}`;
                const pct = Math.round((res.confidence || 0) * 100);
                const scriptLine = res.matched_script_name
                  ? `${res.matched_script_name} (${pct}%)`
                  : `Ниже порога 85% (${pct}%)`;
                const lines = [
                  `📩 От: ${peerLabel}`,
                  `💬 Сообщение: «${incomingText}»`,
                  `🧠 Разбор: ${res.intent_summary}`,
                  `📜 Скрипт: ${scriptLine}`,
                ];
                if (res.exact_reply) lines.push(`📌 Точный скрипт: ${res.exact_reply}`);
                if (res.paraphrased_reply) lines.push(`✨ Перефраз ИИ: ${res.paraphrased_reply}`);
                if (res.steering_reply) lines.push(`↪ Подводка к скрипту: ${res.steering_reply}`);
                if (!res.exact_reply && !res.paraphrased_reply && !res.steering_reply && reply) lines.push(`💡 Ответ ИИ: ${reply}`);
                lines.push(
                  willAutoSend
                    ? "⚡ Статус: Автоответчик отправил ответ (≥85%)"
                    : "⏳ Согласование: проверьте текст и нажмите «Всё ок, отправить» или «Изменить»"
                );

                const analyzerMsg: ChatMessage = {
                  id: Date.now() + Math.floor(Math.random() * 1000),
                  sender: "ИИ-Аналитик",
                  text: lines.join("\n"),
                  time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  isOutgoing: false,
                  analysis: {
                    ...res,
                    peerName: peerLabel,
                    peerChatId: msg.chat_id,
                    accountId: account_id,
                    incomingText,
                    approvalStatus: willAutoSend ? "sent" : "pending",
                  },
                };
                setMessagesByChat((prev) => {
                  const nextList = [...(prev[analyzerKey] || []), analyzerMsg].slice(-100);
                  const saved = loadAiHistory();
                  saved[analyzerKey] = nextList;
                  localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
                  return { ...prev, [analyzerKey]: nextList };
                });
              }

              if (willAutoSend && reply) {
                const delayMs = Math.max(0, Number(cfg?.reply_delay_sec || 0)) * 1000;
                setBotLogs((prev) => [
                  {
                    timestamp: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
                    user: `${account_id} → ${peerLabel}`,
                    message: incomingText,
                    matched_script: res.matched_script_id || res.reply_mode_used,
                    confidence: res.confidence,
                    status: delayMs > 0 ? `Автоответ (${res.reply_mode_used}) через ${delayMs / 1000}с` : `Автоответ (${res.reply_mode_used})`,
                  },
                  ...prev,
                ].slice(0, 50));
                setTimeout(() => {
                  invoke("send_tdlib_request", {
                    accountId: account_id,
                    requestJson: JSON.stringify({
                      "@type": "sendMessage",
                      chat_id: msg.chat_id,
                      input_message_content: {
                        "@type": "inputMessageText",
                        text: { "@type": "formattedText", text: reply },
                      },
                    }),
                  })
                    .then(() => {
                      if (res.blocked_by_guard) return;
                      triggerScreenshotPrompt({
                        accountId: account_id,
                        chatId: msg.chat_id,
                        peerName: peerLabel,
                        scriptId: res.matched_script_id || undefined,
                        scriptName: res.matched_script_name || res.reply_mode_used,
                        replyText: reply,
                        triggeredAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                      });
                    })
                    .catch(console.error);
                }, delayMs);
              }
            })
            .catch(console.error);
        }
      }
    });

    const unlistenBot = listen<BotLogEvent>("bot-log", (event) => {
      setBotLogs((prev) => [event.payload, ...prev].slice(0, 50));
    });

    return () => {
      unlistenTd.then((fn) => fn());
      unlistenBot.then((fn) => fn());
    };
  }, [serviceBotUsername]);

  const handleAddAccount = async (
    accountId: string,
    apiId: number,
    apiHash: string,
    proxy: ProxyConfig,
    phoneNumber?: string
  ) => {
    if (phoneNumber) {
      pendingPhonesRef.current[accountId] = phoneNumber;
    }
    await invoke("start_account", { accountId, apiId, apiHash, proxy });
    saveAccountConfig({ accountId, apiId, apiHash, proxy });
    setProxyConfigsByAccount((prev) => ({ ...prev, [accountId]: proxy }));
    await refreshAccounts();
    setActiveAccountId(accountId);
    setActiveChatId(null);
  };

  const activeAccount = accounts.find((a) => a.account_id === activeAccountId) || null;
  const activeChats = activeAccountId ? chatsByAccount[activeAccountId] || [] : [];
  const activeArchiveChats = activeAccountId ? archiveChatsByAccount[activeAccountId] || [] : [];
  const activeChat =
    activeChats.find((c) => c.id === activeChatId) ||
    activeArchiveChats.find((c) => c.id === activeChatId) ||
    (activeAccountId && activeChatId ? knownChatsRef.current[`${activeAccountId}:${activeChatId}`] : undefined) ||
    null;

  const openSavedMessages = () => {
    if (!activeAccountId) return;
    const me = meByAccount[activeAccountId];
    if (!me?.id) return;
    invoke("send_tdlib_request", {
      accountId: activeAccountId,
      requestJson: JSON.stringify({ "@type": "createPrivateChat", user_id: me.id, force: false }),
    }).catch(console.error);
  };
  const activeSearchResults = activeAccountId ? searchResultsByAccount[activeAccountId] || [] : [];
  const activeMessages =
    activeAccountId && activeChatId
      ? messagesByChat[`${activeAccountId}:${activeChatId}`] || []
      : [];

  const settingsAccount = accounts.find((a) => a.account_id === settingsAccountId) || null;

  const stopBulkForAccount = (accId: string) => {
    if (bulkCancelRefs.current[accId]) {
      bulkCancelRefs.current[accId].cancelled = true;
    }
    setBulkRunsByAccount((prev) => {
      const cur = prev[accId];
      if (!cur) return prev;
      return {
        ...prev,
        [accId]: {
          ...cur,
          running: false,
          countdownSec: 0,
          logs: [...cur.logs, "⏹ Остановлено пользователем"],
        },
      };
    });
  };

  const startBulkForAccount = async (
    accId: string,
    cfg: BulkAccountConfig,
    script: { id: string; name: string; response_text: string }
  ) => {
    const queue = parseUsernamesList(cfg.usernamesText);
    if (queue.length === 0) return;

    const cancelToken = { cancelled: false };
    bulkCancelRefs.current[accId] = cancelToken;

    setBulkRunsByAccount((prev) => ({
      ...prev,
      [accId]: {
        running: true,
        total: queue.length,
        sent: 0,
        failed: 0,
        currentUsername: queue[0],
        countdownSec: 0,
        logs: [`▶ Старт рассылки (${queue.length} юзеров, задержка ${cfg.delayMinSec}–${cfg.delayMaxSec} сек)`],
      },
    }));

    const appendLog = (msg: string, patch?: Partial<BulkRunState>) => {
      setBulkRunsByAccount((prev) => {
        const cur = prev[accId] || { running: true, total: queue.length, sent: 0, failed: 0, logs: [] };
        return {
          ...prev,
          [accId]: {
            ...cur,
            ...patch,
            logs: [...cur.logs, msg],
          },
        };
      });
    };

    let sentCount = 0;
    let failedCount = 0;

    for (let i = 0; i < queue.length; i++) {
      if (cancelToken.cancelled) break;
      const username = queue[i];
      setBulkRunsByAccount((prev) => ({
        ...prev,
        [accId]: { ...(prev[accId] || { running: true, total: queue.length, sent: sentCount, failed: failedCount, logs: [] }), currentUsername: username, countdownSec: 0 },
      }));

      let finalText = script.response_text;
      if (cfg.paraphrase) {
        try {
          const aiPromise = invoke<string>("ai_assistant_chat", {
            userMessage: `Перефразируй этот текст скрипта естественно и вежливо для первого сообщения человеку, сохранив 100% смысла, цифр и ссылок.${cfg.aiInstruction?.trim() ? `\nДополнительная инструкция: ${cfg.aiInstruction.trim()}` : ""} Верни ТОЛЬКО готовый текст сообщения без пояснений:\n\n${script.response_text}`,
            history: [],
            includeScripts: false,
          });
          const timeoutPromise = new Promise<string>((_, reject) =>
            setTimeout(() => reject(new Error("AI timeout")), 8000)
          );
          const candidate = (await Promise.race([aiPromise, timeoutPromise])).trim();
          const isErrorLike =
            !candidate ||
            candidate.startsWith("⚠️") ||
            candidate.startsWith("Ошибка") ||
            (script.response_text.trim().length > 40 && candidate.length < script.response_text.trim().length * 0.35);
          finalText = isErrorLike ? script.response_text : candidate;
        } catch {
          finalText = script.response_text;
        }
      }

      if (cancelToken.cancelled) break;

      const sendOutcome = await new Promise<{ ok: boolean; err?: string }>((resolve) => {
        const extra = `quick_send:bulk_${accId}_${Date.now()}_${i}`;
        const timer = setTimeout(() => {
          delete pendingQuickSendRef.current[extra];
          resolve({ ok: false, err: "Таймаут ответа Telegram" });
        }, 12000);

        pendingQuickSendRef.current[extra] = {
          accountId: accId,
          text: finalText.trim() || script.response_text,
          username,
          scriptId: script.id,
          scriptName: script.name,
          silent: true,
          onResult: (ok, errMsg) => {
            clearTimeout(timer);
            resolve({ ok, err: errMsg });
          },
        };

        invoke("send_tdlib_request", {
          accountId: accId,
          requestJson: JSON.stringify({
            "@type": "searchPublicChat",
            username,
            "@extra": extra,
          }),
        }).catch((e) => {
          clearTimeout(timer);
          delete pendingQuickSendRef.current[extra];
          resolve({ ok: false, err: String(e) });
        });
      });

      if (sendOutcome.ok) {
        sentCount++;
        // Remove sent username from saved config so it won't be messaged again
        const curCfg = loadBulkConfig(accId);
        const remaining = parseUsernamesList(curCfg.usernamesText).filter(
          (u) => u.toLowerCase() !== username.toLowerCase()
        );
        saveBulkConfig(accId, {
          ...curCfg,
          usernamesText: remaining.map((u) => `@${u}`).join("\n"),
        });
        appendLog(`[${i + 1}/${queue.length}] ✅ @${username} — отправлено`, { sent: sentCount });
      } else if (String(sendOutcome.err || "").includes("PRIVACY_PREMIUM_REQUIRED")) {
        failedCount++;
        appendLog(`[${i + 1}/${queue.length}] ⏭ @${username} — пропуск (только Premium, идём дальше)`, { failed: failedCount });
      } else {
        failedCount++;
        appendLog(`[${i + 1}/${queue.length}] ❌ @${username} — ${sendOutcome.err || "не найден"}`, { failed: failedCount });
      }

      if (i < queue.length - 1 && !cancelToken.cancelled) {
        const span = Math.max(0, cfg.delayMaxSec - cfg.delayMinSec);
        const waitSec = cfg.delayMinSec + (span > 0 ? Math.floor(Math.random() * (span + 1)) : 0);
        for (let s = waitSec; s > 0; s--) {
          if (cancelToken.cancelled) break;
          setBulkRunsByAccount((prev) => ({
            ...prev,
            [accId]: { ...(prev[accId] || { running: true, total: queue.length, sent: sentCount, failed: failedCount, logs: [] }), countdownSec: s },
          }));
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }

    if (!cancelToken.cancelled) {
      appendLog(`🏁 Готово! Отправлено: ${sentCount}, ошибок: ${failedCount}`, {
        running: false,
        countdownSec: 0,
      });
    }
  };

  return (
    <div className={`app-shell ${accountsRailCollapsed ? "rail-collapsed" : ""}`}>
      <AccountSwitcher
        accounts={accounts}
        activeAccountId={activeAccountId}
        proxyConfigs={proxyConfigsByAccount}
        connectionStates={connectionStates}
        ipGeoByAccount={ipGeoByAccount}
        onSelect={(id) => {
          setActiveAccountId(id);
          const target = accounts.find((a) => a.account_id === id);
          if (target && target.auth_state !== "authorizationStateReady") {
            setActiveChatId(null);
          }
        }}
        onAddAccount={handleAddAccount}
        onOpenAccountSettings={(id) => {
          setSettingsInitialTab("profile");
          setSettingsAccountId(id);
          refreshAccountDetails(id);
        }}
        onOpenBotStudio={() => setShowBotPanel(true)}
        openAddTrigger={openAddTrigger}
        lang={lang}
        collapsed={accountsRailCollapsed}
        onToggleCollapse={() => {
          const next = !accountsRailCollapsed;
          setAccountsRailCollapsed(next);
          localStorage.setItem("bizgram_rail_collapsed", next ? "1" : "0");
        }}
      />

      <ChatList
        chats={activeChats}
        archiveChats={activeArchiveChats}
        searchResults={activeSearchResults}
        activeChatId={activeChatId}
        serviceBotUsername={serviceBotUsername}
        folder={folder}
        avatarUrls={avatarUrls}
        lang={lang}
        onChangeFolder={setFolder}
        onPreviewChat={(chat) => {
          setPreviewChat(chat);
          if (activeAccountId) {
            invoke("send_tdlib_request", {
              accountId: activeAccountId,
              requestJson: JSON.stringify({
                "@type": "getChatHistory",
                chat_id: chat.id,
                from_message_id: 0,
                offset: 0,
                limit: 15,
                only_local: false,
                "@extra": "preview_hist",
              }),
            }).catch(console.error);
          }
        }}
        onTogglePinChat={(chat) => {
          if (!activeAccountId) return;
          const nextPin = !chat.isPinned;
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({
              "@type": "toggleChatIsPinned",
              chat_list: { "@type": chat.isArchived ? "chatListArchive" : "chatListMain" },
              chat_id: chat.id,
              is_pinned: nextPin,
            }),
          }).catch(console.error);
          const patch = (list: ChatSummary[]) => list.map((c) => (c.id === chat.id ? { ...c, isPinned: nextPin } : c));
          setChatsByAccount((prev) => ({ ...prev, [activeAccountId]: patch(prev[activeAccountId] || []) }));
          setArchiveChatsByAccount((prev) => ({ ...prev, [activeAccountId]: patch(prev[activeAccountId] || []) }));
        }}
        onMarkChatRead={(chat) => {
          if (!activeAccountId) return;
          if (chat.lastMessageId) {
            invoke("send_tdlib_request", {
              accountId: activeAccountId,
              requestJson: JSON.stringify({
                "@type": "viewMessages",
                chat_id: chat.id,
                message_ids: [chat.lastMessageId],
                force_read: true,
              }),
            }).catch(console.error);
          }
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({
              "@type": "toggleChatIsMarkedAsUnread",
              chat_id: chat.id,
              is_marked_as_unread: false,
            }),
          }).catch(console.error);
          const patch = (list: ChatSummary[]) => list.map((c) => (c.id === chat.id ? { ...c, unreadCount: 0 } : c));
          setChatsByAccount((prev) => ({ ...prev, [activeAccountId]: patch(prev[activeAccountId] || []) }));
          setArchiveChatsByAccount((prev) => ({ ...prev, [activeAccountId]: patch(prev[activeAccountId] || []) }));
        }}
        onToggleMuteChat={(chat) => {
          if (!activeAccountId) return;
          const nextMute = !chat.isMuted;
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({
              "@type": "setChatNotificationSettings",
              chat_id: chat.id,
              notification_settings: {
                "@type": "chatNotificationSettings",
                use_default_mute_for: false,
                mute_for: nextMute ? 2147483647 : 0,
              },
            }),
          }).catch(console.error);
        }}
        onToggleArchiveChat={(chat) => {
          if (!activeAccountId) return;
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({
              "@type": "addChatToList",
              chat_id: chat.id,
              chat_list: { "@type": chat.isArchived ? "chatListMain" : "chatListArchive" },
            }),
          }).catch(console.error);
        }}
        onClearChatItem={(chat) => {
          if (!activeAccountId) return;
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({
              "@type": "deleteChatHistory",
              chat_id: chat.id,
              remove_from_chat_list: false,
              revoke: true,
            }),
          }).catch(console.error);
          setMessagesByChat((prev) => ({
            ...prev,
            [`${activeAccountId}:${chat.id}`]: [],
          }));
        }}
        onDeleteChatItem={(chat) => {
          if (!activeAccountId) return;
          const prevDel = deletedChatsRef.current[activeAccountId] || [];
          if (!prevDel.includes(chat.id)) {
            deletedChatsRef.current[activeAccountId] = [...prevDel, chat.id];
            localStorage.setItem(DELETED_CHATS_KEY, JSON.stringify(deletedChatsRef.current));
          }
          if (chat.id < 0) {
            invoke("send_tdlib_request", {
              accountId: activeAccountId,
              requestJson: JSON.stringify({ "@type": "leaveChat", chat_id: chat.id }),
            }).catch(console.error);
          }
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({
              "@type": "deleteChatHistory",
              chat_id: chat.id,
              remove_from_chat_list: true,
              revoke: false,
            }),
          }).catch(console.error);
          setChatsByAccount((prev) => ({
            ...prev,
            [activeAccountId]: (prev[activeAccountId] || []).filter((c) => c.id !== chat.id),
          }));
          setArchiveChatsByAccount((prev) => ({
            ...prev,
            [activeAccountId]: (prev[activeAccountId] || []).filter((c) => c.id !== chat.id),
          }));
          if (activeChatId === chat.id) setActiveChatId(null);
        }}
        onOpenDrawer={() => setDrawerOpen(true)}
        onOpenSavedMessages={openSavedMessages}
        onSelectChat={(id) => {
          if (activeAccountId) {
            const selected =
              activeChats.find((c) => c.id === id) ||
              activeArchiveChats.find((c) => c.id === id) ||
              activeSearchResults.find((c) => c.id === id);
            openAndLoadChat(activeAccountId, id, selected?.userId);
          } else if (id < 0) {
            setShowBotPanel(false);
            setActiveChatId(id);
          }
        }}
        onLiveSearch={(query) => {
          if (!activeAccountId || !query) {
            if (activeAccountId) {
              setSearchResultsByAccount((prev) => ({ ...prev, [activeAccountId]: [] }));
            }
            return;
          }
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({ "@type": "searchPublicChats", query }),
          }).catch(console.error);
        }}
        onSearchExact={(username) => {
          if (activeAccountId) {
            invoke("send_tdlib_request", {
              accountId: activeAccountId,
              requestJson: JSON.stringify({ "@type": "searchPublicChat", username }),
            }).catch(console.error);
          }
        }}
        onOpenBotPanel={() => setShowBotPanel(true)}
        onOpenQuickScript={() => setQuickScriptOpen(true)}
        onOpenBulkSender={() => setBulkSenderOpen(true)}
        bulkRunning={Boolean(activeAccountId && bulkRunsByAccount[activeAccountId]?.running)}
        onOpenScreenshotMenu={() => { setScreenshotCtx(null); setScreenshotModalOpen(true); }}
        onOpenWebSiteMenu={() => setWebSiteModalOpen(true)}
      />

      <main className="main-stage">
        {showBotPanel ? (
          <BotControlPanel
            logs={botLogs}
            prefs={prefs}
            onUpdatePrefs={updatePrefs}
            onBotUsernameSaved={(u) => setServiceBotUsername(u)}
            onClose={() => setShowBotPanel(false)}
          />
        ) : (
          <ChatWindow
            account={activeAccount}
            chat={activeChat}
            chatId={activeChatId}
            messages={activeMessages}
            peerProfile={peerProfile}
            peerStatus={activeChat?.userId && activeAccountId ? userStatusByAccount[activeAccountId]?.[activeChat.userId] : undefined}
            avatarUrls={avatarUrls}
            lang={lang}
            stickers={activeAccountId ? stickersByAccount[activeAccountId] || [] : []}
            onLoadStickers={() => {
              if (activeAccountId && !(stickersByAccount[activeAccountId]?.length)) {
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({ "@type": "getFavoriteStickers", limit: 30 }),
                }).catch(console.error);
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({ "@type": "getInstalledStickerSets", sticker_type: { "@type": "stickerTypeRegular" } }),
                }).catch(console.error);
              }
            }}
            onSaveSticker={(fileId, emoji, setId, mimeType) => {
              if (!activeAccountId) return;
              if (setId) {
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({
                    "@type": "changeStickerSet",
                    set_id: setId,
                    is_installed: true,
                    is_archived: false,
                  }),
                }).catch(console.error);
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({ "@type": "getStickerSet", set_id: setId }),
                }).catch(console.error);
                alert("Набор стикеров добавлен!");
              } else {
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({
                    "@type": "addFavoriteSticker",
                    sticker: { "@type": "inputFileId", id: fileId },
                  }),
                }).catch(console.error);
                setStickersByAccount((prev) => {
                  const cur = prev[activeAccountId] || [];
                  if (cur.some((x) => x.fileId === fileId)) return prev;
                  return {
                    ...prev,
                    [activeAccountId]: [{ fileId, emoji: emoji || "🎭", format: "", mimeType }, ...cur],
                  };
                });
                alert("Стикер сохранён в Избранные!");
              }
            }}
            onToggleArchive={
              activeAccountId && activeChatId && activeChatId !== -999001 && activeChatId !== -999002 && activeChatId !== -999003
                ? () => {
                    invoke("send_tdlib_request", {
                      accountId: activeAccountId,
                      requestJson: JSON.stringify({
                        "@type": "addChatToList",
                        chat_id: activeChatId,
                        chat_list: { "@type": activeChat?.isArchived ? "chatListMain" : "chatListArchive" },
                      }),
                    }).catch(console.error);
                  }
                : undefined
            }
            onOpenPeerProfile={() => {
              if (activeAccountId && activeChat?.userId) {
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({ "@type": "getUser", user_id: activeChat.userId, "@extra": "peer_info" }),
                }).catch(console.error);
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({ "@type": "getUserFullInfo", user_id: activeChat.userId }),
                }).catch(console.error);
              }
            }}
            onBlockPeer={() => {
              if (activeAccountId && activeChat?.userId) {
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({
                    "@type": "setMessageSenderBlockList",
                    sender_id: { "@type": "messageSenderUser", user_id: activeChat.userId },
                    block_list: { "@type": "blockListMain" },
                  }),
                }).then(() => alert("Пользователь заблокирован")).catch(console.error);
              }
            }}
            onDeleteChat={() => {
              if (activeAccountId && activeChatId && confirm("Удалить этот чат?")) {
                const prevDel = deletedChatsRef.current[activeAccountId] || [];
                if (!prevDel.includes(activeChatId)) {
                  deletedChatsRef.current[activeAccountId] = [...prevDel, activeChatId];
                  localStorage.setItem(DELETED_CHATS_KEY, JSON.stringify(deletedChatsRef.current));
                }
                if (activeChatId < 0) {
                  invoke("send_tdlib_request", {
                    accountId: activeAccountId,
                    requestJson: JSON.stringify({ "@type": "leaveChat", chat_id: activeChatId }),
                  }).catch(console.error);
                }
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({
                    "@type": "deleteChatHistory",
                    chat_id: activeChatId,
                    remove_from_chat_list: true,
                    revoke: false,
                  }),
                }).then(() => {
                  setChatsByAccount((prev) => ({
                    ...prev,
                    [activeAccountId]: (prev[activeAccountId] || []).filter((c) => c.id !== activeChatId),
                  }));
                  setActiveChatId(null);
                }).catch(console.error);
              }
            }}
            onDeleteMessage={(messageId) => {
              locallyDeletedIdsRef.current.add(messageId);
              const key = `${activeAccountId || "local"}:${activeChatId}`;
              setMessagesByChat((prev) => {
                const nextList = (prev[key] || []).filter((m) => m.id !== messageId);
                if (activeChatId === AI_CHAT_ID || activeChatId === AI_ANALYZER_CHAT_ID) {
                  const saved = loadAiHistory();
                  saved[key] = nextList;
                  localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
                }
                return { ...prev, [key]: nextList };
              });
              if (activeAccountId && activeChatId && activeChatId !== -999001 && activeChatId !== -999002 && activeChatId !== -999003) {
                invoke("send_tdlib_request", {
                  accountId: activeAccountId,
                  requestJson: JSON.stringify({
                    "@type": "deleteMessages",
                    chat_id: activeChatId,
                    message_ids: [messageId],
                    revoke: true,
                  }),
                }).catch(console.error);
              }
            }}
            onLoadOlderMessages={() => {
              if (!activeAccountId || !activeChatId || activeChatId < 0 && (activeChatId === -999001 || activeChatId === -999002 || activeChatId === -999003)) return;
              const oldestId = activeMessages.length > 0 ? activeMessages[0].id : 0;
              invoke("send_tdlib_request", {
                accountId: activeAccountId,
                requestJson: JSON.stringify({
                  "@type": "getChatHistory",
                  chat_id: activeChatId,
                  from_message_id: oldestId,
                  offset: 0,
                  limit: 50,
                  only_local: false,
                }),
              }).catch(console.error);
            }}
            onSendAiTestMessage={async (text) => {
              const key = `${activeAccountId || "local"}:${AI_CHAT_ID}`;
              const history: AiChatTurn[] = (messagesByChatRef.current[key] || [])
                .slice(-10)
                .filter((m) => Boolean(m.text))
                .map((m) => ({ role: m.isOutgoing ? "model" : "user", text: m.text }));
              const userMsg: ChatMessage = {
                id: Date.now(),
                sender: "Вы",
                text,
                time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                isOutgoing: true,
              };
              setMessagesByChat((prev) => ({ ...prev, [key]: [...(prev[key] || []), userMsg] }));
              try {
                const siteUrlCtx = prefsRef.current.webSiteUrl?.trim() || "https://www.google.com";
                const siteInstrCtx = prefsRef.current.webSiteAiInstructions?.trim() || "";
                const enrichedMessage =
                  `[Подключённый сайт / поисковик: ${siteUrlCtx}` +
                  (siteInstrCtx ? ` | Инструкция от пользователя по сайту: ${siteInstrCtx}` : "") +
                  `]\n\n${text}`;
                const reply = await invoke<string>("ai_assistant_chat", { userMessage: enrichedMessage, history });
                const aiMsg: ChatMessage = {
                  id: Date.now() + 1,
                  sender: "ИИ-Ассистент",
                  text: reply,
                  time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  isOutgoing: false,
                };
                setMessagesByChat((prev) => {
                  const nextList = [...(prev[key] || []), aiMsg];
                  const saved = loadAiHistory();
                  saved[key] = nextList;
                  localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
                  return { ...prev, [key]: nextList };
                });
              } catch (e: any) {
                const errMsg: ChatMessage = {
                  id: Date.now() + 1,
                  sender: "ИИ-Ассистент",
                  text: `Ошибка ИИ: ${e}`,
                  time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  isOutgoing: false,
                };
                setMessagesByChat((prev) => ({ ...prev, [key]: [...(prev[key] || []), errMsg] }));
              }
            }}
            onSendAnalyzerMessage={async (text) => {
              const key = `${activeAccountId || "local"}:${AI_ANALYZER_CHAT_ID}`;
              const userMsg: ChatMessage = {
                id: Date.now(),
                sender: "Вы (текст клиента)",
                text,
                time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                isOutgoing: true,
              };
              setMessagesByChat((prev) => ({ ...prev, [key]: [...(prev[key] || []), userMsg] }));
              try {
                const res = await invoke<AiAnalysisResult>("ai_analyze_incoming", {
                  userMessage: text,
                  peerName: "Собеседник",
                });
                const scriptLine = res.matched_script_name
                  ? `${res.matched_script_name} (${Math.round(res.confidence * 100)}%)`
                  : "Не найден";
                const lines = [
                  `🧠 Разбор: ${res.intent_summary}`,
                  `📜 Скрипт: ${scriptLine}`,
                ];
                if (res.exact_reply) lines.push(`📌 Точный скрипт: ${res.exact_reply}`);
                if (res.paraphrased_reply) lines.push(`✨ Перефраз ИИ: ${res.paraphrased_reply}`);
                if (!res.exact_reply && !res.paraphrased_reply && res.final_reply) {
                  lines.push(`💡 Ответ ИИ: ${res.final_reply}`);
                }
                const aiMsg: ChatMessage = {
                  id: Date.now() + 1,
                  sender: "ИИ-Аналитик",
                  text: lines.join("\n"),
                  time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  isOutgoing: false,
                  analysis: { ...res, incomingText: text },
                };
                setMessagesByChat((prev) => {
                  const nextList = [...(prev[key] || []), aiMsg].slice(-100);
                  const saved = loadAiHistory();
                  saved[key] = nextList;
                  localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
                  return { ...prev, [key]: nextList };
                });
              } catch (e: any) {
                const errMsg: ChatMessage = {
                  id: Date.now() + 1,
                  sender: "ИИ-Аналитик",
                  text: `Ошибка анализа: ${e}`,
                  time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  isOutgoing: false,
                };
                setMessagesByChat((prev) => ({ ...prev, [key]: [...(prev[key] || []), errMsg] }));
              }
            }}
            onAnalyzeCurrentChat={async () => {
              if (!activeAccountId || !activeChatId) return;
              const lastIncoming = [...activeMessages].reverse().find((m) => !m.isOutgoing && m.text) || [...activeMessages].reverse().find((m) => m.text);
              if (!lastIncoming) return;
              const peerLabel = activeChat?.title
                ? `${activeChat.title}${activeChat.username ? ` (@${activeChat.username})` : ""}`
                : String(activeChatId);
              const history: AiChatTurn[] = activeMessages
                .slice(-6)
                .filter((m) => Boolean(m.text))
                .map((m) => ({ role: m.isOutgoing ? "model" : "user", text: m.text }));
              const analyzerKey = `${activeAccountId}:${AI_ANALYZER_CHAT_ID}`;
              setActiveChatId(AI_ANALYZER_CHAT_ID);
              try {
                const { analysis: res, draft } = await analyzeAndDraftReply({
                  userMessage: lastIncoming.text,
                  peerName: peerLabel,
                  history: history.length ? history : buildRecentTurns(activeMessages, 6),
                  webSiteUrl: prefsRef.current.webSiteUrl,
                  webSiteInstructions: prefsRef.current.webSiteAiInstructions,
                });
                const scriptLine = res.matched_script_name
                  ? `${res.matched_script_name} (${Math.round(res.confidence * 100)}%)`
                  : "Не найден";
                const lines = [
                  `📩 От: ${peerLabel}`,
                  `💬 Сообщение: «${lastIncoming.text}»`,
                  `🧠 Разбор: ${res.intent_summary}`,
                  `📜 Скрипт: ${scriptLine}`,
                ];
                if (res.exact_reply) lines.push(`📌 Точный скрипт: ${res.exact_reply}`);
                if (res.paraphrased_reply) lines.push(`✨ Перефраз ИИ: ${res.paraphrased_reply}`);
                if (draft.replyText) lines.push(`💡 Пример ответа ИИ: ${draft.replyText}`);
                const aiMsg: ChatMessage = {
                  id: Date.now(),
                  sender: "ИИ-Аналитик",
                  text: lines.join("\n"),
                  time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  isOutgoing: false,
                  analysis: {
                    ...res,
                    final_reply: res.final_reply || draft.replyText,
                    peerName: peerLabel,
                    peerChatId: activeChatId,
                    accountId: activeAccountId,
                    incomingText: lastIncoming.text,
                    approvalStatus: "pending",
                  },
                };
                setMessagesByChat((prev) => {
                  const nextList = [...(prev[analyzerKey] || []), aiMsg].slice(-100);
                  const saved = loadAiHistory();
                  saved[analyzerKey] = nextList;
                  localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
                  return { ...prev, [analyzerKey]: nextList };
                });
              } catch (e: any) {
                console.error(e);
              }
            }}
            onSendSuggestedReply={(targetAccountId, targetChatId, replyText, analyzerMsgId) => {
              invoke("send_tdlib_request", {
                accountId: targetAccountId,
                requestJson: JSON.stringify({
                  "@type": "sendMessage",
                  chat_id: targetChatId,
                  input_message_content: {
                    "@type": "inputMessageText",
                    text: { "@type": "formattedText", text: replyText },
                  },
                }),
              })
                .then(() => {
                  if (analyzerMsgId) {
                    const analyzerKey = `${targetAccountId}:${AI_ANALYZER_CHAT_ID}`;
                    setMessagesByChat((prev) => {
                      const nextList = (prev[analyzerKey] || []).map((m) =>
                        m.id === analyzerMsgId && m.analysis
                          ? { ...m, analysis: { ...m.analysis, approvalStatus: "sent" as const } }
                          : m
                      );
                      const saved = loadAiHistory();
                      saved[analyzerKey] = nextList;
                      localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
                      return { ...prev, [analyzerKey]: nextList };
                    });
                  }
                  setToast({
                    accountId: targetAccountId,
                    chatId: targetChatId,
                    title: "ИИ-Аналитик",
                    text: "Согласованный ответ отправлен в чат",
                  });
                  setTimeout(() => setToast(null), 3000);
                  const peerChat = (chatsByAccount[targetAccountId] || []).find((c) => c.id === targetChatId);
                  const analyzerKeyForLookup = `${targetAccountId}:${AI_ANALYZER_CHAT_ID}`;
                  const matchedAnalyzerMsg = analyzerMsgId
                    ? (messagesByChat[analyzerKeyForLookup] || []).find((m) => m.id === analyzerMsgId)
                    : undefined;
                  triggerScreenshotPrompt({
                    accountId: targetAccountId,
                    chatId: targetChatId,
                    peerName: peerChat?.title || `Чат ${targetChatId}`,
                    scriptId: matchedAnalyzerMsg?.analysis?.matched_script_id || undefined,
                    scriptName: matchedAnalyzerMsg?.analysis?.matched_script_name || "Согласовано в ИИ-Аналитик",
                    replyText,
                    triggeredAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  });
                })
                .catch(console.error);
            }}
            onDismissSuggestedReply={(analyzerMsgId) => {
              if (!activeAccountId) return;
              const analyzerKey = `${activeAccountId}:${AI_ANALYZER_CHAT_ID}`;
              setMessagesByChat((prev) => {
                const nextList = (prev[analyzerKey] || []).map((m) =>
                  m.id === analyzerMsgId && m.analysis
                    ? { ...m, analysis: { ...m.analysis, approvalStatus: "dismissed" as const } }
                    : m
                );
                const saved = loadAiHistory();
                saved[analyzerKey] = nextList;
                localStorage.setItem(AI_CHAT_STORAGE_KEY, JSON.stringify(saved));
                return { ...prev, [analyzerKey]: nextList };
              });
            }}
            onOpenTargetChat={(targetChatId) => {
              if (activeAccountId) {
                openAndLoadChat(activeAccountId, targetChatId);
              }
            }}
          />
        )}
      </main>

      {settingsAccount && (
        <AccountSettingsModal
          account={settingsAccount}
          savedProxy={proxyConfigsByAccount[settingsAccount.account_id]}
          connectionState={connectionStates[settingsAccount.account_id]}
          ipGeo={ipGeoByAccount[settingsAccount.account_id]}
          me={meByAccount[settingsAccount.account_id] || null}
          avatarUrl={meByAccount[settingsAccount.account_id]?.photoFileId ? avatarUrls[meByAccount[settingsAccount.account_id].photoFileId!] : undefined}
          initialTab={settingsInitialTab}
          privacyRules={privacyByAccount[settingsAccount.account_id] || {}}
          securityInfo={securityByAccount[settingsAccount.account_id] || {}}
          blockedUsers={blockedUsersByAccount[settingsAccount.account_id] || []}
          onUnblockUser={(userId) => {
            invoke("send_tdlib_request", {
              accountId: settingsAccount.account_id,
              requestJson: JSON.stringify({
                "@type": "setMessageSenderBlockList",
                sender_id: { "@type": "messageSenderUser", user_id: userId },
                block_list: null,
              }),
            })
              .then(() => {
                setBlockedUsersByAccount((prev) => {
                  const next = (prev[settingsAccount.account_id] || []).filter((u) => u.id !== userId);
                  setSecurityByAccount((sPrev) => ({
                    ...sPrev,
                    [settingsAccount.account_id]: {
                      ...(sPrev[settingsAccount.account_id] || {}),
                      blockedCount: next.length,
                    },
                  }));
                  return { ...prev, [settingsAccount.account_id]: next };
                });
              })
              .catch(console.error);
          }}
          onChangeAutoDelete={(seconds) => {
            setSecurityByAccount((prev) => ({
              ...prev,
              [settingsAccount.account_id]: {
                ...(prev[settingsAccount.account_id] || {}),
                autoDeleteDays: Math.round(seconds / 86400),
              },
            }));
            invoke("send_tdlib_request", {
              accountId: settingsAccount.account_id,
              requestJson: JSON.stringify({
                "@type": "setDefaultMessageAutoDeleteTime",
                message_auto_delete_time: { "@type": "messageAutoDeleteTime", time: seconds },
              }),
            }).catch(console.error);
          }}
          onLoadPrivacy={() => {
            invoke("send_tdlib_request", {
              accountId: settingsAccount.account_id,
              requestJson: JSON.stringify({ "@type": "getPasswordState" }),
            }).catch(console.error);
            invoke("send_tdlib_request", {
              accountId: settingsAccount.account_id,
              requestJson: JSON.stringify({ "@type": "getDefaultMessageAutoDeleteTime" }),
            }).catch(console.error);
            invoke("send_tdlib_request", {
              accountId: settingsAccount.account_id,
              requestJson: JSON.stringify({
                "@type": "getBlockedMessageSenders",
                block_list: { "@type": "blockListMain" },
                offset: 0,
                limit: 1,
                "@extra": "blocked_count",
              }),
            }).catch(console.error);
            const keys = [
              "userPrivacySettingShowPhoneNumber",
              "userPrivacySettingShowStatus",
              "userPrivacySettingShowProfilePhoto",
              "userPrivacySettingShowLinkInForwardedMessages",
              "userPrivacySettingAllowCalls",
              "userPrivacySettingAllowPrivateVoiceAndVideoNoteMessages",
              "userPrivacySettingShowBirthdate",
              "userPrivacySettingShowBio",
              "userPrivacySettingAllowChatInvites",
            ];
            for (const k of keys) {
              invoke("send_tdlib_request", {
                accountId: settingsAccount.account_id,
                requestJson: JSON.stringify({
                  "@type": "getUserPrivacySettingRules",
                  setting: { "@type": k },
                  "@extra": `privacy:${k}`,
                }),
              }).catch(console.error);
            }
          }}
          onChangePrivacy={(settingKey, val) => {
            const ruleType =
              val === "all"
                ? "userPrivacySettingRuleAllowAll"
                : val === "contacts"
                ? "userPrivacySettingRuleAllowContacts"
                : "userPrivacySettingRuleRestrictAll";
            setPrivacyByAccount((prev) => ({
              ...prev,
              [settingsAccount.account_id]: {
                ...(prev[settingsAccount.account_id] || {}),
                [settingKey]: val,
              },
            }));
            invoke("send_tdlib_request", {
              accountId: settingsAccount.account_id,
              requestJson: JSON.stringify({
                "@type": "setUserPrivacySettingRules",
                setting: { "@type": settingKey },
                rules: {
                  "@type": "userPrivacySettingRules",
                  rules: [{ "@type": ruleType }],
                },
              }),
            }).catch(console.error);
          }}
          lang={lang}
          sessions={sessionsByAccount[settingsAccount.account_id] || []}
          prefs={prefs}
          onUpdatePrefs={updatePrefs}
          onProxyUpdated={(proxy) => {
            updateSavedAccountProxy(settingsAccount.account_id, proxy);
            setProxyConfigsByAccount((prev) => ({ ...prev, [settingsAccount.account_id]: proxy }));
            setTimeout(() => refreshIpGeo(settingsAccount.account_id), 1200);
          }}
          onRefresh={() => refreshAccountDetails(settingsAccount.account_id)}
          onClose={() => setSettingsAccountId(null)}
        />
      )}
      <SideDrawer
        open={drawerOpen}
        accounts={accounts}
        activeAccountId={activeAccountId}
        meByAccount={meByAccount}
        avatarUrlsByAccount={avatarUrlsByAccount}
        proxyConfigs={proxyConfigsByAccount}
        ipGeoByAccount={ipGeoByAccount}
        theme={theme}
        lang={lang}
        onChangeLang={setLang}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onSelectAccount={setActiveAccountId}
        onAddAccountClick={() => setOpenAddTrigger((n) => n + 1)}
        onOpenMyProfile={() => {
          if (!activeAccountId) return;
          setSettingsInitialTab("profile");
          setSettingsAccountId(activeAccountId);
          refreshAccountDetails(activeAccountId);
        }}
        onOpenContacts={() => {
          if (!activeAccountId) return;
          setContactsOpen(true);
          invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({ "@type": "getContacts" }),
          }).catch(console.error);
        }}
        onOpenSavedMessages={openSavedMessages}
        onOpenArchive={() => setFolder("archive")}
        onOpenProxySettings={() => {
          if (!activeAccountId) return;
          setSettingsInitialTab("proxy");
          setSettingsAccountId(activeAccountId);
          refreshAccountDetails(activeAccountId);
        }}
        onOpenBotStudio={() => setShowBotPanel(true)}
        onOpenQuickScript={() => setQuickScriptOpen(true)}
        onOpenBulkSender={() => setBulkSenderOpen(true)}
        ghostMode={Boolean(prefs.ghostMode)}
        onToggleGhostMode={() => {
          const nextGhost = !prefs.ghostMode;
          updatePrefs({ ...prefs, ghostMode: nextGhost });
          for (const acc of accounts) {
            if (acc.auth_state === "authorizationStateReady") {
              invoke("send_tdlib_request", {
                accountId: acc.account_id,
                requestJson: JSON.stringify({
                  "@type": "setOption",
                  name: "online",
                  value: { "@type": "optionValueBoolean", value: !nextGhost },
                }),
              }).catch(() => {});
            }
          }
          setToast({
            accountId: activeAccountId || "",
            chatId: 0,
            title: nextGhost ? "👻 Режим призрака ВКЛ" : "👁 Режим призрака ВЫКЛ",
            text: nextGhost ? "Онлайн скрыт, сообщения не помечаются прочитанными." : "Обычный режим отображения онлайна и прочтения.",
          });
          setTimeout(() => setToast(null), 3500);
        }}
        onOpenScreenshotMenu={() => { setScreenshotCtx(null); setScreenshotModalOpen(true); }}
        onOpenWebSiteMenu={() => setWebSiteModalOpen(true)}
        accountHealthByAccount={accountHealthByAccount}
        checkingHealth={checkingHealth}
        onCheckAccountsHealth={(accId) => void checkAllAccountsHealth(accId)}
        onRestartAiDetection={() => {
          repliedMsgIdsRef.current.clear();
          setToast({
            accountId: activeAccountId || "",
            chatId: 0,
            title: "🔄 ИИ-детектор перезапущен",
            text: "Кэш обработанных сообщений очищен.",
          });
          setTimeout(() => setToast(null), 3000);
        }}
        onClose={() => setDrawerOpen(false)}
      />

      {postLoginSecurityAccId && (
        <div className="modal-backdrop" onClick={() => setPostLoginSecurityAccId(null)}>
          <div className="modal-card" style={{ width: "440px", maxWidth: "94vw" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>🔐 Защита аккаунта ({postLoginSecurityAccId})</h3>
            <p style={{ fontSize: "13px", lineHeight: 1.5, margin: "4px 0 14px" }}>
              Вы успешно вошли в аккаунт. Хотите сразу <strong>поставить/сменить облачный пароль 2FA</strong> или <strong>отвязать все прошлые сессии</strong>?
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <button
                className="btn primary"
                onClick={() => {
                  const accId = postLoginSecurityAccId;
                  setPostLoginSecurityAccId(null);
                  setSettingsInitialTab("privacy");
                  setSettingsAccountId(accId);
                  refreshAccountDetails(accId);
                }}
              >
                🔑 Поставить / сменить 2FA пароль
              </button>
              <button
                className="btn secondary"
                onClick={() => {
                  const accId = postLoginSecurityAccId;
                  setPostLoginSecurityAccId(null);
                  invoke("send_tdlib_request", {
                    accountId: accId,
                    requestJson: JSON.stringify({ "@type": "terminateAllOtherSessions" }),
                  })
                    .then(() => {
                      setToast({
                        accountId: accId,
                        chatId: 0,
                        title: `🛡 Запрос отправлен (${accId})`,
                        text: "Команда завершения других сессий отправлена в Telegram.",
                      });
                      setTimeout(() => setToast(null), 4000);
                    })
                    .catch(console.error);
                }}
              >
                🚪 Отвязать все прошлые сессии
              </button>
              <button className="btn secondary" onClick={() => setPostLoginSecurityAccId(null)}>
                Позже
              </button>
            </div>
          </div>
        </div>
      )}

      <BulkSenderModal
        open={bulkSenderOpen}
        accountId={activeAccountId}
        allAccountIds={[...accounts]
          .sort((a, b) => a.account_id.localeCompare(b.account_id, undefined, { numeric: true, sensitivity: "base" }))
          .map((a) => a.account_id)}
        runStates={bulkRunsByAccount}
        onSelectAccount={(id) => setActiveAccountId(id)}
        onStart={startBulkForAccount}
        onStop={stopBulkForAccount}
        onClearLogs={(id) =>
          setBulkRunsByAccount((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          })
        }
        onClose={() => setBulkSenderOpen(false)}
      />

      <QuickScriptModal
        open={quickScriptOpen}
        onClose={() => setQuickScriptOpen(false)}
        onSend={async (username, text, paraphrase, scriptId, scriptName) => {
          if (!activeAccountId) {
            throw new Error("Сначала выберите или авторизуйте аккаунт");
          }
          let finalText = text;
          if (paraphrase) {
            try {
              const aiPromise = invoke<string>("ai_assistant_chat", {
                userMessage: `Перефразируй этот текст скрипта естественно и вежливо для первого сообщения человеку, сохранив 100% смысла, цифр и ссылок. Верни ТОЛЬКО готовый текст сообщения без пояснений:\n\n${text}`,
                history: [],
                includeScripts: false,
              });
              const timeoutPromise = new Promise<string>((_, reject) =>
                setTimeout(() => reject(new Error("AI timeout")), 8000)
              );
              const candidate = (await Promise.race([aiPromise, timeoutPromise])).trim();
              const isErrorLike =
                !candidate ||
                candidate.startsWith("⚠️") ||
                candidate.startsWith("Ошибка") ||
                (text.trim().length > 40 && candidate.length < text.trim().length * 0.35);
              finalText = isErrorLike ? text : candidate;
            } catch {
              finalText = text;
            }
          }
          const extra = `quick_send:${Date.now()}`;
          pendingQuickSendRef.current[extra] = {
            accountId: activeAccountId,
            text: finalText.trim() || text,
            username,
            scriptId,
            scriptName,
          };
          await invoke("send_tdlib_request", {
            accountId: activeAccountId,
            requestJson: JSON.stringify({
              "@type": "searchPublicChat",
              username,
              "@extra": extra,
            }),
          });
        }}
      />

      <ScreenshotAiModal
        open={screenshotModalOpen}
        context={screenshotCtx}
        chats={activeChats}
        activeChatId={activeChatId}
        folderPath={prefs.screenshotFolderPath ?? "%USERPROFILE%\\Desktop\\tg-screenshots"}
        askAfterScript={prefs.screenshotAskAfterScript !== false}
        disabledScriptIds={prefs.screenshotDisabledScriptIds || []}
        onChangeFolderPath={(path) => updatePrefs({ ...prefs, screenshotFolderPath: path })}
        onChangeAskAfterScript={(enabled) => updatePrefs({ ...prefs, screenshotAskAfterScript: enabled })}
        onChangeDisabledScriptIds={(ids) => updatePrefs({ ...prefs, screenshotDisabledScriptIds: ids })}
        onCaptureScreenshot={async (chatId, folderPath) => {
          if (activeAccountId && activeChatId !== chatId) {
            openAndLoadChat(activeAccountId, chatId);
            await new Promise((resolve) => setTimeout(resolve, 350));
          }
          return await invoke<string>("capture_window_screenshot", {
            folderPath,
            fileName: `chat_${chatId}_${Date.now()}.png`,
          });
        }}
        onClose={() => setScreenshotModalOpen(false)}
      />

      <WebSiteAiModal
        open={webSiteModalOpen}
        siteUrl={prefs.webSiteUrl ?? "https://www.google.com"}
        siteInstructions={prefs.webSiteAiInstructions ?? ""}
        onChangeSiteUrl={(url) => updatePrefs({ ...prefs, webSiteUrl: url })}
        onChangeSiteInstructions={(text) => updatePrefs({ ...prefs, webSiteAiInstructions: text })}
        onOpenPanelProfiles={() => {
          setWebSiteModalOpen(false);
          setPanelProfilesModalOpen(true);
        }}
        onClose={() => setWebSiteModalOpen(false)}
      />

      <PanelProfilesModal
        open={panelProfilesModalOpen}
        siteUrl={prefs.webSiteUrl ?? "https://www.google.com"}
        siteInstructions={prefs.webSiteAiInstructions ?? ""}
        onApplyPanel={({ panelId, panelName, url, instructions, login, password }) => {
          saveActivePanelId(panelId);
          localStorage.setItem(
          PANEL_CREDS_STORAGE_KEY,
          JSON.stringify({
          panelId,
          url,
          login: (login || "").trim(),
          password: (password || "").trim(),
          })
        );

          updatePrefs({
            ...prefs,
            webSiteUrl: url || prefs.webSiteUrl,
            webSiteAiInstructions: instructions,
          });
          setToast({
            accountId: activeAccountId || "",
            chatId: 0,
            title: `🎛 Панель: ${panelName}`,
            text: url || "Инструкция для ИИ обновлена",
          });
          setTimeout(() => setToast(null), 3500);
        }}
        onClose={() => setPanelProfilesModalOpen(false)}
      />

            {(leadTasks.length > 0 || Boolean(linkVisitAlert) || watchedLinks.some((w) => !(w.hasVisited && w.hasClicked))) && (
        <div
          style={{
            position: "fixed",
            right: "18px",
            bottom: "18px",
            width: "410px",
            maxWidth: "93vw",
            maxHeight: "82vh",
            overflowY: "auto",
            zIndex: 1200,
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            paddingRight: "2px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              background: "var(--panel, #17212b)",
              border: "1px solid var(--border, #2b3a4a)",
              borderRadius: "10px",
              padding: "7px 12px",
              fontSize: "12px",
              boxShadow: "0 8px 20px rgba(0,0,0,0.3)",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ fontWeight: 700 }}>⚡ Очередь этапов и ссылок</span>
              <span
                style={{
                  background: "rgba(59,130,246,0.18)",
                  color: "#60a5fa",
                  borderRadius: "999px",
                  padding: "1px 8px",
                  fontSize: "11px",
                  fontWeight: 700,
                }}
              >
                {leadTasks.length + (linkVisitAlert ? 1 : 0) + watchedLinks.filter((w) => !(w.hasVisited && w.hasClicked)).length}
              </span>
            </div>
            <div style={{ display: "flex", gap: "6px" }}>
              <button
                className="btn small secondary"
                onClick={() => setStackCollapsed((c) => !c)}
              >
                {stackCollapsed ? "Развернуть" : "Свернуть"}
              </button>
              {leadTasks.length > 0 && (
                <button
                  className="btn small secondary"
                  onClick={() => {
                    setLeadTasks([]);
                    setActiveLeadTask(null);
                  }}
                >
                  Очистить этапы
                </button>
              )}
            </div>
          </div>

          {!stackCollapsed && linkVisitAlert && (
            <div
              style={{
                background: "var(--panel, #17212b)",
                border: "1px solid #22c55e",
                borderLeft: "5px solid #22c55e",
                borderRadius: "12px",
                padding: "12px 14px",
                boxShadow: "0 12px 28px rgba(0,0,0,0.42)",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
                flexShrink: 0,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    color: "#4ade80",
                    background: "rgba(34,197,94,0.14)",
                    padding: "2px 8px",
                    borderRadius: "999px",
                  }}
                >
                  {linkVisitAlert.hasClicked ? "Клик по кнопке зафиксирован" : "Переход по ссылке зафиксирован"}
                </span>
                <button className="icon-btn" onClick={() => setLinkVisitAlert(null)}>✕</button>
              </div>
              <div style={{ fontSize: "12px", color: "var(--text)", lineHeight: 1.45 }}>
                Клиент: <b>{linkVisitAlert.peerName}</b> · Тел.: <b>{linkVisitAlert.phone || "—"}</b><br />
                Ссылка: <span style={{ color: "#60a5fa", wordBreak: "break-all" }}>{linkVisitAlert.link}</span><br />
                {linkVisitAlert.visitedAt && <>Переход: <b>{linkVisitAlert.visitedAt}</b><br /></>}
                {linkVisitAlert.artifact && (
                  <div
                    style={{
                      marginTop: "6px",
                      padding: "7px 9px",
                      borderRadius: "8px",
                      background: "rgba(34,197,94,0.09)",
                      border: "1px solid rgba(34,197,94,0.28)",
                      fontSize: "11px",
                      color: "#bbf7d0",
                      wordBreak: "break-all",
                    }}
                  >
                    📁 Папка: <b>{linkVisitAlert.artifact.folderPath}</b><br />
                    📸 Скриншот сохранён автоматически<br />
                    📄 Файл данных (.txt): <b>{linkVisitAlert.artifact.txtPath}</b>
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <button
                  className="btn small primary"
                  style={{ flex: 1 }}
                  onClick={() => {
                    const alertTask = linkVisitAlert;
                    setActiveAccountId(alertTask.accountId);
                    openAndLoadChat(alertTask.accountId, alertTask.chatId);
                    setLinkVisitAlert(null);
                  }}
                >
                  Открыть чат
                </button>
                <button
                  className="btn small secondary"
                  onClick={() => {
                    const id = linkVisitAlert.id;
                    setLinkVisitAlert(null);
                    setWatchedLinks((prev) => prev.filter((w) => w.id !== id));
                  }}
                >
                  Завершить
                </button>
              </div>
            </div>
          )}

          {!stackCollapsed &&
            leadTasks.map((taskItem, idx) => {
              const isStageOne =
                taskItem.stage === "awaiting_phone" || taskItem.stage === "generating_link";
              const accentColor = isStageOne ? "#f59e0b" : "#a855f7";
              const badgeLabel =
                taskItem.stage === "awaiting_phone"
                  ? `Этап 1 · #${idx + 1} · Нужен телефон`
                  : taskItem.stage === "generating_link"
                  ? `Этап 1 · #${idx + 1} · Создание ссылки`
                  : taskItem.stage === "sending"
                  ? `Этап 2 · #${idx + 1} · Отправка`
                  : `Этап 2 · #${idx + 1} · Согласование`;

              return (
                <div
                  key={taskItem.id}
                  style={{
                    background: "var(--panel, #17212b)",
                    border: "1px solid var(--border, #2b3a4a)",
                    borderLeft: `5px solid ${accentColor}`,
                    borderRadius: "12px",
                    padding: "12px 14px",
                    boxShadow: "0 10px 26px rgba(0,0,0,0.38)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    flexShrink: 0,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 700,
                        color: accentColor,
                        background: isStageOne ? "rgba(245,158,11,0.14)" : "rgba(168,85,247,0.15)",
                        padding: "2px 8px",
                        borderRadius: "999px",
                      }}
                    >
                      {badgeLabel}
                    </span>
                    <button className="icon-btn" onClick={() => dismissLeadTaskById(taskItem.id)}>✕</button>
                  </div>

                  <div style={{ fontSize: "12px", color: "var(--muted)", lineHeight: 1.4 }}>
                    Собеседник: <b style={{ color: "var(--text)" }}>{taskItem.peerName}</b> (ID: {taskItem.chatId})<br />
                    Скрипт: <b style={{ color: "var(--text)" }}>{taskItem.scriptName}</b>
                  </div>

                  {taskItem.errorMsg && (
                    <div className="status-banner error" style={{ margin: 0, fontSize: "11px" }}>
                      {taskItem.errorMsg}
                    </div>
                  )}

                  {isStageOne ? (
                    manualLinkModeByTask[taskItem.id] ? (
                      <>
                        <label style={{ fontSize: "12px" }}>
                          Своя ссылка (автоматизация панели будет пропущена)
                          <input
                            type="url"
                            placeholder="https://..."
                            value={manualLinkInputByTask[taskItem.id] || ""}
                            onChange={(e) =>
                              setManualLinkInputByTask((prev) => ({
                                ...prev,
                                [taskItem.id]: e.target.value,
                              }))
                            }
                          />
                        </label>
                        <div style={{ display: "flex", gap: "8px" }}>
                          <button
                            className="btn primary"
                            style={{ flex: 1 }}
                            disabled={!(manualLinkInputByTask[taskItem.id] || "").trim().match(/^https?:\/\/\S+$/i)}
                            onClick={() => {
                              const customUrl = (manualLinkInputByTask[taskItem.id] || "").trim();
                              if (!/^https?:\/\/\S+$/i.test(customUrl)) return;
                              const composed = TwoStepLeadWorkflow.composeScriptWithLink(
                                taskItem.baseScriptText,
                                customUrl
                              );
                              patchLeadTaskById(taskItem.id, (prev) => ({
                                ...prev,
                                stage: "awaiting_final_approval",
                                generatedLink: customUrl,
                                finalComposedText: composed,
                                isManualLink: true,
                                errorMsg: undefined,
                              }));
                              setManualLinkModeByTask((prev) => ({ ...prev, [taskItem.id]: false }));
                              setManualLinkInputByTask((prev) => ({ ...prev, [taskItem.id]: "" }));
                            }}
                          >
                            Применить ссылку
                          </button>
                          <button
                            className="btn secondary"
                            onClick={() =>
                              setManualLinkModeByTask((prev) => ({ ...prev, [taskItem.id]: false }))
                            }
                          >
                            Назад
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <label style={{ fontSize: "12px" }}>
                          Номер телефона клиента
                          <input
                            placeholder="+79991234567"
                            value={taskItem.phoneInput}
                            disabled={taskItem.stage === "generating_link"}
                            onChange={(e) =>
                              patchLeadTaskById(taskItem.id, (prev) => ({
                                ...prev,
                                phoneInput: e.target.value,
                                errorMsg: undefined,
                              }))
                            }
                          />
                        </label>
                        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                          <button
                            className="btn primary"
                            style={{ flex: 1 }}
                            disabled={taskItem.stage === "generating_link"}
                            onClick={async () => {
                              const currentPhone = taskItem.phoneInput;
                              patchLeadTaskById(taskItem.id, (prev) => ({
                                ...prev,
                                stage: "generating_link",
                                errorMsg: undefined,
                              }));
                              try {
                                const { panelUrl, loginVal, passwordVal } = getPanelCredentials(prefs);

                                const link = await TwoStepLeadWorkflow.generateLinkOnPanel({
                                  panelUrl,
                                  loginVal,
                                  passwordVal,
                                  phoneNumber: currentPhone,
                                  fullName: taskItem.peerName,
                                  panelInstructions: prefs.webSiteAiInstructions || "",
                                } as any);
                                const composed = TwoStepLeadWorkflow.composeScriptWithLink(
                                  taskItem.baseScriptText,
                                  link
                                );
                                patchLeadTaskById(taskItem.id, (prev) => ({
                                  ...prev,
                                  stage: "awaiting_final_approval",
                                  generatedLink: link,
                                  finalComposedText: composed,
                                  isManualLink: false,
                                }));
                              } catch (e: any) {
                                patchLeadTaskById(taskItem.id, (prev) => ({
                                  ...prev,
                                  stage: "awaiting_phone",
                                  errorMsg: String(e),
                                }));
                              }
                            }}
                          >
                            {taskItem.stage === "generating_link"
                              ? "Генерация ссылки..."
                              : "Подтвердить и создать ссылку"}
                          </button>
                          <button
                            className="btn secondary"
                            disabled={taskItem.stage === "generating_link"}
                            onClick={() =>
                              setManualLinkModeByTask((prev) => ({ ...prev, [taskItem.id]: true }))
                            }
                          >
                            Вставить свою ссылку
                          </button>
                          <button className="btn secondary" onClick={() => dismissLeadTaskById(taskItem.id)}>
                            Отмена
                          </button>
                        </div>
                      </>
                    )
                  ) : (
                    <>
                      <div style={{ fontSize: "12px", color: "#4ade80", wordBreak: "break-all" }}>
                        Ссылка: {taskItem.generatedLink}
                      </div>
                      <label style={{ fontSize: "12px" }}>
                        Текст ответа (можно отредактировать)
                        <textarea
                          rows={3}
                          value={taskItem.finalComposedText || ""}
                          disabled={taskItem.stage === "sending"}
                          onChange={(e) =>
                            patchLeadTaskById(taskItem.id, (prev) => ({
                              ...prev,
                              finalComposedText: e.target.value,
                            }))
                          }
                        />
                      </label>
                      <div style={{ display: "flex", gap: "8px" }}>
                        <button
                          className="btn primary"
                          style={{ flex: 1 }}
                          disabled={taskItem.stage === "sending"}
                          onClick={async () => {
                            const textToSend = (taskItem.finalComposedText || "").trim();
                            if (!textToSend) return;
                            patchLeadTaskById(taskItem.id, (prev) => ({
                              ...prev,
                              stage: "sending",
                            }));
                            try {
                              await invoke("send_tdlib_request", {
                                accountId: taskItem.accountId,
                                requestJson: JSON.stringify({
                                  "@type": "sendMessage",
                                  chat_id: taskItem.chatId,
                                  input_message_content: {
                                    "@type": "inputMessageText",
                                    text: { "@type": "formattedText", text: textToSend },
                                  },
                                }),
                              });
                              const { panelUrl, loginVal, passwordVal } = getPanelCredentials(prefs);

                              if (taskItem.generatedLink) {
                                setWatchedLinks((prev) => [
                                  {
                                    id: taskItem.id,
                                    accountId: taskItem.accountId,
                                    chatId: taskItem.chatId,
                                    peerName: taskItem.peerName,
                                    phone: taskItem.phoneInput,
                                    link: taskItem.generatedLink!,
                                    panelUrl,
                                    loginVal,
                                    passwordVal,
                                    scriptId: taskItem.scriptId,
                                    scriptName: taskItem.scriptName,
                                    sentText: textToSend,
                                    startedAt: Date.now(),
                                    hasVisited: false,
                                    hasClicked: false,
                                    isManual: Boolean(taskItem.isManualLink),
                                  },
                                  ...prev.filter((w) => w.id !== taskItem.id),
                                ].slice(0, 10));
                              }
                              dismissLeadTaskById(taskItem.id);
                              setToast({
                                accountId: taskItem.accountId,
                                chatId: taskItem.chatId,
                                title: "Согласованная отправка",
                                text: `Сообщение со ссылкой отправлено (${taskItem.peerName}). Мониторинг перехода запущен.`,
                              });
                              setTimeout(() => setToast(null), 3500);
                            } catch (e: any) {
                              patchLeadTaskById(taskItem.id, (prev) => ({
                                ...prev,
                                stage: "awaiting_final_approval",
                                errorMsg: String(e),
                              }));
                            }
                          }}
                        >
                          {taskItem.stage === "sending"
                            ? "Отправка..."
                            : "Даю согласие, отправить"}
                        </button>
                        <button className="btn secondary" onClick={() => dismissLeadTaskById(taskItem.id)}>
                          Отмена
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}

          {!stackCollapsed &&
            watchedLinks
              .filter((w) => !(w.hasVisited && w.hasClicked))
              .map((current) => (
                <div
                  key={current.id}
                  style={{
                    background: "var(--panel, #17212b)",
                    border: "1px solid var(--border, #2b3a4a)",
                    borderLeft: "5px solid #38bdf8",
                    borderRadius: "10px",
                    padding: "10px 12px",
                    boxShadow: "0 8px 20px rgba(0,0,0,0.32)",
                    fontSize: "12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px",
                    flexShrink: 0,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                    <span style={{ color: "#38bdf8", fontWeight: 700 }}>
                      👁 Мониторинг · <b>{current.peerName}</b>
                    </span>
                    <button
                      className="icon-btn"
                      onClick={() => setWatchedLinks((prev) => prev.filter((w) => w.id !== current.id))}
                      title="Остановить мониторинг"
                    >
                      ✕
                    </button>
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--muted)" }}>
                    {current.hasVisited ? "Переход зафиксирован, ждём кнопку" : "Ожидаем переход по ссылке"} · Тел.: {current.phone || "—"}
                  </div>
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      className="btn small secondary"
                      style={{ flex: 1 }}
                      onClick={() => void checkWatchedLinksOnce([current])}
                    >
                      🔄 Проверить сейчас
                    </button>
                    <button
                      className="btn small"
                      onClick={() => {
                        setActiveAccountId(current.accountId);
                        openAndLoadChat(current.accountId, current.chatId);
                        setScreenshotCtx({
                          accountId: current.accountId,
                          chatId: current.chatId,
                          peerName: current.peerName,
                          scriptId: current.scriptId || undefined,
                          scriptName: current.scriptName || "Мониторинг ссылки",
                          replyText: current.sentText,
                          triggeredAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                        });
                        setScreenshotModalOpen(true);
                      }}
                    >
                      📸 Скриншот
                    </button>
                  </div>
                </div>
              ))}
        </div>
      )}

      {contactsOpen && activeAccountId && (
        <ContactsModal
          contacts={(contactIdsByAccount[activeAccountId] || [])
            .map((uid) => usersByAccount[activeAccountId]?.[uid])
            .filter(Boolean)}
          avatarUrls={avatarUrls}
          statuses={userStatusByAccount[activeAccountId] || {}}
          onSelectUser={(uid) => {
            invoke("send_tdlib_request", {
              accountId: activeAccountId,
              requestJson: JSON.stringify({ "@type": "createPrivateChat", user_id: uid, force: false }),
            }).catch(console.error);
          }}
          onRefresh={() => {
            invoke("send_tdlib_request", {
              accountId: activeAccountId,
              requestJson: JSON.stringify({ "@type": "getContacts" }),
            }).catch(console.error);
          }}
          onClose={() => setContactsOpen(false)}
        />
      )}

      {previewChat && activeAccountId && (
        <div className="modal-backdrop" onClick={() => setPreviewChat(null)}>
          <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
            <div className="card-head">
              <h3>
                {tr(lang, "previewTitle")}:{" "}
                {previewChat.isSavedMessages ? tr(lang, "savedMessages") : previewChat.title}
              </h3>
              <button className="btn small secondary" onClick={() => setPreviewChat(null)}>
                ✕
              </button>
            </div>
            <div className="sessions-list" style={{ maxHeight: "360px", padding: "4px" }}>
              {(messagesByChat[`${activeAccountId}:${previewChat.id}`] || []).length === 0 ? (
                <div className="empty-hint">...</div>
              ) : (
                (messagesByChat[`${activeAccountId}:${previewChat.id}`] || []).slice(-12).map((m) => (
                  <div key={m.id} className={`msg-bubble ${m.isOutgoing ? "out" : "in"}`} style={{ maxWidth: "92%" }}>
                    <div className="msg-sender">
                      <span>{m.sender}</span>
                      <span className="msg-time">{m.time}</span>
                    </div>
                    <div style={{ whiteSpace: "pre-wrap", fontSize: "13px" }}>
                      {m.text || (m.media ? `[${m.media.kind}]` : "")}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="modal-actions">
              <button
                className="btn primary"
                onClick={() => {
                  const target = previewChat;
                  setPreviewChat(null);
                  openAndLoadChat(activeAccountId, target.id, target.userId);
                }}
              >
                {tr(lang, "close")} / Открыть
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className="toast-notice"
          onClick={() => {
            setActiveAccountId(toast.accountId);
            openAndLoadChat(toast.accountId, toast.chatId);
            setToast(null);
          }}
        >
          <strong style={{ fontSize: "13px" }}>{toast.title}</strong>
          <div style={{ fontSize: "12px", color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {toast.text}
          </div>
        </div>
      )}
    </div>
  );
}