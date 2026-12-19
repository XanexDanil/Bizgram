import { useEffect, useState } from "react";
import type { ChatSummary } from "../types";
import { type Lang, tr } from "../i18n";

export const GUIDE_CHAT_ID = -999001;
export const AI_CHAT_ID = -999002;
export const AI_ANALYZER_CHAT_ID = -999003;

interface Props {
  chats: ChatSummary[];
  archiveChats: ChatSummary[];
  searchResults: ChatSummary[];
  activeChatId: number | null;
  serviceBotUsername: string;
  folder: "main" | "archive";
  avatarUrls: Record<number, string>;
  lang?: Lang;
  onChangeFolder: (folder: "main" | "archive") => void;
  onOpenDrawer: () => void;
  onOpenSavedMessages: () => void;
  onSelectChat: (chatId: number) => void;
  onLiveSearch: (query: string) => void;
  onSearchExact: (username: string) => void;
  onOpenBotPanel: () => void;
  onOpenQuickScript?: () => void;
  onOpenBulkSender?: () => void;
  bulkRunning?: boolean;
  onOpenScreenshotMenu?: () => void;
  onOpenWebSiteMenu?: () => void;
  onPreviewChat?: (chat: ChatSummary) => void;
  onTogglePinChat?: (chat: ChatSummary) => void;
  onMarkChatRead?: (chat: ChatSummary) => void;
  onToggleMuteChat?: (chat: ChatSummary) => void;
  onToggleArchiveChat?: (chat: ChatSummary) => void;
  onClearChatItem?: (chat: ChatSummary) => void;
  onDeleteChatItem?: (chat: ChatSummary) => void;
}

