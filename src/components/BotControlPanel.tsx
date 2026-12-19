import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AccountSettingsPrefs, BotConfig, BotLogEvent, ManualScript } from "../types";

interface Props {
  logs: BotLogEvent[];
  prefs: AccountSettingsPrefs;
  onUpdatePrefs: (prefs: AccountSettingsPrefs) => void;
  onBotUsernameSaved: (username: string) => void;
  onClose: () => void;
}

export function BotControlPanel({
  logs,
  prefs,
  onUpdatePrefs,
  onBotUsernameSaved,
  onClose,
}: Props) {
  const [config, setConfig] = useState<BotConfig>({
    bot_token: "",
    bot_username: "",
    llm_api_key: "",
    llm_provider: "gemini",
    claude_api_key: "",
    claude_model: "claude-sonnet-4-20250514",
    fallback_text: "Спасибо за обращение! Уточните, пожалуйста, ваш вопрос.",
    proxy_url: "",
    reply_delay_sec: 0,
    reply_mode: "paraphrase",
    ai_system_prompt: "Ты вежливый и внимательный ассистент. Отвечай по делу, сохраняй все факты и условия из скриптов.",
    anti_jailbreak_enabled: true,
    security_reply_text: "Я отвечаю только на вопросы по теме обращения. Подскажите, пожалуйста, чем могу помочь?",
  });
  const [scripts, setScripts] = useState<ManualScript[]>([]);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [statusOk, setStatusOk] = useState(true);

  useEffect(() => {
    invoke<BotConfig>("get_bot_config")
      .then((c) =>
        setConfig({
          ...c,
          llm_provider: (c.llm_provider as any) || "gemini",
          claude_api_key: c.claude_api_key || "",
          claude_model: c.claude_model || "claude-sonnet-4-20250514",
          reply_mode: (c.reply_mode as any) || "paraphrase",
          ai_system_prompt:
            c.ai_system_prompt ||
            "Ты вежливый и внимательный ассистент. Отвечай по делу, сохраняй все факты и условия из скриптов.",
          anti_jailbreak_enabled: c.anti_jailbreak_enabled !== false,
          security_reply_text:
            c.security_reply_text ||
            "Я отвечаю только на вопросы по теме обращения. Подскажите, пожалуйста, чем могу помочь?",
        })
      )
      .catch(console.error);
    invoke<ManualScript[]>("get_scripts").then(setScripts).catch(console.error);
    invoke<boolean>("get_bot_status").then(setRunning).catch(console.error);
  }, []);

  const saveAll = async () => {
    try {
      await invoke("configure_bot", { config });
      await invoke("save_scripts", { scripts });
      onBotUsernameSaved(config.bot_username);
      setStatusOk(true);
      setStatusMsg("Настройки ИИ, прокси и скрипты сохранены");
    } catch (e: any) {
      setStatusOk(false);
      setStatusMsg(`Ошибка сохранения: ${e}`);
    }
  };

  const toggleWorker = async () => {
    setStatusMsg("");
    try {
      await saveAll();
      if (running) {
        await invoke("stop_bot_worker");
        setRunning(false);
      } else {
        await invoke("start_bot_worker");
        setRunning(true);
      }
    } catch (e: any) {
      setStatusOk(false);
      setStatusMsg(String(e));
    }
  };

  const persistScripts = async (nextScripts: ManualScript[], notify = false) => {
    setScripts(nextScripts);
    try {
      await invoke("save_scripts", { scripts: nextScripts });
      if (notify) {
        setStatusOk(true);
        setStatusMsg("Скрипты сохранены");
      }
    } catch (e: any) {
      console.error(e);
      setStatusOk(false);
      setStatusMsg(`Ошибка сохранения скриптов: ${e}`);
    }
  };

  const exportScriptsJson = async () => {
    try {
      await invoke("save_scripts", { scripts });
      const savedPath = await invoke<string>("export_scripts_to_desktop");
      setStatusOk(true);
      setStatusMsg(`Скрипты сохранены: ${savedPath}`);
      invoke("open_path_in_explorer", { path: savedPath }).catch(() => {});
    } catch (e) {
      const blob = new Blob([JSON.stringify(scripts, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "bizgram-scripts.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusOk(true);
      setStatusMsg(`Скрипты выгружены в bizgram-scripts.json (${String(e)})`);
    }
  };

  const handleNativeImportScripts = async () => {
    try {
      const imported = await invoke<ManualScript[] | null>("import_scripts_from_file");
      if (!imported) return;
      setScripts(imported);
      setStatusOk(true);
      setStatusMsg(`Импортировано скриптов: ${imported.length}`);
    } catch (err) {
      setStatusOk(false);
      setStatusMsg(String(err));
    }
  };

  const addScript = () => {
    const next = [
      ...scripts,
      {
        id: `script_${scripts.length + 1}`,
        name: "Новый скрипт",
        condition_description: "Когда применять этот ответ",
        response_text: "Текст ответа бота",
        enabled: true,
      },
    ];
    persistScripts(next);
  };

  return (
    <div className="bot-studio">
      <div className="studio-header">
        <h2>Bizgram — Сервисный бот и ИИ-роутер</h2>
        <div className="studio-actions">
          <button className="btn primary" onClick={toggleWorker}>
            {running ? "Остановить бота" : "Запустить бота"}
          </button>
          <button className="btn secondary" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>

      {statusMsg && <div className={`status-banner ${statusOk ? "success" : "error"}`}>{statusMsg}</div>}

      <div className="studio-grid">
        <div className="panel-card">
          <h3>Подключение Bot API, Gemini и Прокси ИИ</h3>
          <label>
            Bot Token (@BotFather)
            <input
              type="password"
              value={config.bot_token}
              onChange={(e) => setConfig({ ...config, bot_token: e.target.value })}
            />
          </label>
          <label>
            Username бота (для закрепления в чатах)
            <input
              placeholder="@my_service_bot"
              value={config.bot_username}
              onChange={(e) => setConfig({ ...config, bot_username: e.target.value })}
            />
          </label>
          <label>
            Провайдер ИИ (LLM)
            <select
              value={config.llm_provider || "gemini"}
              onChange={(e) => setConfig({ ...config, llm_provider: e.target.value as any })}
            >
              <option value="gemini">Gemini (Google AI)</option>
              <option value="claude">Claude (Anthropic)</option>
              <option value="auto">Авто (Gemini → резерв Claude)</option>
            </select>
          </label>
          <label>
            Gemini API Key
            <input
              type="password"
              value={config.llm_api_key}
              onChange={(e) => setConfig({ ...config, llm_api_key: e.target.value })}
            />
          </label>
          <label>
            Claude API Key (Anthropic)
            <input
              type="password"
              placeholder="sk-ant-..."
              value={config.claude_api_key || ""}
              onChange={(e) => setConfig({ ...config, claude_api_key: e.target.value })}
            />
          </label>
          <label>
            Модель Claude
            <input
              placeholder="claude-sonnet-4-20250514"
              value={config.claude_model || "claude-sonnet-4-20250514"}
              onChange={(e) => setConfig({ ...config, claude_model: e.target.value })}
            />
          </label>
          <label>
            Режим ответа по скриптам
            <select
              value={config.reply_mode || "paraphrase"}
              onChange={(e) => setConfig({ ...config, reply_mode: e.target.value as any })}
            >
              <option value="paraphrase">Перефразировать скрипт (суть та же)</option>
              <option value="exact">Точно как в скрипте (слово в слово)</option>
              <option value="smart">Умный режим (скрипт + свободный ответ)</option>
            </select>
          </label>
          <label>
            Системная инструкция ИИ (роль и стиль)
            <textarea
              rows={2}
              placeholder="Например: Общайся на «вы», дружелюбно и кратко. Сохраняй все цены и сроки из скрипта."
              value={config.ai_system_prompt || ""}
              onChange={(e) => setConfig({ ...config, ai_system_prompt: e.target.value })}
            />
          </label>
          <label>
            Прокси для ИИ и Bot API (ip:port:user:pass или socks5://...)
            <input
              placeholder="194.156.95.12:63047:login:pass (пусто = напрямую)"
              value={config.proxy_url}
              onChange={(e) => setConfig({ ...config, proxy_url: e.target.value })}
            />
          </label>
          <label>
            Задержка ответа по скрипту (сек)
            <input
              type="number"
              min={0}
              max={300}
              value={config.reply_delay_sec ?? 0}
              onChange={(e) =>
                setConfig({ ...config, reply_delay_sec: Math.max(0, Number(e.target.value) || 0) })
              }
            />
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={config.anti_jailbreak_enabled !== false}
              onChange={(e) => setConfig({ ...config, anti_jailbreak_enabled: e.target.checked })}
            />
            <span>🛡 Защита ИИ от пробива (кто создал, зачем, модель, prompt-injection)</span>
          </label>
          <label>
            Безопасный ответ при попытке пробива / взлома ИИ
            <textarea
              rows={2}
              value={config.security_reply_text || ""}
              onChange={(e) => setConfig({ ...config, security_reply_text: e.target.value })}
            />
          </label>
          <label>
            Fallback-ответ
            <textarea
              rows={2}
              value={config.fallback_text}
              onChange={(e) => setConfig({ ...config, fallback_text: e.target.value })}
            />
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={prefs.aiAutoReplyPrivate}
              onChange={(e) => onUpdatePrefs({ ...prefs, aiAutoReplyPrivate: e.target.checked })}
            />
            <span>Автоотправка БЕЗ согласования (только при ≥ 85% совпадения со скриптом)</span>
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={prefs.autoDeleteOnAbuse !== false}
              onChange={(e) => onUpdatePrefs({ ...prefs, autoDeleteOnAbuse: e.target.checked })}
            />
            <span>🗑 Авто-удаление чата при оскорблениях / угрозах жалобы</span>
          </label>
          <label>
            Стоп-слова для авто-удаления (через запятую)
            <textarea
              rows={2}
              value={prefs.abuseKeywords ?? "иди нахуй, нахуй, пошел ты, пошёл ты, кину жалобу, жалоба, в спам, мошенник, скам, отвали, отстань, не пиши мне"}
              onChange={(e) => onUpdatePrefs({ ...prefs, abuseKeywords: e.target.value })}
            />
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={prefs.aiAutoAnalyzeIncoming !== false}
              onChange={(e) => onUpdatePrefs({ ...prefs, aiAutoAnalyzeIncoming: e.target.checked })}
            />
            <span>Согласовывать входящие в чате «ИИ-Аналитик» (порог 85% + подводка к скрипту)</span>
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={prefs.screenshotAskAfterScript !== false}
              onChange={(e) => onUpdatePrefs({ ...prefs, screenshotAskAfterScript: e.target.checked })}
            />
            <span>📸 Спрашивать про скриншот чата после ответа по скрипту</span>
          </label>
          <label>
            Папка для сохранения скриншотов
            <input
              placeholder="%USERPROFILE%\Desktop\tg-screenshots"
              value={prefs.screenshotFolderPath ?? "%USERPROFILE%\Desktop\tg-screenshots"}
              onChange={(e) => onUpdatePrefs({ ...prefs, screenshotFolderPath: e.target.value })}
            />
          </label>
          <button className="btn primary" onClick={saveAll}>
            Сохранить конфигурацию
          </button>
        </div>

        <div className="panel-card">
          <div className="card-head">
            <h3>Ручные скрипты ({scripts.length})</h3>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button className="btn small secondary" onClick={exportScriptsJson} title="Сохранить скрипты на Рабочий стол (.json)">
                Экспорт
              </button>
              <button className="btn small secondary" onClick={handleNativeImportScripts} title="Выбрать файл скриптов (.json) и установить">
                Импорт
              </button>
              <button className="btn small secondary" onClick={() => persistScripts(scripts, true)}>
                Сохранить
              </button>
              <button className="btn small" onClick={addScript}>
                + Скрипт
              </button>
            </div>
          </div>
          <div className="scripts-list">
            {scripts.map((s, idx) => (
              <div key={idx} className="script-item">
                <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                  <input
                    value={s.name}
                    placeholder="Название скрипта"
                    onChange={(e) => {
                      const next = [...scripts];
                      next[idx] = { ...s, name: e.target.value };
                      persistScripts(next);
                    }}
                  />
                  <input
                    style={{ maxWidth: "110px" }}
                    value={s.id}
                    placeholder="ID"
                    onChange={(e) => {
                      const next = [...scripts];
                      next[idx] = { ...s, id: e.target.value };
                      persistScripts(next);
                    }}
                  />
                  <label className="checkbox-row" style={{ margin: 0, whiteSpace: "nowrap" }}>
                    <input
                      type="checkbox"
                      checked={s.enabled}
                      onChange={(e) => {
                        const next = [...scripts];
                        next[idx] = { ...s, enabled: e.target.checked };
                        persistScripts(next);
                      }}
                    />
                    <span>Вкл</span>
                  </label>
                  <label className="checkbox-row" style={{ margin: 0, whiteSpace: "nowrap" }} title="Спрашивать скриншот после ответа по этому скрипту">
                    <input
                      type="checkbox"
                      checked={!(prefs.screenshotDisabledScriptIds || []).includes(s.id)}
                      onChange={(e) => {
                        const cur = prefs.screenshotDisabledScriptIds || [];
                        const nextIds = e.target.checked
                          ? cur.filter((id) => id !== s.id)
                          : Array.from(new Set([...cur, s.id]));
                        onUpdatePrefs({ ...prefs, screenshotDisabledScriptIds: nextIds });
                      }}
                    />
                    <span>📸 Скрин</span>
                  </label>
                  <button
                    className="btn small danger"
                    title="Удалить скрипт"
                    onClick={() => persistScripts(scripts.filter((_, i) => i !== idx))}
                  >
                    ✕
                  </button>
                </div>
                <input
                  value={s.condition_description}
                  placeholder="Когда применять (описание для ИИ)"
                  onChange={(e) => {
                    const next = [...scripts];
                    next[idx] = { ...s, condition_description: e.target.value };
                    persistScripts(next);
                  }}
                />
                <textarea
                  rows={2}
                  value={s.response_text}
                  placeholder="Текст скрипта (ИИ может отвечать точно или перефразировать с той же сутью)"
                  onChange={(e) => {
                    const next = [...scripts];
                    next[idx] = { ...s, response_text: e.target.value };
                    persistScripts(next);
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="panel-card logs-card">
        <h3>Логи классификации ИИ-роутера</h3>
        {logs.length === 0 ? (
          <div className="empty-hint">Пока нет входящих сообщений боту.</div>
        ) : (
          logs.map((l, i) => (
            <div key={i} className="log-row">
              <strong>{l.user}</strong>: «{l.message}» →{" "}
              <span>{l.matched_script ?? "fallback"}</span>{" "}
              {l.confidence !== null && `(${Math.round(l.confidence * 100)}%)`} — {l.status}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
