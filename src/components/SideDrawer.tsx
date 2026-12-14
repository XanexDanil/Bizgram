import { useState } from "react";
import type { AccountInfo, ProxyConfig, UserProfileInfo } from "../types";
import { type Lang, tr } from "../i18n";

interface Props {
  open: boolean;
  accounts: AccountInfo[];
  activeAccountId: string | null;
  meByAccount: Record<string, UserProfileInfo>;
  avatarUrls: Record<number, string>;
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
  onOpenQuickScript: () => void;
  onOpenScreenshotMenu: () => void;
  onClose: () => void;
}

export function SideDrawer({
  open,
  accounts,
  activeAccountId,
  meByAccount,
  avatarUrls,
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
  onOpenQuickScript,
  onOpenScreenshotMenu,
  onClose,
}: Props) {
  const [accountsExpanded, setAccountsExpanded] = useState(true);
  if (!open) return null;

  const activeMe = activeAccountId ? meByAccount[activeAccountId] : undefined;
  const activeAvatar = activeMe?.photoFileId ? avatarUrls[activeMe.photoFileId] : undefined;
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
            {accounts.map((acc) => {
              const me = meByAccount[acc.account_id];
              const av = me?.photoFileId ? avatarUrls[me.photoFileId] : undefined;
              const geo = ipGeoByAccount[acc.account_id];
              const cfg = proxyConfigs[acc.account_id];
              const name = me ? `${me.first_name} ${me.last_name}`.trim() || acc.account_id : acc.account_id;
              return (
                <button
                  key={acc.account_id}
                  className={`drawer-item ${acc.account_id === activeAccountId ? "active" : ""}`}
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
                    <div style={{ fontSize: "13px", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {name}
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--muted)" }}>
                      {acc.proxy_port > 0 && cfg?.mode !== "direct"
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
          </div>
        )}

        <div className="drawer-divider" />

        <div className="drawer-menu">
          <button className="drawer-item" onClick={() => { onClose(); onOpenQuickScript(); }}>
            <span className="drawer-icon">🚀</span>
            <span>Скрипт по @username</span>
          </button>
          <button className="drawer-item" onClick={() => { onClose(); onOpenScreenshotMenu(); }}>
            <span className="drawer-icon">📸</span>
            <span>Скриншот чата и ИИ</span>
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

          <div className="drawer-divider" />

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
