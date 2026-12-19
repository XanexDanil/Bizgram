import { useState } from "react";
import type { AccountInfo, ProxyConfig, UserProfileInfo } from "../types";
import { type Lang, tr } from "../i18n";

interface Props {
  open: boolean;
  accounts: AccountInfo[];
  activeAccountId: string | null;
  meByAccount: Record<string, UserProfileInfo>;
  avatarUrlsByAccount: Record<string, Record<number, string>>;
  proxyConfigs: Record<string, ProxyConfig>;
  ipGeoByAccount: Record<string, { ip: string; country: string; country_code: string }>;
  theme: "dark" | "light";
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  onToggleTheme: () => void;
  onSelectAccount: (id: string) => void;
  onAddAccountClick: () => void;
  onOpenMyProfile: () => void;
  onOpenContacts: () => void;
  onOpenSavedMessages: () => void;
  onOpenArchive: () => void;
  onOpenProxySettings: () => void;
  onOpenBotStudio: () => void;
  onRestartAiDetection?: () => void;
  onOpenQuickScript: () => void;
  onOpenBulkSender: () => void;
  ghostMode: boolean;
  onToggleGhostMode: () => void;
  onOpenScreenshotMenu: () => void;
  onOpenWebSiteMenu: () => void;
  accountHealthByAccount?: Record<string, { state: string; label: string; detail?: string }>;
  checkingHealth?: boolean;
  onCheckAccountsHealth?: (accountId?: string) => void;
  onClose: () => void;
}

