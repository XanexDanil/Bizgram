import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AiChatTurn, ChatSummary, ManualScript, ScreenshotPromptContext } from "../types";

interface Props {
  open: boolean;
  context: ScreenshotPromptContext | null;
  chats: ChatSummary[];
  activeChatId: number | null;
  folderPath: string;
  askAfterScript: boolean;
  disabledScriptIds: string[];
  onChangeFolderPath: (path: string) => void;
  onChangeAskAfterScript: (enabled: boolean) => void;
  onChangeDisabledScriptIds: (ids: string[]) => void;
  onCaptureScreenshot: (chatId: number, folderPath: string) => Promise<string>;
  onClose: () => void;
}

export function ScreenshotAiModal({
  open,
  context,
  chats,
  activeChatId,
  folderPath,
  askAfterScript,
  disabledScriptIds,
  onChangeFolderPath,
  onChangeAskAfterScript,
  onChangeDisabledScriptIds,
  onCaptureScreenshot,
  onClose,
}: Props) {
  const realChats = chats.filter((c) => !c.isServiceBot && !c.isPinnedGuide && !c.isPinnedAi && c.id !== 777000 && c.id !== 1271266957);
  const [selectedChatId, setSelectedChatId] = useState<number>(0);
  const [capturing, setCapturing] = useState(false);
  const [hidingForCapture, setHidingForCapture] = useState(false);
  const [scripts, setScripts] = useState<ManualScript[]>([]);
  const [savedPath, setSavedPath] = useState("");
  const [err, setErr] = useState("");

  const [aiTurns, setAiTurns] = useState<AiChatTurn[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErr("");
    setSavedPath("");
    invoke<ManualScript[]>("get_scripts").then(setScripts).catch(console.error);

    const initialChat =
      context?.chatId ||
      (activeChatId && realChats.some((c) => c.id === activeChatId) ? activeChatId : realChats[0]?.id) ||
      0;
    setSelectedChatId(initialChat);

    const peer =
      context?.peerName ||
      realChats.find((c) => c.id === initialChat)?.title ||
      "выбранным собеседником";

    const initialPrompt = context
      ? `Сработал скрипт${context.scriptName ? ` «${context.scriptName}»` : ""} для чата «${peer}».\nНужно ли сейчас сделать скриншот этого чата и сохранить в папку? Можем обсудить это здесь.`
      : `Выберите нужный чат и папку для сохранения — я сделаю скриншот, или напишите сюда, если хотите обсудить диалог или ответ по скрипту.`;

    setAiTurns([{ role: "model", text: initialPrompt }]);
    setChatInput("");
  }, [open, context]);

  if (!open || hidingForCapture) return null;

  const selectedChat = realChats.find((c) => c.id === selectedChatId);
  const selectedPeerName = selectedChat?.title || context?.peerName || `Чат ${selectedChatId}`;

  const handleCapture = async () => {
    if (!selectedChatId) {
      setErr("Выберите чат для скриншота");
      return;
    }
    setErr("");
    setCapturing(true);
    setHidingForCapture(true);
    try {
      await new Promise((r) => setTimeout(r, 180));
      const path = await onCaptureScreenshot(selectedChatId, folderPath);
      setSavedPath(path);
      setAiTurns((prev) => [
        ...prev,
        {
          role: "model",
          text: `Скриншот чата «${selectedPeerName}» сохранён:\n${path}\nЕсли нужно что-то обсудить по этому диалогу — напишите ниже.`,
        },
      ]);
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setHidingForCapture(false);
      setCapturing(false);
    }
  };

  const handleDiscuss = async () => {
    const q = chatInput.trim();
    if (!q || aiBusy) return;
    setChatInput("");
    setErr("");
    const nextHistory: AiChatTurn[] = [...aiTurns, { role: "user", text: q }];
    setAiTurns(nextHistory);
    setAiBusy(true);

    try {
      const ctxBlock = [
        `Контекст меню скриншота:`,
        `- Чат: ${selectedPeerName} (ID: ${selectedChatId})`,
        context?.scriptName ? `- Сработавший скрипт: ${context.scriptName}` : null,
        context?.replyText ? `- Отправленный ответ: ${context.replyText}` : null,
        `- Папка сохранения скриншотов: ${folderPath || "%USERPROFILE%\\Desktop\\tg-screenshots"}`,
        savedPath ? `- Скриншот уже сделан и сохранён в: ${savedPath}` : `- Скриншот ещё не сделан.`,
      ]
        .filter(Boolean)
        .join("\n");

      const answer = await invoke<string>("ai_assistant_chat", {
        userMessage: `${ctxBlock}\n\nВопрос пользователя по этому чату/скриншоту: ${q}`,
        history: aiTurns.slice(-8),
        includeScripts: false,
      });

      setAiTurns((prev) => [...prev, { role: "model", text: answer }]);
    } catch (e: any) {
      setErr(`Ошибка ИИ: ${e}`);
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: "560px", width: "92vw", maxHeight: "88vh", display: "flex", flexDirection: "column" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h3>📸 Скриншот чата и обсуждение с ИИ</h3>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>

        {err && <div className="status-banner error">{err}</div>}
        {savedPath && (
          <div className="status-banner success" style={{ wordBreak: "break-all", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
            <span>✅ Сохранено: {savedPath}</span>
            <button
              className="btn small secondary"
              style={{ whiteSpace: "nowrap", flexShrink: 0 }}
              onClick={() => invoke("open_path_in_explorer", { path: savedPath }).catch(console.error)}
            >
              📂 Открыть
            </button>
          </div>
        )}

        <div className="settings-section" style={{ overflowY: "auto", paddingRight: "4px" }}>
          {context?.replyText && (
            <div
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid var(--border)",
                borderRadius: "8px",
                padding: "8px 10px",
                fontSize: "12px",
                marginBottom: "8px",
              }}
            >
              <div style={{ color: "var(--muted)", marginBottom: "4px" }}>
                Ответ по скрипту{context.scriptName ? ` «${context.scriptName}»` : ""} ({context.triggeredAt}):
              </div>
              <div style={{ whiteSpace: "pre-wrap", maxHeight: "72px", overflowY: "auto" }}>
                {context.replyText}
              </div>
            </div>
          )}

          <label>
            Чат для скриншота
            <select
              value={selectedChatId}
              onChange={(e) => setSelectedChatId(Number(e.target.value))}
            >
              {realChats.length === 0 && <option value={0}>Нет открытых чатов</option>}
              {realChats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} {c.username ? `(@${c.username})` : ""}
                </option>
              ))}
            </select>
          </label>

          <label>
            Путь к папке для сохранения скриншотов
            <input
              placeholder="Например: C:\Users\danil\Desktop\tg-screenshots"
              value={folderPath}
              onChange={(e) => onChangeFolderPath(e.target.value)}
            />
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={askAfterScript}
              onChange={(e) => onChangeAskAfterScript(e.target.checked)}
            />
            <span>Спрашивать про скриншот после каждого ответа по скрипту</span>
          </label>

          {askAfterScript && scripts.length > 0 && (
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: "8px",
                padding: "8px 10px",
                marginTop: "6px",
                marginBottom: "8px",
                background: "rgba(255,255,255,0.03)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px", gap: "8px" }}>
                <span style={{ fontSize: "12px", fontWeight: 600 }}>Скрипты для скриншота:</span>
                <div style={{ display: "flex", gap: "6px" }}>
                  <button
                    type="button"
                    className="btn small secondary"
                    onClick={() => onChangeDisabledScriptIds([])}
                  >
                    Все
                  </button>
                  <button
                    type="button"
                    className="btn small secondary"
                    onClick={() => onChangeDisabledScriptIds(scripts.map((s) => s.id))}
                  >
                    Никакие
                  </button>
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", maxHeight: "96px", overflowY: "auto" }}>
                {scripts.map((s) => {
                  const enabled = !disabledScriptIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className="checkbox-row"
                      style={{ margin: 0, fontSize: "12px", background: "rgba(0,0,0,0.2)", padding: "3px 8px", borderRadius: "6px" }}
                    >
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? disabledScriptIds.filter((id) => id !== s.id)
                            : Array.from(new Set([...disabledScriptIds, s.id]));
                          onChangeDisabledScriptIds(next);
                        }}
                      />
                      <span>{s.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: "flex", gap: "8px", marginTop: "8px", marginBottom: "12px" }}>
            <button
              className="btn primary"
              onClick={handleCapture}
              disabled={capturing || !selectedChatId}
              style={{ flex: 1 }}
            >
              {capturing ? "Сохранение..." : "📸 Сделать скриншот чата"}
            </button>
            <button className="btn secondary" onClick={onClose}>
              Не делать / Закрыть
            </button>
          </div>

          <div
            style={{
              borderTop: "1px solid var(--border)",
              paddingTop: "10px",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            <div style={{ fontSize: "13px", fontWeight: 600 }}>💬 Обсудить с ИИ</div>
            <div
              style={{
                maxHeight: "180px",
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: "6px",
                padding: "8px",
                borderRadius: "8px",
                background: "rgba(0,0,0,0.18)",
                border: "1px solid var(--border)",
              }}
            >
              {aiTurns.map((t, i) => (
                <div
                  key={i}
                  style={{
                    alignSelf: t.role === "user" ? "flex-end" : "flex-start",
                    maxWidth: "88%",
                    padding: "6px 10px",
                    borderRadius: "8px",
                    fontSize: "12.5px",
                    whiteSpace: "pre-wrap",
                    background: t.role === "user" ? "var(--accent, #2b5278)" : "rgba(255,255,255,0.07)",
                  }}
                >
                  {t.text}
                </div>
              ))}
              {aiBusy && <div style={{ fontSize: "12px", color: "var(--muted)" }}>ИИ печатает...</div>}
            </div>

            <div style={{ display: "flex", gap: "6px" }}>
              <input
                placeholder="Спросить ИИ по этому чату или скриншоту..."
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleDiscuss()}
                style={{ flex: 1 }}
              />
              <button className="btn primary" onClick={handleDiscuss} disabled={aiBusy || !chatInput.trim()}>
                Отправить
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
