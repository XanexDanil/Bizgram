import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AccountSwitcher } from "./components/AccountSwitcher";
import { AccountSettingsModal } from "./components/AccountSettingsModal";
import { SideDrawer } from "./components/SideDrawer";
import { ContactsModal } from "./components/ContactsModal";
import { QuickScriptModal } from "./components/QuickScriptModal";
import { ScreenshotAiModal } from "./components/ScreenshotAiModal";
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

export default function App() {
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [chatsByAccount, setChatsByAccount] = useState<Record<string, ChatSummary[]>>({});
  const [archiveChatsByAccount, setArchiveChatsByAccount] = useState<Record<string, ChatSummary[]>>({});
  const [folder, setFolder] = useState<"main" | "archive">("main");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [quickScriptOpen, setQuickScriptOpen] = useState(false);
  const [screenshotModalOpen, setScreenshotModalOpen] = useState(false);
  const [screenshotCtx, setScreenshotCtx] = useState<ScreenshotPromptContext | null>(null);

  const triggerScreenshotPrompt = (ctx: ScreenshotPromptContext) => {
    if (prefsRef.current.screenshotAskAfterScript === false) return;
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
  chatsByAccountRef.current = chatsByAccount;

  const updatePrefs = (next: AccountSettingsPrefs) => {
    setPrefs(next);
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
  };

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const searchIdsRef = useRef<Set<number>>(new Set());
  const pendingPhonesRef = useRef<Record<string, string>>({});
  const pendingQuickSendRef = useRef<Record<string, { accountId: string; text: string; username: string; scriptId?: string; scriptName?: string }>>({});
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
    if (prefsRef.current.markReadOnOpen && chatId !== -999001 && chatId !== -999002 && chatId !== -999003) {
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
          alert(`Не удалось найти @${item.username}: ${payload.message}`);
        } else if (payload.message === "FRESH_RESET_AUTHORISATION_FORBIDDEN") {
          alert("Telegram запрещает завершать другие сессии первые ~24 часа после входа с нового устройства. Попробуйте позже.");
        } else if (payload.code >= 400) {
          alert(`Telegram (${payload.code}): ${payload.message}`);
        }
      }

      if (type === "ok" && typeof payload["@extra"] === "string" && payload["@extra"].startsWith("terminate_session:")) {
        invoke("send_tdlib_request", {
          accountId: account_id,
          requestJson: JSON.stringify({ "@type": "getActiveSessions" }),
        }).catch(console.error);
      }

      if (type === "updateMessageSendFailed") {
        alert(`Ошибка отправки (${payload.error?.code}): ${payload.error?.message}`);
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
        if (authType === "authorizationStateReady") {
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
        if (type === "chat" && chatExtra.startsWith("quick_send:") && pendingQuickSendRef.current[chatExtra]) {
          const qs = pendingQuickSendRef.current[chatExtra];
          delete pendingQuickSendRef.current[chatExtra];
          userInteractedChatsRef.current.add(`${account_id}:${chat.id}`);
          setChatsByAccount((prev) => {
            const existing = (prev[account_id] || []).filter((c) => c.id !== chat.id);
            return { ...prev, [account_id]: [...existing, summary] };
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
            .then(() => {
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
            })
            .catch(console.error);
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
          } else if (prefsRef.current.markReadOnOpen) {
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
          isFresh &&
          msg.chat_id > 0 &&
          msg.chat_id !== mySelfId &&
          msg.content?.text?.text &&
          prefsRef.current.autoDeleteOnAbuse !== false
        ) {
          const lowerIncoming = msg.content.text.text.toLowerCase();
          const keywords = (prefsRef.current.abuseKeywords || DEFAULT_ABUSE_KEYWORDS)
            .split(",")
            .map((w) => w.trim().toLowerCase())
            .filter((w) => w.length >= 3);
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
            invoke("send_tdlib_request", {
              accountId: account_id,
              requestJson: JSON.stringify({
                "@type": "deleteChatHistory",
                chat_id: msg.chat_id,
                remove_from_chat_list: true,
                revoke: true,
              }),
            }).catch(console.error);

            setBotLogs((prev) => [
              {
                timestamp: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
                user: `${account_id} ← ${peerLabel}`,
                message: msg.content.text.text,
                matched_script: "__abuse_autodelete__",
                confidence: 1,
                status: `🗑 Чат удалён (триггер: ${matchedAbuse})`,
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
              const passed85 = res.confidence >= 0.85 || Boolean(res.blocked_by_guard);
              const willAutoSend = Boolean(prefsRef.current.aiAutoReplyPrivate && reply && passed85);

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

  return (
    <div className="app-shell">
      <AccountSwitcher
        accounts={accounts}
        activeAccountId={activeAccountId}
        proxyConfigs={proxyConfigsByAccount}
        connectionStates={connectionStates}
        ipGeoByAccount={ipGeoByAccount}
        onSelect={setActiveAccountId}
        onAddAccount={handleAddAccount}
        onOpenAccountSettings={(id) => {
          setSettingsInitialTab("profile");
          setSettingsAccountId(id);
          refreshAccountDetails(id);
        }}
        onOpenBotStudio={() => setShowBotPanel(true)}
        openAddTrigger={openAddTrigger}
        lang={lang}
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
        onOpenScreenshotMenu={() => { setScreenshotCtx(null); setScreenshotModalOpen(true); }}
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
                const reply = await invoke<string>("ai_assistant_chat", { userMessage: text, history });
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
                const res = await invoke<AiAnalysisResult>("ai_analyze_incoming", {
                  userMessage: lastIncoming.text,
                  peerName: peerLabel,
                  history,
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
                if (!res.exact_reply && !res.paraphrased_reply && res.final_reply) {
                  lines.push(`💡 Ответ ИИ: ${res.final_reply}`);
                }
                const aiMsg: ChatMessage = {
                  id: Date.now(),
                  sender: "ИИ-Аналитик",
                  text: lines.join("\n"),
                  time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
                  isOutgoing: false,
                  analysis: {
                    ...res,
                    peerName: peerLabel,
                    peerChatId: activeChatId,
                    accountId: activeAccountId,
                    incomingText: lastIncoming.text,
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
        avatarUrls={avatarUrls}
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
        onOpenScreenshotMenu={() => { setScreenshotCtx(null); setScreenshotModalOpen(true); }}
        onClose={() => setDrawerOpen(false)}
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
              finalText = await invoke<string>("ai_assistant_chat", {
                userMessage: `Перефразируй этот текст скрипта естественно и вежливо для первого сообщения человеку, сохранив 100% смысла, цифр и ссылок. Верни ТОЛЬКО готовый текст сообщения без пояснений:\n\n${text}`,
                history: [],
              });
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