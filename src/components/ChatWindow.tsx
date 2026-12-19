import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AccountInfo, ChatMessage, ChatSummary, StickerItem, UserProfileInfo } from "../types";
import { type Lang, tr } from "../i18n";
import { AI_ANALYZER_CHAT_ID, AI_CHAT_ID, GUIDE_CHAT_ID } from "./ChatList";
import { StickerView } from "./StickerView";

interface Props {
  account: AccountInfo | null;
  chat: ChatSummary | null;
  chatId: number | null;
  messages: ChatMessage[];
  peerProfile: UserProfileInfo | null;
  peerStatus?: string;
  avatarUrls?: Record<number, string>;
  stickers?: StickerItem[];
  onLoadStickers?: () => void;
  onSaveSticker?: (fileId: number, emoji?: string, setId?: string, mimeType?: string) => void;
  onToggleArchive?: () => void;
  lang?: Lang;
  onOpenPeerProfile: () => void;
  onBlockPeer: () => void;
  onDeleteChat: () => void;
  onSendAiTestMessage: (text: string) => Promise<void>;
  onSendAnalyzerMessage?: (text: string) => Promise<void>;
  onAnalyzeCurrentChat?: () => void;
  onSendSuggestedReply?: (targetAccountId: string, targetChatId: number, replyText: string, analyzerMsgId?: number) => void;
  onDismissSuggestedReply?: (analyzerMsgId: number) => void;
  onOpenTargetChat?: (targetChatId: number) => void;
  onLoadOlderMessages?: () => void;
  onDeleteMessage?: (messageId: number) => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const QUICK_EMOJIS = [
  "😀", "😂", "🥹", "😍", "🥰", "😎", "🤔", "😭",
  "😡", "👍", "👎", "❤️", "🔥", "🎉", "🙏", "👏",
  "🤝", "💯", "✅", "❌", "⚡", "👀", "💀", "🤡",
  "🚀", "💊", "🏥", "📄", "📎", "🔒", "💬", "👋",
];

export function ChatWindow({
  account,
  chat,
  chatId,
  messages,
  peerProfile,
  peerStatus,
  avatarUrls = {},
  stickers = [],
  onLoadStickers,
  onSaveSticker,
  onToggleArchive,
  lang = "ru",
  onOpenPeerProfile,
  onBlockPeer,
  onDeleteChat,
  onSendAiTestMessage,
  onSendAnalyzerMessage,
  onAnalyzeCurrentChat,
  onSendSuggestedReply,
  onDismissSuggestedReply,
  onOpenTargetChat,
  onLoadOlderMessages,
  onDeleteMessage,
}: Props) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [draft, setDraft] = useState("");
  const draftRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = draftRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxH = 180;
    const nextH = Math.min(el.scrollHeight, maxH);
    el.style.height = `${Math.max(nextH, 38)}px`;
    el.style.overflowY = el.scrollHeight > maxH ? "auto" : "hidden";
  }, [draft, chatId]);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [pickerTab, setPickerTab] = useState<"emoji" | "stickers">("emoji");
  const [editingAnalysisId, setEditingAnalysisId] = useState<number | null>(null);
  const [editingAnalysisText, setEditingAnalysisText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const prevChatIdRef = useRef<number | null>(null);
  const prevLastMsgIdRef = useRef<number | null>(null);
  const initialScrollPendingRef = useRef<boolean>(false);

  const lastMsgId = messages.length > 0 ? messages[messages.length - 1].id : null;

  useEffect(() => {
    const el = messagesScrollRef.current;
    if (prevChatIdRef.current !== chatId) {
      prevChatIdRef.current = chatId;
      prevLastMsgIdRef.current = null;
      initialScrollPendingRef.current = true;
    }
    if (!el) return;
    const newMsgArrived = lastMsgId !== null && lastMsgId !== prevLastMsgIdRef.current;
    if (initialScrollPendingRef.current || newMsgArrived) {
      const scrollBottom = () => {
        if (messagesScrollRef.current) {
          messagesScrollRef.current.scrollTop = messagesScrollRef.current.scrollHeight;
        }
      };
      requestAnimationFrame(scrollBottom);
      const t1 = setTimeout(scrollBottom, 80);
      const t2 = setTimeout(scrollBottom, 260);
      if (messages.length > 0) {
        prevLastMsgIdRef.current = lastMsgId;
        if (messages.length >= 2) {
          initialScrollPendingRef.current = false;
        }
      }
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
  }, [chatId, lastMsgId, messages.length]);

  if (
    account &&
    (account.auth_state === "authorizationStateWaitPhoneNumber" ||
      account.auth_state === "authorizationStateWaitCode" ||
      account.auth_state === "authorizationStateWaitPassword")
  ) {
    const sendAuthTd = async (req: Record<string, any>) => {
      await invoke("send_tdlib_request", {
        accountId: account.account_id,
        requestJson: JSON.stringify(req),
      });
    };

    if (account.auth_state === "authorizationStateWaitPhoneNumber") {
      return (
        <div className="auth-box">
          <h3>Вход в {account.account_id}</h3>
          <input
            placeholder="+7... или +380..."
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && phone.trim()) {
                sendAuthTd({
                  "@type": "setAuthenticationPhoneNumber",
                  phone_number: phone.trim(),
                });
              }
            }}
          />
          <button
            className="btn primary"
            onClick={() =>
              sendAuthTd({
                "@type": "setAuthenticationPhoneNumber",
                phone_number: phone.trim(),
              })
            }
          >
            Отправить номер
          </button>
        </div>
      );
    }

    if (account.auth_state === "authorizationStateWaitCode") {
      return (
        <div className="auth-box">
          <h3>Код подтверждения ({account.account_id})</h3>
          <input
            placeholder="12345"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && code.trim()) {
                sendAuthTd({
                  "@type": "checkAuthenticationCode",
                  code: code.trim(),
                });
              }
            }}
          />
          <button
            className="btn primary"
            onClick={() =>
              sendAuthTd({
                "@type": "checkAuthenticationCode",
                code: code.trim(),
              })
            }
          >
            Подтвердить код
          </button>
        </div>
      );
    }

    if (account.auth_state === "authorizationStateWaitPassword") {
      return (
        <div className="auth-box">
          <h3>Облачный пароль 2FA ({account.account_id})</h3>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && password) {
                sendAuthTd({
                  "@type": "checkAuthenticationPassword",
                  password,
                });
              }
            }}
          />
          <button
            className="btn primary"
            onClick={() =>
              sendAuthTd({
                "@type": "checkAuthenticationPassword",
                password,
              })
            }
          >
            Войти
          </button>
        </div>
      );
    }
  }

  if (chatId === GUIDE_CHAT_ID) {
    return (
      <div className="chat-window">
        <div className="chat-header">
          <div>
            <strong>Гид по клиенту и встроенному ИИ</strong>
            <div className="chat-sub">Системная памятка</div>
          </div>
        </div>
        <div className="messages-scroll">
          <div className="msg-bubble in">
            <div className="msg-sender">Система</div>
            <div style={{ whiteSpace: "pre-line", lineHeight: 1.5 }}>
              {`1. Мультиаккаунт и прокси: нажмите «+ Аккаунт» слева, выберите вход по номеру или API ID/Hash, включите прокси и вставьте ip:port:user:pass.

2. Настройки аккаунта (⚙ рядом с профилем): редактирование имени и @username, просмотр и завершение активных сессий, смена прокси на лету.

3. ИИ-Ассистент и Bizgram ИИ: в разделе Bizgram / ИИ задайте ключ Gemini, токен бота, прокси для ИИ и ручные скрипты. В закреплённом чате «ИИ-Ассистент» можно протестировать ответы ИИ по вашим скриптам.`}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (chatId === AI_CHAT_ID) {
    const sendAi = async () => {
      if (!draft.trim()) return;
      const text = draft;
      setDraft("");
      await onSendAiTestMessage(text);
    };
    return (
      <div className="chat-window">
        <div className="chat-header">
          <div>
            <strong>ИИ-Ассистент (Gemini + Скрипты)</strong>
            <div className="chat-sub">Умный помощник с памятью диалога и базой ваших скриптов</div>
          </div>
        </div>
        <div className="messages-scroll" ref={messagesScrollRef}>
          {messages.map((m) => (
            <div key={m.id} className={`msg-bubble ${m.isOutgoing ? "out" : "in"} ${m.isDeleted ? "deleted" : ""}`}>
              <div className="msg-sender">
                <span>{m.sender}</span>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span className="msg-time">{m.time}</span>
                  {onDeleteMessage && (
                    <button className="msg-del-btn" title="Удалить сообщение" onClick={() => onDeleteMessage(m.id)}>
                      🗑
                    </button>
                  )}
                </span>
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
            </div>
          ))}
        </div>
        <div className="composer">
          <textarea
            ref={draftRef}
            rows={1}
            className="composer-input"
            placeholder="Спросите ИИ или попросите сформулировать/проверить ответ..."
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendAi();
              }
            }}
          />
          <button className="btn primary" onClick={sendAi}>
            Спросить ИИ
          </button>
        </div>
      </div>
    );
  }

  if (chatId === AI_ANALYZER_CHAT_ID) {
    const sendAnalyze = async () => {
      if (!draft.trim() || !onSendAnalyzerMessage) return;
      const text = draft;
      setDraft("");
      await onSendAnalyzerMessage(text);
    };
    return (
      <div className="chat-window">
        <div className="chat-header">
          <div>
            <strong>ИИ-Аналитик входящих</strong>
            <div className="chat-sub">Разбор ответов людей + точный или перефразированный ответ по скрипту</div>
          </div>
        </div>
        <div className="messages-scroll" ref={messagesScrollRef}>
          {messages.length === 0 && (
            <div className="empty-hint" style={{ margin: "24px auto", maxWidth: "460px", textAlign: "center" }}>
              Сюда автоматически попадают разборы входящих личных сообщений от людей.
              Вы также можете нажать «🤖 Анализ ИИ» в любом чате или вставить текст человека ниже.
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`msg-bubble ${m.isOutgoing ? "out" : "in"} ${m.isDeleted ? "deleted" : ""}`} style={{ maxWidth: "82%" }}>
              <div className="msg-sender">
                <span>{m.sender}</span>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span className="msg-time">{m.time}</span>
                  {onDeleteMessage && (
                    <button className="msg-del-btn" title="Удалить сообщение" onClick={() => onDeleteMessage(m.id)}>
                      🗑
                    </button>
                  )}
                </span>
              </div>
              <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
              {m.analysis && (() => {
                const a = m.analysis!;
                const pct = Math.round((a.confidence || 0) * 100);
                const passed85 = pct >= 85;
                const defaultDraft = a.final_reply || a.paraphrased_reply || a.exact_reply || a.steering_reply || "";
                const isEditing = editingAnalysisId === m.id;
                return (
                  <div style={{ marginTop: "8px", paddingTop: "8px", borderTop: "1px solid rgba(255,255,255,0.12)", display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", fontSize: "11px" }}>
                      <span style={{ padding: "2px 7px", borderRadius: "999px", background: passed85 ? "rgba(34,197,94,0.2)" : "rgba(245,158,11,0.2)", color: passed85 ? "#4ade80" : "#fbbf24", fontWeight: 600 }}>
                        {passed85 ? `✓ Сходство ${pct}% (≥85%)` : `↪ Сходство ${pct}% (<85% — подводка к скрипту)`}
                      </span>
                      {a.approvalStatus === "sent" && <span style={{ color: "#4ade80", fontWeight: 600 }}>✅ Отправлено</span>}
                      {a.approvalStatus === "dismissed" && <span style={{ color: "#94a3b8" }}>❌ Пропущено</span>}
                    </div>

                    {isEditing && (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        <textarea
                          rows={3}
                          value={editingAnalysisText}
                          onChange={(e) => setEditingAnalysisText(e.target.value)}
                          style={{ width: "100%", padding: "8px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.2)", background: "rgba(0,0,0,0.25)", color: "inherit", fontSize: "13px" }}
                        />
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                          {a.peerChatId && a.accountId && onSendSuggestedReply && (
                            <button
                              className="btn small primary"
                              onClick={() => {
                                if (!editingAnalysisText.trim()) return;
                                onSendSuggestedReply(a.accountId!, a.peerChatId!, editingAnalysisText.trim(), m.id);
                                setEditingAnalysisId(null);
                              }}
                            >
                              📤 Отправить исправленное
                            </button>
                          )}
                          <button className="btn small secondary" onClick={() => setEditingAnalysisId(null)}>
                            Отмена
                          </button>
                        </div>
                      </div>
                    )}

                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                      {a.peerChatId && a.accountId && onSendSuggestedReply && defaultDraft && a.approvalStatus !== "sent" && (
                        <button
                          className="btn small primary"
                          onClick={() => onSendSuggestedReply(a.accountId!, a.peerChatId!, defaultDraft, m.id)}
                        >
                          ✅ Всё ок, отправить
                        </button>
                      )}
                      {a.peerChatId && defaultDraft && a.approvalStatus !== "sent" && !isEditing && (
                        <button
                          className="btn small secondary"
                          onClick={() => {
                            setEditingAnalysisId(m.id);
                            setEditingAnalysisText(defaultDraft);
                          }}
                        >
                          ✏️ Изменить
                        </button>
                      )}
                      {a.exact_reply && a.peerChatId && a.accountId && onSendSuggestedReply && a.approvalStatus !== "sent" && a.exact_reply !== defaultDraft && (
                        <button
                          className="btn small secondary"
                          onClick={() => onSendSuggestedReply(a.accountId!, a.peerChatId!, a.exact_reply!, m.id)}
                        >
                          📤 Точный скрипт
                        </button>
                      )}
                      {a.paraphrased_reply && a.peerChatId && a.accountId && onSendSuggestedReply && a.approvalStatus !== "sent" && a.paraphrased_reply !== defaultDraft && (
                        <button
                          className="btn small secondary"
                          onClick={() => onSendSuggestedReply(a.accountId!, a.peerChatId!, a.paraphrased_reply!, m.id)}
                        >
                          ✨ Перефраз
                        </button>
                      )}
                      {!a.peerChatId && defaultDraft && (
                        <button
                          className="btn small primary"
                          onClick={() => navigator.clipboard.writeText(defaultDraft)}
                        >
                          📋 Копировать ответ
                        </button>
                      )}
                      {a.approvalStatus === "pending" && onDismissSuggestedReply && (
                        <button
                          className="btn small secondary"
                          onClick={() => onDismissSuggestedReply(m.id)}
                        >
                          ❌ Не отправлять
                        </button>
                      )}
                      {a.peerChatId && onOpenTargetChat && (
                        <button
                          className="btn small secondary"
                          onClick={() => onOpenTargetChat(a.peerChatId!)}
                        >
                          💬 В чат ({a.peerName || a.peerChatId})
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          ))}
        </div>
        <div className="composer">
          <textarea
            ref={draftRef}
            rows={1}
            className="composer-input"
            placeholder="Вставьте ответ человека для разбора и подбора/перефраза скрипта..."
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendAnalyze();
              }
            }}
          />
          <button className="btn primary" onClick={sendAnalyze}>
            Разобрать
          </button>
        </div>
      </div>
    );
  }

  if (!account) {
    return (
      <div className="empty-stage">
        Добавьте аккаунт в левой панели или откройте Bizgram / ИИ.
      </div>
    );
  }

  const sendTd = async (req: Record<string, any>) => {
    await invoke("send_tdlib_request", {
      accountId: account.account_id,
      requestJson: JSON.stringify(req),
    });
  };

  if (!chatId) {
    return <div className="empty-stage">{tr(lang, "selectChatPrompt")}</div>;
  }

  const sendMessage = async () => {
    if (!draft.trim()) return;
    await sendTd({
      "@type": "sendMessage",
      chat_id: chatId,
      input_message_content: {
        "@type": "inputMessageText",
        text: { "@type": "formattedText", text: draft },
      },
    });
    setDraft("");
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const base64Data = await fileToBase64(file);
    const localPath = await invoke<string>("save_temp_upload", {
      fileName: file.name,
      base64Data,
    });

    let inputContent: Record<string, any>;
    if (file.type.startsWith("image/")) {
      inputContent = {
        "@type": "inputMessagePhoto",
        photo: {
          "@type": "inputPhoto",
          photo: { "@type": "inputFileLocal", path: localPath },
        },
      };
    } else if (file.type.startsWith("video/")) {
      inputContent = {
        "@type": "inputMessageVideo",
        video: {
          "@type": "inputVideo",
          video: { "@type": "inputFileLocal", path: localPath },
        },
      };
    } else {
      inputContent = {
        "@type": "inputMessageDocument",
        document: {
          "@type": "inputDocument",
          document: { "@type": "inputFileLocal", path: localPath },
        },
      };
    }

    await sendTd({
      "@type": "sendMessage",
      chat_id: chatId,
      input_message_content: inputContent,
    });
  };

  return (
    <div className="chat-window">
      <div className="chat-header">
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          {chat?.isSavedMessages ? (
            <div className="avatar-circle sm placeholder" style={{ background: "#2563eb" }}>🔖</div>
          ) : chat?.avatarFileId && avatarUrls[chat.avatarFileId] ? (
            <img src={avatarUrls[chat.avatarFileId]} alt="" className="avatar-circle sm" />
          ) : (
            <div className="avatar-circle sm placeholder">
              {(chat?.title || "C").slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
          <strong>{chat?.isSavedMessages ? tr(lang, "savedMessages") : chat?.title || `Чат ${chatId}`}</strong>
          <div className="chat-sub" style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            {chat?.username && <span>@{chat.username}</span>}
            {peerStatus && (
              <span style={{ color: peerStatus === "в сети" ? "#4ade80" : undefined }}>
                {peerStatus}
              </span>
            )}
          </div>
          </div>
        </div>
        <div className="chat-header-actions">
          {onAnalyzeCurrentChat && !chat?.isSavedMessages && (
            <button className="btn small secondary" onClick={onAnalyzeCurrentChat}>
              {tr(lang, "analyzeWithAi")}
            </button>
          )}
          {onToggleArchive && (
            <button className="btn small secondary" onClick={onToggleArchive}>
              {chat?.isArchived ? tr(lang, "fromArchive") : tr(lang, "toArchive")}
            </button>
          )}
          <button
            className="btn small secondary"
            onClick={() => {
              onOpenPeerProfile();
              setShowProfileModal(true);
            }}
          >
            {tr(lang, "profile")}
          </button>
          <button className="btn small secondary" onClick={onBlockPeer}>
            {tr(lang, "block")}
          </button>
          <button className="btn small danger" onClick={onDeleteChat}>
            {tr(lang, "deleteChat")}
          </button>
        </div>
      </div>

      <div className="messages-scroll" ref={messagesScrollRef}>
        {onLoadOlderMessages && (
          <div style={{ display: "flex", justifyContent: "center", marginBottom: "6px" }}>
            <button className="btn small secondary" onClick={onLoadOlderMessages}>
              {tr(lang, "loadOlder")}
            </button>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg-bubble ${m.isOutgoing ? "out" : "in"} ${m.isDeleted ? "deleted" : ""}`}>
            <div className="msg-sender">
              <span>{m.sender}</span>
              <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                {m.isDeleted && <span className="msg-deleted-badge">🗑 Удалено</span>}
                {m.isEdited && <span className="msg-edited-badge">изм.</span>}
                <span className="msg-time">{m.time}</span>
                {onDeleteMessage && (
                  <button className="msg-del-btn" title="Удалить сообщение" onClick={() => onDeleteMessage(m.id)}>
                    🗑
                  </button>
                )}
              </span>
            </div>

            {m.media?.kind === "sticker" && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "4px" }}>
                <StickerView
                  dataUrl={m.media.dataUrl}
                  mimeType={m.media.mimeType}
                  emoji={m.media.emoji}
                  className="msg-sticker-img"
                  size={140}
                />
                {onSaveSticker && (
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      className="btn small secondary"
                      style={{ fontSize: "10px", padding: "2px 6px" }}
                      onClick={() => onSaveSticker(m.media!.fileId, m.media!.emoji, undefined, m.media!.mimeType)}
                    >
                      ⭐ Сохранить
                    </button>
                    {m.media.setId && (
                      <button
                        className="btn small secondary"
                        style={{ fontSize: "10px", padding: "2px 6px" }}
                        onClick={() => onSaveSticker(m.media!.fileId, m.media!.emoji, m.media!.setId, m.media!.mimeType)}
                      >
                        ➕ Набор
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {m.media?.kind === "photo" && m.media.dataUrl && (
              <img
                src={m.media.dataUrl}
                alt="photo"
                className="msg-photo"
                onClick={() => setLightboxUrl(m.media!.dataUrl!)}
              />
            )}

            {m.media?.kind === "video" && m.media.dataUrl && (
              <video controls src={m.media.dataUrl} className="msg-video" />
            )}

            {m.media?.kind === "document" && (
              <div className="msg-doc">
                📄 {m.media.fileName || "Файл"}{" "}
                {m.media.dataUrl && (
                  <a href={m.media.dataUrl} download={m.media.fileName || "file"}>
                    Скачать
                  </a>
                )}
              </div>
            )}

            {m.text && <div className={m.text.length <= 4 && /\p{Emoji}/u.test(m.text) ? "msg-emoji-big" : ""} style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>}
          </div>
        ))}
      </div>

      <div className="composer-wrap">
        {showEmojiPicker && (
          <div className="emoji-picker-pop">
            <div className="tab-row" style={{ padding: "6px", borderBottom: "1px solid var(--border)" }}>
              <button
                className={`tab-btn ${pickerTab === "emoji" ? "active" : ""}`}
                onClick={() => setPickerTab("emoji")}
              >
                Эмодзи
              </button>
              <button
                className={`tab-btn ${pickerTab === "stickers" ? "active" : ""}`}
                onClick={() => {
                  setPickerTab("stickers");
                  onLoadStickers?.();
                }}
              >
                Стикеры ({stickers.length})
              </button>
            </div>
            {pickerTab === "emoji" ? (
              <div className="emoji-grid">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    className="emoji-btn"
                    onClick={() => setDraft((prev) => prev + em)}
                  >
                    {em}
                  </button>
                ))}
              </div>
            ) : (
              <div className="sticker-grid">
                {stickers.length === 0 ? (
                  <div className="empty-hint" style={{ gridColumn: "1 / -1" }}>
                    Загрузка наборов стикеров...
                  </div>
                ) : (
                  stickers.map((st) => {
                    const url = (st.thumbFileId && avatarUrls[st.thumbFileId]) || avatarUrls[st.fileId];
                    return (
                      <button
                        key={st.fileId}
                        className="sticker-btn"
                        title={st.emoji}
                        onClick={async () => {
                          await sendTd({
                            "@type": "sendMessage",
                            chat_id: chatId,
                            input_message_content: {
                              "@type": "inputMessageSticker",
                              sticker: {
                                "@type": "inputSticker",
                                sticker: { "@type": "inputFileId", id: st.fileId },
                              },
                              emoji: st.emoji || "",
                            },
                          });
                          setShowEmojiPicker(false);
                        }}
                      >
                        <StickerView dataUrl={url} mimeType={st.mimeType} emoji={st.emoji} size={52} />
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}
      <div className="composer">
        <button
          className="btn secondary"
          title="Эмодзи и стикеры"
          onClick={() => setShowEmojiPicker((v) => !v)}
        >
          😊
        </button>
        <input
          ref={fileInputRef}
          type="file"
          style={{ display: "none" }}
          onChange={handleFileSelected}
        />
        <button
          className="btn secondary"
          title="Отправить фото, видео или файл"
          onClick={() => fileInputRef.current?.click()}
        >
          📎
        </button>
        <textarea
          ref={draftRef}
          rows={1}
          className="composer-input"
          placeholder={tr(lang, "writeMessage")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              sendMessage();
            }
          }}
        />
        <button className="btn primary" onClick={sendMessage}>
          {tr(lang, "send")}
        </button>
      </div>
      </div>

      {showProfileModal && (
        <div className="modal-backdrop" onClick={() => setShowProfileModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Профиль собеседника</h3>
            {peerProfile ? (
              <div className="profile-details">
                <div style={{ display: "flex", alignItems: "center", gap: "14px", marginBottom: "6px" }}>
                  {(peerProfile.photoFileId && avatarUrls[peerProfile.photoFileId]) || (chat?.avatarFileId && avatarUrls[chat.avatarFileId]) ? (
                    <img
                      src={(peerProfile.photoFileId && avatarUrls[peerProfile.photoFileId]) || avatarUrls[chat!.avatarFileId!]}
                      alt="profile"
                      className="avatar-circle xl"
                    />
                  ) : (
                    <div className="avatar-circle xl placeholder">
                      {(peerProfile.first_name || "U").slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div style={{ fontSize: "17px", fontWeight: 600 }}>
                      {peerProfile.first_name} {peerProfile.last_name}
                    </div>
                    {peerStatus && <div className="chat-sub">{peerStatus}</div>}
                  </div>
                </div>
                {peerStatus && <div><strong>Статус:</strong> {peerStatus}</div>}
                <div><strong>Username:</strong> {peerProfile.username ? `@${peerProfile.username}` : "не задан"}</div>
                <div><strong>Телефон:</strong> {peerProfile.phone_number ? `+${peerProfile.phone_number}` : "скрыт"}</div>
                {peerProfile.bio && <div><strong>О себе:</strong> {peerProfile.bio}</div>}
              </div>
            ) : (
              <div className="empty-hint">Загрузка данных профиля...</div>
            )}
            <div className="modal-actions">
              <button className="btn secondary" onClick={() => setShowProfileModal(false)}>
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {lightboxUrl && (
        <div className="modal-backdrop" onClick={() => setLightboxUrl(null)}>
          <img src={lightboxUrl} alt="preview" className="lightbox-img" />
        </div>
      )}
    </div>
  );
}
