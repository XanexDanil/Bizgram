import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { type Lang, tr } from "../i18n";
import type {
  AccountInfo,
  AccountSettingsPrefs,
  ActiveSessionItem,
  UserProfileInfo,
} from "../types";

interface Props {
  account: AccountInfo;
  savedProxy?: import("../types").ProxyConfig;
  connectionState?: string;
  ipGeo?: { ip: string; country: string; country_code: string };
  me: UserProfileInfo | null;
  avatarUrl?: string;
  initialTab?: "profile" | "sessions" | "proxy" | "messages" | "privacy";
  privacyRules?: Record<string, "all" | "contacts" | "nobody">;
  securityInfo?: { has2fa?: boolean; autoDeleteDays?: number; blockedCount?: number };
  blockedUsers?: Array<{ id: number; name: string; username?: string }>;
  onUnblockUser?: (userId: number) => void;
  onChangeAutoDelete?: (seconds: number) => void;
  onLoadPrivacy?: () => void;
  onChangePrivacy?: (setting: string, value: "all" | "contacts" | "nobody") => void;
  lang?: Lang;
  sessions: ActiveSessionItem[];
  prefs: AccountSettingsPrefs;
  onUpdatePrefs: (prefs: AccountSettingsPrefs) => void;
  onProxyUpdated?: (proxy: import("../types").ProxyConfig) => void;
  onRefresh: () => void;
  onClose: () => void;
}

