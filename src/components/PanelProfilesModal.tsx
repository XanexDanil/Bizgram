import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  buildPanelFullUrl,
  buildCompactPanelInstruction,
  type PanelFillMode,
} from "../services/panelPortAutomation";

export type PanelAuthMode = "web_port" | "credentials" | "api";

export interface PanelProfile {
  id: string;
  name: string;
  url: string;
  authMode?: PanelAuthMode;
  apiUrl?: string;
  apiToken?: string;
  port?: string;
  sessionHint?: string;
  login: string;
  password: string;
  fillMode?: PanelFillMode;
  fioFieldHint: string;
  phoneFieldHint?: string;
  instructions: string;
  compactLowToken?: boolean;
  lastConnectedAt?: string;
}

const PANEL_PROFILES_KEY = "bizgram_panel_profiles_v1";
const ACTIVE_PANEL_ID_KEY = "bizgram_active_panel_id_v1";

export function loadPanelProfiles(fallbackUrl?: string, fallbackInstructions?: string): PanelProfile[] {
  try {
    const raw = localStorage.getItem(PANEL_PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((p: PanelProfile) => ({
          authMode: p.authMode || "web_port",
          fillMode: p.fillMode || "phone",
          phoneFieldHint: p.phoneFieldHint || "Телефон",
          compactLowToken: p.compactLowToken !== false,
          apiUrl: p.apiUrl || "",
          apiToken: p.apiToken || "",
          port: p.port || "",
          sessionHint: p.sessionHint || "",
          ...p,
        }));
      }
    }
  } catch {}

  const instr = fallbackInstructions || "";
  const loginMatch = instr.match(/логин\s*:\s*([^\r\n]+)/i);
  const passMatch = instr.match(/пароль\s*:\s*([^\r\n]+)/i);

  return [
    {
      id: "panel_main",
      name: "Панель 1 (порт + логин)",
      url: fallbackUrl?.trim() || "https://ux-stand.onrender.com",
      authMode: "web_port",
      port: "",
      sessionHint: "cookie-сессия в окне",
      apiUrl: "",
      apiToken: "",
      login: loginMatch ? loginMatch[1].trim() : "",
      password: passMatch ? passMatch[1].trim() : "",
      fillMode: "phone",
      phoneFieldHint: "Телефон",
      fioFieldHint: "ФИО",
      compactLowToken: true,
      instructions:
        instr ||
        "1) войти 2) ввести телефон 3) создать ссылку 4) отправить со скриптом 5) детектить переход",
    },
    {
      id: "panel_alt",
      name: "Панель 2 (резервная)",
      url: "https://example-panel-2.local",
      authMode: "web_port",
      port: "8000",
      sessionHint: "",
      apiUrl: "",
      apiToken: "",
      login: "",
      password: "",
      fillMode: "both",
      phoneFieldHint: "Телефон",
      fioFieldHint: "ФИО",
      compactLowToken: true,
      instructions: "Вводить телефон и ФИО, копировать ссылку, проверять переход.",
    },
  ];
}

export function savePanelProfiles(profiles: PanelProfile[]) {
  localStorage.setItem(PANEL_PROFILES_KEY, JSON.stringify(profiles));
}

export function loadActivePanelId(profiles: PanelProfile[]): string {
  try {
    const saved = localStorage.getItem(ACTIVE_PANEL_ID_KEY);
    if (saved && profiles.some((p) => p.id === saved)) return saved;
  } catch {}
  return profiles[0]?.id || "panel_main";
}

export function saveActivePanelId(id: string) {
  localStorage.setItem(ACTIVE_PANEL_ID_KEY, id);
}

interface Props {
  open: boolean;
  siteUrl: string;
  siteInstructions: string;
  onApplyPanel: (params: {
    panelId: string;
    panelName: string;
    url: string;
    instructions: string;
    login: string;
    password: string;
    fioFieldHint: string;
    authMode?: PanelAuthMode;
    apiUrl?: string;
    apiToken?: string;
  }) => void;
  onClose: () => void;
}