export function SideDrawer({
  open,
  accounts,
  activeAccountId,
  meByAccount,
  avatarUrlsByAccount,
  proxyConfigs,
  ipGeoByAccount,
  theme,
  lang,
  onChangeLang,
  onToggleTheme,
  onSelectAccount,
  onAddAccountClick,
  onOpenMyProfile,
  onOpenContacts,
  onOpenSavedMessages,
  onOpenArchive,
  onOpenProxySettings,
  onOpenBotStudio,
  onRestartAiDetection,
  onOpenQuickScript,
  onOpenBulkSender,
  ghostMode,
  onToggleGhostMode,
  onOpenScreenshotMenu,
  onOpenWebSiteMenu,
  accountHealthByAccount,
  checkingHealth,
  onCheckAccountsHealth,
  onClose,
}: Props) {
  const [accountsExpanded, setAccountsExpanded] = useState(true);
  if (!open) return null;

  const activeMe = activeAccountId ? meByAccount[activeAccountId] : undefined;
  const activeAvatar = activeAccountId && activeMe?.photoFileId ? avatarUrlsByAccount[activeAccountId]?.[activeMe.photoFileId] : undefined;
  const displayName = activeMe
    ? `${activeMe.first_name} ${activeMe.last_name}`.trim() || activeAccountId
    : activeAccountId || "Нет аккаунта";

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            {activeAvatar ? (
              <img src={activeAvatar} alt="avatar" className="avatar-circle lg" />
            ) : (
              <div className="avatar-circle lg placeholder">
                {(displayName || "TG").slice(0, 2).toUpperCase()}
              </div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: "15px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {displayName}
              </div>
              <div className="chat-sub">
                {activeMe?.phone_number ? `+${activeMe.phone_number}` : activeMe?.username ? `@${activeMe.username}` : "Локальный профиль"}
              </div>
            </div>
            <button className="icon-btn" onClick={() => setAccountsExpanded(!accountsExpanded)} title="Аккаунты">
              {accountsExpanded ? "▲" : "▼"}
            </button>
          </div>
        </div>

        {accountsExpanded && (
          <div className="drawer-accounts">
            {[...accounts].sort((a, b) => a.account_id.localeCompare(b.account_id, undefined, { numeric: true, sensitivity: "base" })).map((acc) => {
              const me = meByAccount[acc.account_id];
              const av = me?.photoFileId ? avatarUrlsByAccount[acc.account_id]?.[me.photoFileId] : undefined;
              const geo = ipGeoByAccount[acc.account_id];
              const cfg = proxyConfigs[acc.account_id];
              const health = accountHealthByAccount?.[acc.account_id];
              const isBad =
                health?.state === "spamblock" ||
                health?.state === "frozen" ||
                health?.state === "revoked" ||
                health?.state === "unavailable" ||
                acc.auth_state === "unauthorized";
              const name = me ? `${me.first_name} ${me.last_name}`.trim() || acc.account_id : acc.account_id;
              return (
                <button
                  key={acc.account_id}
                  className={`drawer-item ${acc.account_id === activeAccountId ? "active" : ""} ${isBad ? "unavailable" : ""}`}
                  style={
                    isBad
                      ? {
                          border: "1px solid rgba(239,68,68,0.55)",
                          background: "rgba(239,68,68,0.12)",
                          opacity: 0.92,
                        }
                      : undefined
                  }
                  title={health?.detail || undefined}
                  onClick={() => {
                    onSelectAccount(acc.account_id);
                    onClose();
                  }}
                >
                  {av ? (
                    <img src={av} alt="" className="avatar-circle sm" />
                  ) : (
                    <div className="avatar-circle sm placeholder">{name.slice(0, 1).toUpperCase()}</div>
                  )}
                  <div style={{ textAlign: "left", minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <span style={{ fontSize: "13px", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {name}
                      </span>
                      {health && health.state !== "unknown" && (
                        <span
                          style={{
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "1px 6px",
                            borderRadius: "999px",
                            background: isBad ? "rgba(239,68,68,0.25)" : health.state === "flood_wait" ? "rgba(245,158,11,0.24)" : "rgba(34,197,94,0.2)",
                            color: isBad ? "#fca5a5" : health.state === "flood_wait" ? "#fcd34d" : "#86efac",
                            flexShrink: 0,
                          }}
                        >
                          {health.label}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "11px", color: isBad ? "#fca5a5" : "var(--muted)" }}>
                      {isBad
                        ? `Недоступен · ${health?.label || "СПАМБЛОК"}`
                        : acc.proxy_port > 0 && cfg?.mode !== "direct"
                        ? `${geo?.country_code || "Proxy"} :${acc.proxy_port}`
                        : "Direct"}
                    </div>
                  </div>
                </button>
              );
            })}
            <button
              className="drawer-item"
              onClick={() => {
                onClose();
                onAddAccountClick();
              }}
            >
              <span className="drawer-icon">➕</span>
              <span>{tr(lang, "addAccountFull")}</span>
            </button>
            {onCheckAccountsHealth && (
              <button
                className="drawer-item"
                disabled={checkingHealth}
                onClick={() => onCheckAccountsHealth()}
              >
                <span className="drawer-icon">🩺</span>
                <span>{checkingHealth ? "Проверка аккаунтов..." : "Проверить спамблок / мороз"}</span>
              </button>
            )}
          </div>
        )}

        <div className="drawer-divider" />

        <div className="drawer-menu">
          <button className="drawer-item" onClick={() => { onClose(); onOpenQuickScript(); }}>
            <span className="drawer-icon">🚀</span>
            <span>Скрипт по @username</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenBulkSender(); }}>
            <span className="drawer-icon">📨</span>
            <span>Рассылка по базе (@username)</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenScreenshotMenu(); }}>
            <span className="drawer-icon">📸</span>
            <span>Скриншот чата и ИИ</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenWebSiteMenu(); }}>
            <span className="drawer-icon">🌐</span>
            <span>Сайт / Google и обучение ИИ</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenMyProfile(); }}>
            <span className="drawer-icon">👤</span>
            <span>{tr(lang, "myProfile")}</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenContacts(); }}>
            <span className="drawer-icon">👥</span>
            <span>{tr(lang, "contacts")}</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenSavedMessages(); }}>
            <span className="drawer-icon">🔖</span>
            <span>{tr(lang, "savedMenu")}</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenArchive(); }}>
            <span className="drawer-icon">📦</span>
            <span>{tr(lang, "archiveMenu")}</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenProxySettings(); }}>
            <span className="drawer-icon">🌐</span>
            <span>{tr(lang, "proxySettingsMenu")}</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenBotStudio(); }}>
            <span className="drawer-icon">🤖</span>
            <span>{tr(lang, "botSettingsMenu")}</span>
          </button>
          <button
            className="drawer-item"
            onClick={() => {
              onClose();
              onRestartAiDetection?.();
            }}
            title="Сбрасывает очередь и кэш обработанных сообщений для ИИ-детекта по скриптам"
          >
            <span className="drawer-icon">🔄</span>
            <span>Перезапустить ИИ (скрипты)</span>
          </button>

          <div className="drawer-divider" />

          <div
            className="drawer-item"
            style={{ justifyContent: "space-between", cursor: "pointer" }}
            onClick={onToggleGhostMode}
            title="Скрывает онлайн и не отправляет галочки прочтения (как в AyuGram)"
          >
            <span style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span className="drawer-icon">👻</span>
              <span>Режим призрака</span>
            </span>
            <span className={`theme-pill ${ghostMode ? "on" : ""}`}>
              {ghostMode ? "ВКЛ" : "ВЫКЛ"}
            </span>
          </div>

          <div className="drawer-item" style={{ justifyContent: "space-between", cursor: "pointer" }} onClick={onToggleTheme}>
            <span style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span className="drawer-icon">{theme === "dark" ? "🌙" : "☀️"}</span>
              <span>{theme === "dark" ? tr(lang, "nightMode") : tr(lang, "lightMode")}</span>
            </span>
            <span className={`theme-pill ${theme === "light" ? "on" : ""}`}>
              {theme === "dark" ? tr(lang, "darkLabel") : tr(lang, "lightLabel")}
            </span>
          </div>

          <div className="drawer-item" style={{ justifyContent: "space-between", cursor: "default" }}>
            <span style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span className="drawer-icon">🌍</span>
              <span>{tr(lang, "languageLabel")}</span>
            </span>
            <div className="lang-pills">
              {(["ru", "en", "uk"] as Lang[]).map((l) => (
                <button
                  key={l}
                  className={`lang-pill ${lang === l ? "active" : ""}`}
                  onClick={() => onChangeLang(l)}
                >
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