export function AccountSettingsModal({
  account,
  savedProxy,
  connectionState,
  ipGeo,
  me,
  avatarUrl,
  initialTab,
  privacyRules = {},
  securityInfo = {},
  blockedUsers = [],
  onUnblockUser,
  onChangeAutoDelete,
  onLoadPrivacy,
  onChangePrivacy,
  lang = "ru",
  sessions,
  prefs,
  onUpdatePrefs,
  onProxyUpdated,
  onRefresh,
  onClose,
}: Props) {
  const [tab, setTab] = useState<"profile" | "sessions" | "proxy" | "messages" | "privacy">(initialTab || "profile");
  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const [firstName, setFirstName] = useState(me?.first_name || "");
  const [lastName, setLastName] = useState(me?.last_name || "");
  const [username, setUsername] = useState(me?.username || "");
  const [proxyMode, setProxyMode] = useState<"direct" | "socks" | "http">(
    savedProxy?.mode || (account.proxy_port > 0 ? "socks" : "direct")
  );
  const [localPort, setLocalPort] = useState(String(savedProxy?.local_port || account.proxy_port || 10801));
  const [quickProxy, setQuickProxy] = useState("");
  const [server, setServer] = useState(savedProxy?.server || "");
  const [serverPort, setServerPort] = useState(savedProxy?.server_port ? String(savedProxy.server_port) : "");
  const [proxyUser, setProxyUser] = useState(savedProxy?.username || "");
  const [proxyPass, setProxyPass] = useState(savedProxy?.password || "");
  const [status, setStatus] = useState("");
  const [show2faForm, setShow2faForm] = useState(false);
  const [old2faPass, setOld2faPass] = useState("");
  const [new2faPass, setNew2faPass] = useState("");
  const [hint2fa, setHint2fa] = useState("");
  const [email2fa, setEmail2fa] = useState("");
  const [showBlockedList, setShowBlockedList] = useState(false);

  useEffect(() => {
    if (tab === "privacy") {
      onLoadPrivacy?.();
    }
  }, [tab]);

  const sendTd = (req: Record<string, any>) =>
    invoke("send_tdlib_request", {
      accountId: account.account_id,
      requestJson: JSON.stringify(req),
    });

  const handleQuickProxy = (val: string) => {
    setQuickProxy(val);
    const parts = val.trim().split(":");
    if (parts.length >= 2) {
      setServer(parts[0].trim());
      setServerPort(parts[1].trim());
    }
    if (parts.length >= 4) {
      setProxyUser(parts[2].trim());
      setProxyPass(parts.slice(3).join(":").trim());
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      const base64Data = idx >= 0 ? res.slice(idx + 1) : res;
      const localPath = await invoke<string>("save_temp_upload", {
        fileName: file.name,
        base64Data,
      });
      await sendTd({
        "@type": "setProfilePhoto",
        photo: {
          "@type": "inputChatPhotoStatic",
          photo: { "@type": "inputFileLocal", path: localPath },
        },
        is_public: false,
      });
      setStatus("Фото профиля обновлено");
      setTimeout(onRefresh, 800);
    };
    reader.readAsDataURL(file);
  };

  const saveProfile = async () => {
    await sendTd({ "@type": "setName", first_name: firstName, last_name: lastName });
    if (username.trim() !== (me?.username || "")) {
      await sendTd({ "@type": "setUsername", username: username.trim().replace(/^@/, "") });
    }
    setStatus("Профиль обновлён");
    onRefresh();
  };

  const applyProxy = async () => {
    try {
      const nextProxy: import("../types").ProxyConfig =
        proxyMode === "direct"
          ? { local_port: 0, mode: "direct" }
          : {
              local_port: Number(localPort),
              mode: proxyMode,
              server: server.trim() || undefined,
              server_port: serverPort ? Number(serverPort) : undefined,
              username: proxyUser.trim() || undefined,
              password: proxyPass.trim() || undefined,
            };
      await invoke("update_account_proxy", {
        accountId: account.account_id,
        proxy: nextProxy,
      });
      onProxyUpdated?.(nextProxy);
      setStatus("Прокси обновлён");
    } catch (e: any) {
      setStatus(String(e));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="card-head">
          <h3>{tr(lang, "settingsTitle")}: {account.account_id}</h3>
          <button className="btn small secondary" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="tab-row">
          <button className={`tab-btn ${tab === "profile" ? "active" : ""}`} onClick={() => setTab("profile")}>
            {tr(lang, "tabProfile")}
          </button>
          <button className={`tab-btn ${tab === "sessions" ? "active" : ""}`} onClick={() => { setTab("sessions"); onRefresh(); }}>
            {tr(lang, "tabSessions")} ({sessions.length})
          </button>
          <button className={`tab-btn ${tab === "proxy" ? "active" : ""}`} onClick={() => setTab("proxy")}>
            {tr(lang, "tabProxy")}
          </button>
          <button
            className={`tab-btn ${tab === "privacy" ? "active" : ""}`}
            onClick={() => {
              setTab("privacy");
              onLoadPrivacy?.();
            }}
          >
            {tr(lang, "tabPrivacy")}
          </button>
          <button className={`tab-btn ${tab === "messages" ? "active" : ""}`} onClick={() => setTab("messages")}>
            {tr(lang, "tabMessages")}
          </button>
        </div>

        {status && <div className="status-banner success">{status}</div>}

        {tab === "profile" && (
          <div className="settings-section">
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              {avatarUrl ? (
                <img src={avatarUrl} alt="me" className="avatar-circle lg" />
              ) : (
                <div className="avatar-circle lg placeholder">
                  {(me?.first_name || account.account_id).slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={handleAvatarUpload}
                />
                <button className="btn small" onClick={() => avatarInputRef.current?.click()}>
                  📷 Поставить / сменить фото
                </button>
              </div>
            </div>
            <div className="hint-box">
              Телефон: {me?.phone_number ? `+${me.phone_number}` : "—"} | Username: {me?.username ? `@${me.username}` : "не задан"}
            </div>
            <label>
              Имя
              <input value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            </label>
            <label>
              Фамилия
              <input value={lastName} onChange={(e) => setLastName(e.target.value)} />
            </label>
            <label>
              Username (без @)
              <input value={username} onChange={(e) => setUsername(e.target.value)} />
            </label>
            <button className="btn primary" onClick={saveProfile}>
              {tr(lang, "saveProfile")}
            </button>
          </div>
        )}

        {tab === "sessions" && (
          <div className="settings-section">
            <div className="sessions-list">
              {sessions.map((s) => (
                <div key={s.id} className="session-row">
                  <div>
                    <strong>{s.device_model}</strong> ({s.platform} {s.system_version})
                    {s.is_current && <span className="bot-tag">Текущая</span>}
                    <div className="acc-meta">
                      IP: {s.ip} — {s.country}
                    </div>
                  </div>
                  {!s.is_current && (
                    <button
                      className="btn small danger"
                      onClick={async () => {
                        await sendTd({
                          "@type": "terminateSession",
                          session_id: s.id,
                          "@extra": `terminate_session:${s.id}`,
                        });
                        setStatus("Запрос на завершение сессии отправлен...");
                        setTimeout(onRefresh, 800);
                      }}
                    >
                      Завершить
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button
              className="btn danger"
              onClick={async () => {
                await sendTd({
                  "@type": "terminateAllOtherSessions",
                  "@extra": "terminate_session:all",
                });
                setStatus("Запрос на завершение всех остальных сессий отправлен...");
                setTimeout(onRefresh, 800);
              }}
            >
              Завершить все остальные сессии
            </button>
          </div>
        )}

        {tab === "proxy" && (
          <div className="settings-section">
            <div className="hint-box">
              {account.proxy_port > 0 && savedProxy?.mode !== "direct"
                ? `Статус: ${connectionState === "connectionStateReady" ? "подключено" : connectionState || "активно"} через ${savedProxy?.mode === "http" ? "HTTP" : "SOCKS5"} → ${savedProxy?.server && savedProxy?.server_port ? `${savedProxy.server}:${savedProxy.server_port}` : `127.0.0.1:${account.proxy_port}`} (локальный порт :${account.proxy_port})`
                : "Статус: прокси отключён (подключение напрямую)"}
              {ipGeo?.ip && (
                <div style={{ marginTop: "4px", color: "#4ade80" }}>
                  Внешний IP: {ipGeo.ip} ({ipGeo.country || ipGeo.country_code})
                </div>
              )}
            </div>
            <label>
              Режим прокси
              <select value={proxyMode} onChange={(e) => setProxyMode(e.target.value as any)}>
                <option value="socks">SOCKS5</option>
                <option value="http">HTTP</option>
                <option value="direct">Напрямую (без прокси)</option>
              </select>
            </label>
            {proxyMode !== "direct" && (
              <>
                <label>
                  Быстрая вставка (ip:port:user:pass)
                  <input value={quickProxy} onChange={(e) => handleQuickProxy(e.target.value)} />
                </label>
                <label>
                  Локальный порт sing-box
                  <input value={localPort} onChange={(e) => setLocalPort(e.target.value)} />
                </label>
                <div style={{ display: "flex", gap: "6px" }}>
                  <input placeholder="Сервер" value={server} onChange={(e) => setServer(e.target.value)} />
                  <input style={{ width: "100px" }} placeholder="Порт" value={serverPort} onChange={(e) => setServerPort(e.target.value)} />
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  <input placeholder="Логин" value={proxyUser} onChange={(e) => setProxyUser(e.target.value)} />
                  <input type="password" placeholder="Пароль" value={proxyPass} onChange={(e) => setProxyPass(e.target.value)} />
                </div>
              </>
            )}
            <button className="btn primary" onClick={applyProxy}>
              {tr(lang, "applyProxy")}
            </button>
          </div>
        )}

        {tab === "privacy" && (
          <div className="settings-section" style={{ maxHeight: "62vh", overflowY: "auto", paddingRight: "4px" }}>
            <div className="tg-section-title">Безопасность</div>
            <div className="tg-list-card">
              <div
                className="tg-list-row clickable"
                onClick={() => setShow2faForm((v) => !v)}
              >
                <span className="tg-row-left">
                  <span>🛡</span>
                  <span>Облачный пароль (2FA)</span>
                </span>
                <span className="tg-row-val">{securityInfo.has2fa ? "Вкл. ›" : "Выкл. ›"}</span>
              </div>
              {show2faForm && (
                <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: "8px", background: "rgba(255,255,255,0.02)" }}>
                  {securityInfo.has2fa && (
                    <input
                      type="password"
                      placeholder="Текущий облачный пароль"
                      value={old2faPass}
                      onChange={(e) => setOld2faPass(e.target.value)}
                    />
                  )}
                  <input
                    type="password"
                    placeholder={securityInfo.has2fa ? "Новый пароль (пусто = отключить 2FA)" : "Придумайте облачный пароль"}
                    value={new2faPass}
                    onChange={(e) => setNew2faPass(e.target.value)}
                  />
                  {new2faPass.trim() !== "" && (
                    <>
                      <input
                        placeholder="Подсказка (необязательно)"
                        value={hint2fa}
                        onChange={(e) => setHint2fa(e.target.value)}
                      />
                      {!securityInfo.has2fa && (
                        <input
                          placeholder="Email для восстановления (необязательно)"
                          value={email2fa}
                          onChange={(e) => setEmail2fa(e.target.value)}
                        />
                      )}
                    </>
                  )}
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      className="btn small primary"
                      onClick={async () => {
                        try {
                          await sendTd({
                            "@type": "setPassword",
                            old_password: old2faPass,
                            new_password: new2faPass,
                            new_hint: hint2fa,
                            set_recovery_email_address: !securityInfo.has2fa && Boolean(email2fa.trim()),
                            new_recovery_email_address: email2fa.trim(),
                            "@extra": "2fa:set",
                          });
                          setStatus(new2faPass.trim() ? "Запрос на обновление 2FA отправлен" : "Запрос на отключение 2FA отправлен");
                          setOld2faPass("");
                          setNew2faPass("");
                          setHint2fa("");
                          setEmail2fa("");
                          setShow2faForm(false);
                          setTimeout(() => onLoadPrivacy?.(), 800);
                        } catch (err: any) {
                          setStatus(`Ошибка 2FA: ${err}`);
                        }
                      }}
                    >
                      {securityInfo.has2fa && !new2faPass.trim() ? "Отключить 2FA" : "Сохранить 2FA"}
                    </button>
                    <button className="btn small secondary" onClick={() => setShow2faForm(false)}>
                      Отмена
                    </button>
                  </div>
                </div>
              )}

              <div className="tg-list-row">
                <span className="tg-row-left">
                  <span>⏱</span>
                  <span>Автоудаление сообщений</span>
                </span>
                <select
                  className="tg-row-select"
                  value={String(securityInfo.autoDeleteDays ?? 0)}
                  onChange={(e) => {
                    const days = Number(e.target.value);
                    onChangeAutoDelete?.(days * 86400);
                    setStatus("Таймер автоудаления обновлён");
                  }}
                >
                  <option value="0">Выкл.</option>
                  <option value="1">1 день</option>
                  <option value="7">7 дней</option>
                  <option value="30">30 дней</option>
                </select>
              </div>

              <div
                className="tg-list-row clickable"
                onClick={() => {
                  const next = !showBlockedList;
                  setShowBlockedList(next);
                  if (next) {
                    sendTd({
                      "@type": "getBlockedMessageSenders",
                      block_list: { "@type": "blockListMain" },
                      offset: 0,
                      limit: 50,
                      "@extra": "blocked_list",
                    }).catch(console.error);
                  }
                }}
              >
                <span className="tg-row-left">
                  <span>✋</span>
                  <span>Заблокированные пользователи</span>
                </span>
                <span className="tg-row-val">
                  {securityInfo.blockedCount ? `${securityInfo.blockedCount} ›` : "Нет ›"}
                </span>
              </div>
              {showBlockedList && (
                <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: "6px", background: "rgba(255,255,255,0.02)" }}>
                  {blockedUsers.length === 0 ? (
                    <div className="empty-hint" style={{ padding: "2px 0" }}>Список заблокированных пуст.</div>
                  ) : (
                    blockedUsers.map((bu) => (
                      <div key={bu.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", fontSize: "12px" }}>
                        <span>{bu.name}{bu.username ? ` (@${bu.username})` : ""}</span>
                        <button
                          className="btn small secondary"
                          onClick={() => {
                            onUnblockUser?.(bu.id);
                            setStatus(`Разблокирован: ${bu.name}`);
                          }}
                        >
                          Разблокировать
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              <div
                className="tg-list-row clickable"
                onClick={() => {
                  setTab("sessions");
                  onRefresh();
                }}
              >
                <span className="tg-row-left">
                  <span>💻</span>
                  <span>Активные сеансы</span>
                </span>
                <span className="tg-row-val">{sessions.length} ›</span>
              </div>
            </div>

            <div className="tg-section-title">Конфиденциальность</div>
            <div className="tg-list-card">
              {[
                { key: "userPrivacySettingShowPhoneNumber", label: "Номер телефона" },
                { key: "userPrivacySettingShowStatus", label: "Время захода" },
                { key: "userPrivacySettingShowProfilePhoto", label: "Фотографии профиля" },
                { key: "userPrivacySettingShowLinkInForwardedMessages", label: "Пересылка сообщений" },
                { key: "userPrivacySettingAllowCalls", label: "Звонки" },
                { key: "userPrivacySettingAllowPrivateVoiceAndVideoNoteMessages", label: "Голосовые сообщения" },
                { key: "userPrivacySettingShowBirthdate", label: "День рождения" },
                { key: "userPrivacySettingShowBio", label: "О себе" },
                { key: "userPrivacySettingAllowChatInvites", label: "Приглашения" },
              ].map((item) => (
                <div key={item.key} className="tg-list-row">
                  <span>{item.label}</span>
                  <select
                    className="tg-row-select"
                    value={privacyRules[item.key] || "all"}
                    onChange={(e) => {
                      const val = e.target.value as "all" | "contacts" | "nobody";
                      onChangePrivacy?.(item.key, val);
                      setStatus("Настройка приватности обновлена");
                    }}
                  >
                    <option value="all">Все</option>
                    <option value="contacts">Мои контакты</option>
                    <option value="nobody">Никто</option>
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "messages" && (
          <div className="settings-section">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={prefs.autoDownloadMedia}
                onChange={(e) => onUpdatePrefs({ ...prefs, autoDownloadMedia: e.target.checked })}
              />
              <span>Автозагрузка фото и медиа в чатах</span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={prefs.markReadOnOpen}
                onChange={(e) => onUpdatePrefs({ ...prefs, markReadOnOpen: e.target.checked })}
              />
              <span>Отмечать сообщения прочитанными при открытии чата</span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={prefs.aiAutoReplyPrivate}
                onChange={(e) => onUpdatePrefs({ ...prefs, aiAutoReplyPrivate: e.target.checked })}
              />
              <span>Включить автоответчик ИИ на входящие ЛС (по скриптам)</span>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