export function PanelProfilesModal({
  open,
  siteUrl,
  siteInstructions,
  onApplyPanel,
  onClose,
}: Props) {
  const [profiles, setProfiles] = useState<PanelProfile[]>(() =>
    loadPanelProfiles(siteUrl, siteInstructions)
  );
  const [selectedId, setSelectedId] = useState<string>(() =>
    loadActivePanelId(loadPanelProfiles(siteUrl, siteInstructions))
  );
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [connecting, setConnecting] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    const loaded = loadPanelProfiles(siteUrl, siteInstructions);
    const activeId = loadActivePanelId(loaded);
    setProfiles(loaded);
    setSelectedId(activeId);
    setStatusMsg("");
  }, [open, siteUrl, siteInstructions]);

  if (!open) return null;

  const activeProfile = profiles.find((p) => p.id === selectedId) || profiles[0];

  const updateActive = (patch: Partial<PanelProfile>) => {
    if (!activeProfile) return;
    const next = profiles.map((p) => (p.id === activeProfile.id ? { ...p, ...patch } : p));
    setProfiles(next);
    savePanelProfiles(next);
  };

  const handleAddPanel = () => {
    const idx = profiles.length + 1;
    const newProfile: PanelProfile = {
      id: `panel_${Date.now()}`,
      name: `Панель ${idx}`,
      url: "https://",
      authMode: "web_port",
      port: "",
      sessionHint: "",
      apiUrl: "",
      apiToken: "",
      login: "",
      password: "",
      fillMode: "phone",
      phoneFieldHint: "Телефон",
      fioFieldHint: "ФИО",
      compactLowToken: true,
      instructions: "",
    };
    const next = [...profiles, newProfile];
    setProfiles(next);
    savePanelProfiles(next);
    setSelectedId(newProfile.id);
  };

  const handleDeletePanel = (id: string) => {
    if (profiles.length <= 1) return;
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    savePanelProfiles(next);
    if (selectedId === id) {
      setSelectedId(next[0].id);
    }
  };

  const buildCombinedInstructions = (p: PanelProfile) => {
    const fillMode: PanelFillMode = p.fillMode || "phone";
    if (p.compactLowToken !== false) {
      const compact = buildCompactPanelInstruction({
        url: p.url,
        port: p.port,
        login: p.login,
        password: p.password,
        fillMode,
        phoneFieldHint: p.phoneFieldHint,
        fioFieldHint: p.fioFieldHint,
        sessionHint: p.sessionHint,
        compactMode: true,
      });
      const extra = p.instructions.trim();
      return extra ? `${compact}\nNOTE:${extra.slice(0, 200)}` : compact;
    }

    const lines: string[] = [];
    if (p.login.trim()) lines.push(`логин: ${p.login.trim()}`);
    if (p.password.trim()) lines.push(`пароль: ${p.password.trim()}`);
    if (p.port?.trim()) lines.push(`порт: ${p.port.trim()}`);
    if (p.sessionHint?.trim()) lines.push(`сессия_панели: ${p.sessionHint.trim()}`);
    if (p.authMode === "api" && p.apiUrl?.trim()) lines.push(`api_url: ${p.apiUrl.trim()}`);
    if (p.authMode === "api" && p.apiToken?.trim()) lines.push(`api_token: ${p.apiToken.trim()}`);
    lines.push(`заполнять: ${fillMode === "fio" ? "только ФИО" : fillMode === "both" ? "ФИО и номер" : "только номер"}`);
    if ((fillMode === "phone" || fillMode === "both") && p.phoneFieldHint?.trim()) {
      lines.push(`поле_телефона: ${p.phoneFieldHint.trim()}`);
    }
    if ((fillMode === "fio" || fillMode === "both") && p.fioFieldHint.trim()) {
      lines.push(`поле_фио: ${p.fioFieldHint.trim()}`);
    }
    if (p.instructions.trim()) lines.push(p.instructions.trim());
    return lines.join("\n");
  };

  const applyProfileToApp = (p: PanelProfile) => {
    savePanelProfiles(profiles);
    saveActivePanelId(p.id);
    const fullUrl = buildPanelFullUrl(p.url, p.port);
    const fillMode: PanelFillMode = p.fillMode || "phone";
    onApplyPanel({
      panelId: p.id,
      panelName: p.name,
      url: fullUrl,
      instructions: buildCombinedInstructions(p),
      login: p.login.trim(),
      password: p.password.trim(),
      fioFieldHint: fillMode === "phone" ? "" : p.fioFieldHint.trim(),
      authMode: p.authMode || "web_port",
      apiUrl: p.apiUrl?.trim() || "",
      apiToken: p.apiToken?.trim() || "",
    });
  };

  const handleQuickConnect = async (openWindowAfter = true) => {
    if (!activeProfile) return;
    const fullUrl = buildPanelFullUrl(activeProfile.url, activeProfile.port);
    if (!fullUrl) {
      setStatusMsg("Укажите URL (и при необходимости порт) панели.");
      return;
    }

    setConnecting(true);
    setStatusMsg("Сохраняю порт/логин/пароль и подключаюсь (0 токенов)...");

    try {
      const nowLabel = new Date().toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      });

     const updatedProfile: PanelProfile = { ...activeProfile, lastConnectedAt: nowLabel };
    const nextProfiles = profiles.map((p) =>
  p.id === activeProfile.id ? updatedProfile : p
);
setProfiles(nextProfiles);
savePanelProfiles(nextProfiles);
applyProfileToApp(updatedProfile);


      if (openWindowAfter) {
        await invoke("open_site_window", { url: fullUrl }).catch(() => {});
      }

      setStatusMsg(`Подключено к ${fullUrl} в ${nowLabel} (экономия токенов активна)`);
      onClose();
    } finally {
      setConnecting(false);
    }
  };

  const handleSwitchAndSave = () => {
    if (!activeProfile) return;
    applyProfileToApp(activeProfile);
    setStatusMsg(`Переключено на «${activeProfile.name}»`);
    onClose();
  };

  const authMode: PanelAuthMode = activeProfile?.authMode || "web_port";
  const fillMode: PanelFillMode = activeProfile?.fillMode || "phone";
  const previewUrl = activeProfile ? buildPanelFullUrl(activeProfile.url, activeProfile.port) : "";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        style={{ width: "700px", maxWidth: "95vw" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-head">
          <h3>🎛 Вход в панель (Порт + Логин/Пароль) и экономия токенов</h3>
          <button className="btn small secondary" onClick={onClose}>
            ✕
          </button>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px", alignItems: "center" }}>
          {profiles.map((p) => {
            const isSelected = p.id === activeProfile?.id;
            return (
              <button
                key={p.id}
                className={`btn small ${isSelected ? "primary" : "secondary"}`}
                onClick={() => setSelectedId(p.id)}
              >
                {p.name}
              </button>
            );
          })}
          <button className="btn small secondary" onClick={handleAddPanel}>
            + Добавить панель
          </button>
          {profiles.length > 1 && activeProfile && (
            <button
              className="btn small secondary"
              onClick={() => handleDeletePanel(activeProfile.id)}
              title="Удалить выбранную панель"
            >
              🗑 Удалить
            </button>
          )}
        </div>

        {activeProfile && (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr 0.7fr", gap: "10px" }}>
              <label style={{ fontSize: "12px" }}>
                Название профиля
                <input
                  value={activeProfile.name}
                  onChange={(e) => updateActive({ name: e.target.value })}
                  placeholder="Панель 1"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                URL / IP панели
                <input
                  value={activeProfile.url}
                  onChange={(e) => updateActive({ url: e.target.value })}
                  placeholder="https://egisz.pro/panel/login"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Порт
                <input
                  value={activeProfile.port || ""}
                  onChange={(e) => updateActive({ port: e.target.value })}
                  placeholder="8000"
                />
              </label>
            </div>

            {previewUrl && (
              <div style={{ fontSize: "11px", color: "var(--muted)" }}>
                Итоговый адрес подключения: <code>{previewUrl}</code>
              </div>
            )}

            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: "12px", color: "var(--muted)" }}>Режим:</span>
              <button
                className={`btn small ${authMode === "web_port" ? "primary" : "secondary"}`}
                onClick={() => updateActive({ authMode: "web_port" })}
              >
                🌐 Порт / Python
              </button>
              <button
                className={`btn small ${authMode === "credentials" ? "primary" : "secondary"}`}
                onClick={() => updateActive({ authMode: "credentials" })}
              >
                🔑 Логин + Пароль
              </button>
              <button
                className={`btn small ${authMode === "api" ? "primary" : "secondary"}`}
                onClick={() => updateActive({ authMode: "api" })}
              >
                🔌 API
              </button>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "12px",
                  marginLeft: "auto",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={activeProfile.compactLowToken !== false}
                  onChange={(e) => updateActive({ compactLowToken: e.target.checked })}
                />
                ⚡ Экономия токенов ИИ
              </label>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <label style={{ fontSize: "12px" }}>
                Логин
                <input
                  value={activeProfile.login}
                  onChange={(e) => updateActive({ login: e.target.value })}
                  placeholder="Логин панели"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Пароль
                <input
                  type="password"
                  value={activeProfile.password}
                  onChange={(e) => updateActive({ password: e.target.value })}
                  placeholder="Пароль панели"
                />
              </label>
            </div>

            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: "12px", color: "var(--muted)" }}>Что заполнять на сайте:</span>
              <button
                className={`btn small ${fillMode === "phone" ? "primary" : "secondary"}`}
                onClick={() => updateActive({ fillMode: "phone" })}
              >
                📱 Номер
              </button>
              <button
                className={`btn small ${fillMode === "fio" ? "primary" : "secondary"}`}
                onClick={() => updateActive({ fillMode: "fio" })}
              >
                👤 ФИО
              </button>
              <button
                className={`btn small ${fillMode === "both" ? "primary" : "secondary"}`}
                onClick={() => updateActive({ fillMode: "both" })}
              >
                👤+📱 ФИО и номер
              </button>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: fillMode === "both" ? "1fr 1fr" : "1fr",
                gap: "10px",
              }}
            >
              {(fillMode === "phone" || fillMode === "both") && (
                <label style={{ fontSize: "12px" }}>
                  Название поля номера на сайте
                  <input
                    value={activeProfile.phoneFieldHint || ""}
                    onChange={(e) => updateActive({ phoneFieldHint: e.target.value })}
                    placeholder="Например: Телефон"
                  />
                </label>
              )}
              {(fillMode === "fio" || fillMode === "both") && (
                <label style={{ fontSize: "12px" }}>
                  Название поля ФИО на сайте
                  <input
                    value={activeProfile.fioFieldHint}
                    onChange={(e) => updateActive({ fioFieldHint: e.target.value })}
                    placeholder="Например: ФИО / Имя клиента"
                  />
                </label>
              )}
            </div>

            {authMode === "web_port" && (
              <label style={{ fontSize: "12px" }}>
                Метка / сессия входа (чтобы не логиниться заново)
                <input
                  value={activeProfile.sessionHint || ""}
                  onChange={(e) => updateActive({ sessionHint: e.target.value })}
                  placeholder="Вставьте Cookie (например: session=abc123) или оставьте текстовую метку"
                />
              </label>
            )}

            {authMode === "api" && (
              <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: "10px" }}>
                <label style={{ fontSize: "12px" }}>
                  API Endpoint
                  <input
                    value={activeProfile.apiUrl || ""}
                    onChange={(e) => updateActive({ apiUrl: e.target.value })}
                    placeholder="https://.../api"
                  />
                </label>
                <label style={{ fontSize: "12px" }}>
                  API Token
                  <input
                    type="password"
                    value={activeProfile.apiToken || ""}
                    onChange={(e) => updateActive({ apiToken: e.target.value })}
                    placeholder="Bearer / ключ"
                  />
                </label>
              </div>
            )}

            <label style={{ fontSize: "12px" }}>
              Короткая инструкция для ИИ (при включённой экономии токенов сжимается до ~40–60 токенов)
              <textarea
                rows={3}
                value={activeProfile.instructions}
                onChange={(e) => updateActive({ instructions: e.target.value })}
                placeholder="1) ввести номер 2) создать ссылку 3) отправить со скриптом 4) детектить переход"
              />
            </label>

            {statusMsg && (
              <div className="status-banner" style={{ margin: 0, fontSize: "12px" }}>
                {statusMsg}
              </div>
            )}

            <div className="modal-actions" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  className="btn secondary"
                  onClick={() => {
                    if (!previewUrl) return;
                    invoke("open_site_window", { url: previewUrl }).catch(console.error);
                  }}
                >
                  🌐 Открыть панель
                </button>
                <button
                  className="btn primary"
                  disabled={connecting}
                  onClick={() => void handleQuickConnect(true)}
                >
                  ⚡ {connecting ? "Подключение..." : "Быстрое подключение"}
                </button>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button className="btn secondary" onClick={onClose}>
                  Отмена
                </button>
                <button className="btn primary" onClick={handleSwitchAndSave}>
                  Сохранить профиль
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
