import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ManualScript } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  onSend: (username: string, text: string, paraphrase: boolean, scriptId?: string, scriptName?: string) => Promise<void>;
}

export function QuickScriptModal({ open, onClose, onSend }: Props) {
  const [scripts, setScripts] = useState<ManualScript[]>([]);
  const [username, setUsername] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [customText, setCustomText] = useState("");
  const [paraphrase, setParaphrase] = useState(false);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!open) return;
    setErr("");
    invoke<ManualScript[]>("get_scripts")
      .then((list) => {
        const available = list
          .filter((s) => s.response_text.trim())
          .sort((a, b) => {
            const aFirst = a.name.toLowerCase().includes("первое") || a.id.toLowerCase().includes("1") ? 0 : 1;
            const bFirst = b.name.toLowerCase().includes("первое") || b.id.toLowerCase().includes("1") ? 0 : 1;
            return aFirst - bFirst;
          });
        setScripts(available);
        if (available.length > 0 && !selectedId) {
          setSelectedId(available[0].id);
          setCustomText(available[0].response_text);
        }
      })
      .catch(console.error);
  }, [open]);

  if (!open) return null;

  const handleSelectScript = (id: string) => {
    setSelectedId(id);
    const found = scripts.find((s) => s.id === id);
    if (found) setCustomText(found.response_text);
  };

  const handleSubmit = async () => {
    const clean = username.trim().replace(/^@/, "");
    if (!clean) {
      setErr("Введите @username получателя");
      return;
    }
    if (!customText.trim()) {
      setErr("Выберите скрипт или введите текст сообщения");
      return;
    }
    setErr("");
    setSending(true);
    try {
      const chosen = scripts.find((s) => s.id === selectedId);
      await onSend(clean, customText.trim(), paraphrase, selectedId || undefined, chosen?.name);
      setUsername("");
      onClose();
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-row">
          <h3>🚀 Быстрая отправка скрипта по @username</h3>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>

        {err && <div className="status-banner error">{err}</div>}

        <div className="settings-section">
          <label>
            Username получателя
            <input
              placeholder="@username или username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
              autoFocus
            />
          </label>

          <label>
            Выберите скрипт
            <select
              value={selectedId}
              onChange={(e) => handleSelectScript(e.target.value)}
            >
              {scripts.length === 0 && <option value="">Нет активных скриптов</option>}
              {scripts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.id})
                </option>
              ))}
            </select>
          </label>

          <label>
            Текст сообщения (можно подправить перед отправкой)
            <textarea
              rows={4}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
            />
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={paraphrase}
              onChange={(e) => setParaphrase(e.target.checked)}
            />
            <span>✨ Перефразировать через ИИ (с сохранением сути скрипта)</span>
          </label>
        </div>

        <div className="modal-actions">
          <button className="btn secondary" onClick={onClose} disabled={sending}>
            Отмена
          </button>
          <button className="btn primary" onClick={handleSubmit} disabled={sending}>
            {sending ? "Отправка..." : "Отправить сразу"}
          </button>
        </div>
      </div>
    </div>
  );
}
