import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AiChatTurn } from "../types";

interface Props {
  open: boolean;
  siteUrl: string;
  siteInstructions: string;
  onChangeSiteUrl: (url: string) => void;
  onChangeSiteInstructions: (text: string) => void;
  onOpenPanelProfiles?: () => void;
  onClose: () => void;
}

interface AiTeachMsg {
  id: number;
  role: "user" | "assistant";
  text: string;
}

export function WebSiteAiModal({
  open,
  siteUrl,
  siteInstructions,
  onChangeSiteUrl,
  onChangeSiteInstructions,
  onOpenPanelProfiles,
  onClose,
}: Props) {
  const [urlDraft, setUrlDraft] = useState(siteUrl || "https://www.google.com");
  const [instrDraft, setInstrDraft] = useState(siteInstructions || "");
  const [status, setStatus] = useState("");
  const [loadingPage, setLoadingPage] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [chatMessages, setChatMessages] = useState<AiTeachMsg[]>([]);

  useEffect(() => {
    if (open) {
      setUrlDraft(siteUrl || "https://www.google.com");
      setInstrDraft(siteInstructions || "");
      setStatus("");
    }
  }, [open, siteUrl, siteInstructions]);

  if (!open) return null;

  const commitUrl = (nextUrl: string) => {
    const trimmed = nextUrl.trim() || "https://www.google.com";
    setUrlDraft(trimmed);
    onChangeSiteUrl(trimmed);
  };

  const commitInstructions = (nextText: string) => {
    setInstrDraft(nextText);
    onChangeSiteInstructions(nextText);
  };

  const handleOpenSite = async () => {
    const target = urlDraft.trim() || "https://www.google.com";
    commitUrl(target);
    try {
      await invoke("open_site_window", { url: target });
      setStatus(`Открыто: ${target}`);
    } catch (e: any) {
      setStatus(`Ошибка открытия: ${e}`);
    }
  };

  const handleReadPage = async () => {
    const target = urlDraft.trim() || "https://www.google.com";
    commitUrl(target);
    setLoadingPage(true);
    setStatus("Читаю страницу...");
    try {
      const summary = await invoke<string>("fetch_site_summary_for_ai", { url: target });
      const merged = instrDraft.trim()
        ? `${instrDraft.trim()}\n\n[Контент страницы ${target}]\n${summary}`
        : `[Контент страницы ${target}]\n${summary}`;
      commitInstructions(merged);
      setStatus("Страница прочитана и добавлена в Разум ИИ");
    } catch (e: any) {
      setStatus(`Не удалось прочитать страницу: ${e}`);
    } finally {
      setLoadingPage(false);
    }
  };

  const handleTeachChatSend = async () => {
    const q = chatInput.trim();
    if (!q || sendingChat) return;
    setChatInput("");
    const userMsg: AiTeachMsg = { id: Date.now(), role: "user", text: q };
    const nextMsgs = [...chatMessages, userMsg];
    setChatMessages(nextMsgs);
    setSendingChat(true);
    try {
      const history: AiChatTurn[] = nextMsgs.slice(-8).map((m) => ({
        role: m.role === "user" ? "user" : "model",
        text: m.text,
      }));
      const prompt =
        `Сайт/панель: ${urlDraft.trim()}\n` +
        `Текущая инструкция по сайту: ${instrDraft.trim() || "(пусто)"}\n` +
        `Задача пользователя: ${q}`;
      const answer = await invoke<string>("ai_assistant_chat", {
        userMessage: prompt,
        history,
        includeScripts: false,
      });
      setChatMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, role: "assistant", text: answer },
      ]);
    } catch (e: any) {
      setChatMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, role: "assistant", text: `Ошибка ИИ: ${e}` },
      ]);
    } finally {
      setSendingChat(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        style={{ width: "680px", maxWidth: "95vw" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-head">
          <h3>🌐 Сайт / Поисковик и обучение ИИ</h3>
          <button className="btn small secondary" onClick={onClose}>
            ✕
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <label style={{ fontSize: "12px" }}>
            Ссылка на сайт / поисковик (редактируемая)
            <div style={{ display: "flex", gap: "8px", marginTop: "4px" }}>
              <input
                style={{ flex: 1 }}
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                onBlur={() => commitUrl(urlDraft)}
                placeholder="https://ux-stand.onrender.com/"
              />
              <button
                className="btn secondary"
                onClick={() => commitUrl("https://www.google.com")}
              >
                Google
              </button>
            </div>
          </label>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button className="btn primary" onClick={handleOpenSite}>
              🌐 Открыть сайт в клиенте
            </button>
            <button
              className="btn secondary"
              onClick={handleReadPage}
              disabled={loadingPage}
            >
              📥 {loadingPage ? "Читаю..." : "Прочитать страницу для ИИ"}
            </button>
            {onOpenPanelProfiles && (
              <button
                className="btn secondary"
                onClick={onOpenPanelProfiles}
                title="Переключиться на другую панель и задать инструкцию для ИИ"
              >
                🎛 Панели
              </button>
            )}
          </div>

          <label style={{ fontSize: "12px" }}>
            Разум ИИ — инструкция по работе с сайтом (сохраняется автоматически)
            <textarea
              rows={5}
              value={instrDraft}
              onChange={(e) => commitInstructions(e.target.value)}
              placeholder="Опишите, что и куда заполнять на сайте (например: ФИО, телефон, логин, пароль)..."
            />
          </label>

          <div
            style={{
              border: "1px solid var(--border, #2b3a4a)",
              borderRadius: "10px",
              padding: "10px 12px",
              background: "rgba(255,255,255,0.02)",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: "13px" }}>🧠 Обучить / обсудить с ИИ</div>
            <div
              style={{
                fontSize: "12px",
                color: "var(--muted)",
                background: "rgba(0,0,0,0.2)",
                padding: "8px 10px",
                borderRadius: "8px",
                maxHeight: "140px",
                overflowY: "auto",
              }}
            >
              <div>
                Подключён сайт: <b>{urlDraft}</b>
                <br />
                Опишите в поле «Инструкция для ИИ» или прямо здесь в чате, как мне пользоваться этим сайтом и что там делать.
              </div>
              {chatMessages.map((m) => (
                <div key={m.id} style={{ marginTop: "8px", color: "var(--text)", whiteSpace: "pre-wrap" }}>
                  <b>{m.role === "user" ? "Вы: " : "ИИ: "}</b>
                  {m.text}
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                style={{ flex: 1 }}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleTeachChatSend();
                }}
                placeholder="Объясните ИИ, что делать на сайте, или задайте вопрос..."
              />
              <button
                className="btn primary"
                onClick={() => void handleTeachChatSend()}
                disabled={sendingChat}
              >
                {sendingChat ? "..." : "Отправить"}
              </button>
            </div>
          </div>

          {status && (
            <div className="status-banner" style={{ margin: 0, fontSize: "12px" }}>
              {status}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