export function ChatList({
  chats,
  archiveChats,
  searchResults,
  activeChatId,
  serviceBotUsername,
  folder,
  avatarUrls,
  lang = "ru",
  onChangeFolder,
  onOpenDrawer,
  onOpenSavedMessages,
  onSelectChat,
  onLiveSearch,
  onSearchExact,
  onOpenBotPanel,
  onOpenQuickScript,
  onOpenBulkSender,
  bulkRunning,
  onOpenScreenshotMenu,
  onOpenWebSiteMenu,
  onPreviewChat,
  onTogglePinChat,
  onMarkChatRead,
  onToggleMuteChat,
  onToggleArchiveChat,
  onClearChatItem,
  onDeleteChatItem,
}: Props) {
  const [searchQuery, setSearchQuery] = useState("");
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; chat: ChatSummary } | null>(null);

  useEffect(() => {
    const clean = searchQuery.trim().replace(/^@/, "");
    const timer = setTimeout(() => {
      onLiveSearch(clean);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [ctxMenu]);

  const activeList = folder === "archive" ? archiveChats : chats;
  const sorted = [...activeList].sort((a, b) => {
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    if (a.isServiceBot && !b.isServiceBot) return -1;
    if (!a.isServiceBot && b.isServiceBot) return 1;
    return (b.lastMessageTimestamp || 0) - (a.lastMessageTimestamp || 0);
  });

  const handleExact = () => {
    const clean = searchQuery.trim().replace(/^@/, "");
    if (!clean) return;
    onSearchExact(clean);
  };

  return (
    <section className="chat-list-panel">
      <div className="pinned-bot-card">
        <div>
          <div className="pinned-badge">{tr(lang, "botPanelTitle")}</div>
          <div className="pinned-name">
            {serviceBotUsername ? `@${serviceBotUsername.replace(/^@/, "")}` : tr(lang, "noServiceBot")}
          </div>
        </div>
        <button className="btn small" onClick={onOpenBotPanel}>
          {tr(lang, "configure")}
        </button>
      </div>

      <div className="search-bar-wrap" style={{ alignItems: "center" }}>
        <button className="icon-btn" title="Меню" onClick={onOpenDrawer} style={{ fontSize: "18px", padding: "4px 8px", flexShrink: 0 }}>
          ☰
        </button>
        <input
          style={{ flex: 1, minWidth: 0 }}
          placeholder={tr(lang, "searchPlaceholder")}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleExact()}
        />
        <button className="btn small" style={{ flexShrink: 0 }} onClick={handleExact}>
          {tr(lang, "find")}
        </button>
      </div>

      {(onOpenQuickScript || onOpenBulkSender || onOpenScreenshotMenu || onOpenWebSiteMenu) && (
        <div className="quick-actions-row">
          {onOpenQuickScript && (
            <button
              className="quick-action-btn"
              title="Быстрая отправка скрипта по @username"
              onClick={onOpenQuickScript}
            >
              <span className="qa-ico">🚀</span>
              <span>Скрипт</span>
            </button>
          )}
          {onOpenBulkSender && (
            <button
              className={`quick-action-btn ${bulkRunning ? "active" : ""}`}
              title="Рассылка по базе @username"
              onClick={onOpenBulkSender}
            >
              <span className="qa-ico">📨</span>
              <span>База{bulkRunning ? " ●" : ""}</span>
            </button>
          )}
          {onOpenScreenshotMenu && (
            <button
              className="quick-action-btn"
              title="Скриншот чата и обсуждение с ИИ"
              onClick={onOpenScreenshotMenu}
            >
              <span className="qa-ico">📸</span>
              <span>Скрин</span>
            </button>
          )}
          {onOpenWebSiteMenu && (
            <button
              className="quick-action-btn"
              title="Сайт / обучение ИИ"
              onClick={onOpenWebSiteMenu}
            >
              <span className="qa-ico">🌐</span>
              <span>Сайт</span>
            </button>
          )}
        </div>
      )}

      <div className="folder-tabs">
        <button
          className={`folder-tab ${folder === "main" ? "active" : ""}`}
          onClick={() => onChangeFolder("main")}
        >
          {tr(lang, "allChats")} ({chats.length})
        </button>
        <button
          className={`folder-tab ${folder === "archive" ? "active" : ""}`}
          onClick={() => onChangeFolder("archive")}
        >
          {tr(lang, "archive")} ({archiveChats.length})
        </button>
        <button
          className="folder-tab"
          onClick={onOpenSavedMessages}
          title={tr(lang, "savedMessages")}
        >
          🔖 {tr(lang, "savedShort")}
        </button>
      </div>

      {searchQuery.trim() && searchResults.length > 0 && (
        <div className="search-dropdown">
          <div className="search-dropdown-title">{tr(lang, "find")}</div>
          {searchResults.map((res) => (
            <button
              key={`sr_${res.id}`}
              className="chat-item"
              onClick={() => {
                onSelectChat(res.id);
                setSearchQuery("");
              }}
            >
              <div className="chat-row-top">
                <span className="chat-title">{res.title}</span>
                {res.username && <span className="chat-time">@{res.username}</span>}
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="chat-items">
        {folder === "main" && (
          <>
            <button
              className={`chat-item pinned-local ${activeChatId === AI_CHAT_ID ? "active" : ""}`}
              onClick={() => onSelectChat(AI_CHAT_ID)}
            >
              <div className="chat-row-top">
                <span className="chat-title">
                  {tr(lang, "aiAssistant")} <span className="bot-tag">AI</span>
                </span>
                <span className="chat-time">AI</span>
              </div>
              <div className="chat-preview">{tr(lang, "aiAssistantSub")}</div>
            </button>

            <button
              className={`chat-item pinned-local ${activeChatId === AI_ANALYZER_CHAT_ID ? "active" : ""}`}
              onClick={() => onSelectChat(AI_ANALYZER_CHAT_ID)}
            >
              <div className="chat-row-top">
                <span className="chat-title">
                  {tr(lang, "aiAnalyzer")} <span className="bot-tag" style={{ background: "#7c3aed" }}>ANALYZE</span>
                </span>
                <span className="chat-time">CRM</span>
              </div>
              <div className="chat-preview">{tr(lang, "aiAnalyzerSub")}</div>
            </button>

            <button
              className={`chat-item pinned-local ${activeChatId === GUIDE_CHAT_ID ? "active" : ""}`}
              onClick={() => onSelectChat(GUIDE_CHAT_ID)}
            >
              <div className="chat-row-top">
                <span className="chat-title">
                  {tr(lang, "guideTitle")} <span className="bot-tag">INFO</span>
                </span>
                <span className="chat-time">INFO</span>
              </div>
              <div className="chat-preview">{tr(lang, "guideSub")}</div>
            </button>
          </>
        )}

        {sorted.length === 0 ? (
          <div className="empty-hint">
            {folder === "archive" ? tr(lang, "emptyArchive") : tr(lang, "emptyChats")}
          </div>
        ) : (
          sorted.map((chat) => {
            const av = chat.avatarFileId ? avatarUrls[chat.avatarFileId] : undefined;
            const displayTitle = chat.isSavedMessages ? tr(lang, "savedMessages") : chat.title;
            return (
              <button
                key={chat.id}
                className={`chat-item ${chat.id === activeChatId ? "active" : ""}`}
                onClick={() => onSelectChat(chat.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtxMenu({
                    x: Math.min(e.clientX, window.innerWidth - 230),
                    y: Math.min(e.clientY, window.innerHeight - 260),
                    chat,
                  });
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: "10px" }}
              >
                {chat.isSavedMessages ? (
                  <div className="avatar-circle sm placeholder" style={{ background: "#2563eb" }}>
                    🔖
                  </div>
                ) : av ? (
                  <img src={av} alt="" className="avatar-circle sm" />
                ) : (
                  <div className="avatar-circle sm placeholder">
                    {displayTitle.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: "3px" }}>
                  <div className="chat-row-top">
                    <span className="chat-title">
                      {chat.isPinned ? "📌 " : ""}
                      {displayTitle}
                      {chat.isMuted ? " 🔇" : ""}
                      {chat.isServiceBot && <span className="bot-tag">BOT</span>}
                    </span>
                    {chat.lastMessageTime && <span className="chat-time">{chat.lastMessageTime}</span>}
                  </div>
                  {(chat.lastMessage || (chat.unreadCount && chat.unreadCount > 0)) && (
                    <div className="chat-row-bottom">
                      <div className="chat-preview">{chat.lastMessage || ""}</div>
                      {chat.unreadCount && chat.unreadCount > 0 ? (
                        <span className="unread-badge">{chat.unreadCount}</span>
                      ) : null}
                    </div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {ctxMenu && (
        <div
          className="chat-context-menu"
          style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="ctx-item"
            onClick={() => {
              onPreviewChat?.(ctxMenu.chat);
              setCtxMenu(null);
            }}
          >
            {tr(lang, "ctxPreview")}
          </button>
          <button
            className="ctx-item"
            onClick={() => {
              onTogglePinChat?.(ctxMenu.chat);
              setCtxMenu(null);
            }}
          >
            {ctxMenu.chat.isPinned ? tr(lang, "ctxUnpin") : tr(lang, "ctxPin")}
          </button>
          <button
            className="ctx-item"
            onClick={() => {
              onMarkChatRead?.(ctxMenu.chat);
              setCtxMenu(null);
            }}
          >
            {tr(lang, "ctxMarkRead")}
          </button>
          <button
            className="ctx-item"
            onClick={() => {
              onToggleMuteChat?.(ctxMenu.chat);
              setCtxMenu(null);
            }}
          >
            {ctxMenu.chat.isMuted ? tr(lang, "ctxUnmute") : tr(lang, "ctxMute")}
          </button>
          <button
            className="ctx-item"
            onClick={() => {
              onToggleArchiveChat?.(ctxMenu.chat);
              setCtxMenu(null);
            }}
          >
            {ctxMenu.chat.isArchived ? tr(lang, "ctxUnarchive") : tr(lang, "ctxArchive")}
          </button>
          <button
            className="ctx-item"
            onClick={() => {
              onClearChatItem?.(ctxMenu.chat);
              setCtxMenu(null);
            }}
          >
            🧹 Очистить историю
          </button>
          <button
            className="ctx-item danger"
            onClick={() => {
              onDeleteChatItem?.(ctxMenu.chat);
              setCtxMenu(null);
            }}
          >
            {tr(lang, "ctxDelete")}
          </button>
        </div>
      )}
    </section>
  );
}
