import { useEffect, useState } from "react";
import type { AccountInfo, ProxyConfig } from "../types";
import { type Lang, tr } from "../i18n";

const FALLBACK_API_ID = "38891385";
const FALLBACK_API_HASH = "daf0e65d54dd226ca8159a43d9400c28";

interface Props {
  accounts: AccountInfo[];
  activeAccountId: string | null;
  proxyConfigs?: Record<string, ProxyConfig>;
  connectionStates?: Record<string, string>;
  ipGeoByAccount?: Record<string, { ip: string; country: string; country_code: string }>;
  onSelect: (accountId: string) => void;
  onAddAccount: (
    accountId: string,
    apiId: number,
    apiHash: string,
    proxy: ProxyConfig,
    phoneNumber?: string
  ) => Promise<void>;
  onOpenAccountSettings: (accountId: string) => void;
  onOpenBotStudio: () => void;
  openAddTrigger?: number;
  lang?: Lang;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

function formatProxyStatus(
  acc: AccountInfo,
  cfg?: ProxyConfig,
  connState?: string,
  geo?: { ip: string; country: string; country_code: string },
  hideIp?: boolean
): { dot: string; label: string; title: string } {
  const isDirect = !acc.proxy_port || acc.proxy_port === 0 || cfg?.mode === "direct";
  const ipText = geo?.ip || (cfg?.server ? cfg.server : "");
  const maskedIp = hideIp ? "•••.•••.•••.•••" : ipText;
  const countryLabel = geo?.country_code || geo?.country || "";

  if (isDirect) {
    const ready = connState === "connectionStateReady" || acc.auth_state === "authorizationStateReady";
    const directLabel = [
      countryLabel || "Direct",
      maskedIp ? maskedIp : "Без прокси",
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      dot: ready ? "#94a3b8" : "#facc15",
      label: directLabel,
      title: `Без прокси${geo?.country ? ` | ${geo.country}` : ""}${!hideIp && ipText ? ` | IP: ${ipText}` : ""}`,
    };
  }

  const proto = cfg?.mode === "http" ? "HTTP" : "SOCKS5";
  const target =
    cfg?.server && cfg?.server_port
      ? `${hideIp ? "•••.•••.•••.•••" : cfg.server}:${cfg.server_port}`
      : `127.0.0.1:${acc.proxy_port}`;

  let dot = "#facc15";
  let suffix = "";
  if (connState === "connectionStateReady" || (!connState && acc.auth_state === "authorizationStateReady")) {
    dot = "#4ade80";
  } else if (connState === "connectionStateWaitingForNetwork") {
    dot = "#f87171";
    suffix = " (нет сети)";
  } else if (connState === "connectionStateConnectingToProxy" || connState === "connectionStateConnecting") {
    dot = "#facc15";
    suffix = " (подкл...)";
  }

  const displayTarget = maskedIp || target;
  const label = countryLabel
    ? `${countryLabel} · ${displayTarget}${suffix}`
    : `${proto} → ${displayTarget}${suffix}`;

  return {
    dot,
    label,
    title: `Прокси ${proto}${geo?.country ? ` | Страна: ${geo.country}` : ""}${!hideIp && ipText ? ` | IP: ${ipText}` : ""} (порт :${acc.proxy_port})`,
  };
}

export function AccountSwitcher({
  accounts,
  activeAccountId,
  proxyConfigs = {},
  connectionStates = {},
  ipGeoByAccount = {},
  onSelect,
  onAddAccount,
  onOpenAccountSettings,
  onOpenBotStudio,
  openAddTrigger = 0,
  lang = "ru",
  collapsed = false,
  onToggleCollapse,
}: Props) {
  const [modalOpen, setModalOpen] = useState(false);
  const [loginMode, setLoginMode] = useState<"phone" | "api">("phone");
  const [useProxy, setUseProxy] = useState(true);
  const [accountId, setAccountId] = useState("acc_1");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [apiId, setApiId] = useState(() => localStorage.getItem("tg_api_id") || FALLBACK_API_ID);
  const [apiHash, setApiHash] = useState(() => localStorage.getItem("tg_api_hash") || FALLBACK_API_HASH);
  const [proxyMode, setProxyMode] = useState<"socks" | "http">("socks");
  const [localPort, setLocalPort] = useState("10801");
  const [quickProxy, setQuickProxy] = useState("");
  const [server, setServer] = useState("");
  const [serverPort, setServerPort] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [hideIp, setHideIp] = useState(() => localStorage.getItem("tg_hide_proxy_ip") === "1");

  const handleQuickProxyChange = (val: string) => {
    setQuickProxy(val);
    const parts = val.trim().split(":");
    if (parts.length >= 2) {
      setServer(parts[0].trim());
      setServerPort(parts[1].trim());
    }
    if (parts.length >= 4) {
      setUsername(parts[2].trim());
      setPassword(parts.slice(3).join(":").trim());
    }
  };

  useEffect(() => {
    if (openAddTrigger > 0) {
      openModal();
    }
  }, [openAddTrigger]);

  const openModal = () => {
    setAccountId(`acc_${accounts.length + 1}`);
    setLocalPort(String(10801 + accounts.length));
    setPhoneNumber("");
    setError("");
    setModalOpen(true);
  };

  const submit = async () => {
    setError("");
    const effectiveApiId = (loginMode === "phone" ? (localStorage.getItem("tg_api_id") || FALLBACK_API_ID) : apiId).trim();
    const effectiveApiHash = (loginMode === "phone" ? (localStorage.getItem("tg_api_hash") || FALLBACK_API_HASH) : apiHash).trim();

    if (loginMode === "phone" && !phoneNumber.trim()) {
      setError("Введите номер телефона (+7... или +380...).");
      return;
    }
    if (!effectiveApiId || !effectiveApiHash) {
      setError("Укажите API ID и API Hash.");
      return;
    }

    try {
      localStorage.setItem("tg_api_id", effectiveApiId);
      localStorage.setItem("tg_api_hash", effectiveApiHash);

      const proxyPayload: ProxyConfig = useProxy
        ? {
            local_port: Number(localPort),
            mode: proxyMode,
            server: server.trim() || undefined,
            server_port: serverPort ? Number(serverPort) : undefined,
            username: username.trim() || undefined,
            password: password.trim() || undefined,
          }
        : { local_port: 0, mode: "direct" };

      await onAddAccount(
        accountId.trim(),
        Number(effectiveApiId),
        effectiveApiHash,
        proxyPayload,
        loginMode === "phone" ? phoneNumber.trim() : undefined
      );
      setModalOpen(false);
    } catch (e: any) {
      setError(String(e));
    }
  };

  return (
    <aside className="account-rail">
      <div className="rail-title" style={{ display: "flex", alignItems: "center", justifyContent: collapsed ? "center" : "space-between", gap: "6px", padding: collapsed ? "12px 6px" : "14px" }}>
        {!collapsed && <span>{tr(lang, "accountsTitle")}</span>}
        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
          {!collapsed && (
            <button
              className="icon-btn"
              style={{ fontSize: "14px", padding: "2px 6px" }}
              title={hideIp ? "Показать IP-адрес" : "Скрыть IP-адрес"}
              onClick={() => {
                const next = !hideIp;
                setHideIp(next);
                localStorage.setItem("tg_hide_proxy_ip", next ? "1" : "0");
              }}
            >
              {hideIp ? "🙈" : "👁"}
            </button>
          )}
          {onToggleCollapse && (
            <button
              className="icon-btn"
              style={{ fontSize: "14px", padding: "2px 6px" }}
              title={collapsed ? "Развернуть панель аккаунтов" : "Свернуть панель аккаунтов"}
              onClick={onToggleCollapse}
            >
              {collapsed ? "»" : "«"}
            </button>
          )}
        </div>
      </div>

      <div className="account-list">
        {[...accounts].sort((a, b) => a.account_id.localeCompare(b.account_id, undefined, { numeric: true, sensitivity: "base" })).map((acc) => {
          const ps = formatProxyStatus(acc, proxyConfigs[acc.account_id], connectionStates[acc.account_id], ipGeoByAccount[acc.account_id], hideIp);
          return (
          <div
            key={acc.account_id}
            className={`account-pill-row ${acc.account_id === activeAccountId ? "active" : ""}`}
          >
            <button
              className="account-pill-main"
              onClick={() => onSelect(acc.account_id)}
              title={`${acc.account_id} | Auth: ${acc.auth_state} | ${ps.title}`}
              style={collapsed ? { alignItems: "center", padding: "6px 2px" } : undefined}
            >
              <span className="acc-name" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", width: "100%", textAlign: collapsed ? "center" : "left", fontSize: collapsed ? "11px" : undefined }}>
                {collapsed ? acc.account_id.replace(/^acc_?/i, "#") || acc.account_id.slice(0, 2) : acc.account_id}
              </span>
              {!collapsed ? (
                <span className="acc-meta" style={{ display: "flex", alignItems: "center", gap: "5px", minWidth: 0, width: "100%", fontSize: "11px" }}>
                  <span
                    style={{
                      width: "7px",
                      height: "7px",
                      borderRadius: "50%",
                      backgroundColor: ps.dot,
                      display: "inline-block",
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {ps.label}
                  </span>
                </span>
              ) : (
                <span
                  style={{
                    width: "7px",
                    height: "7px",
                    borderRadius: "50%",
                    backgroundColor: ps.dot,
                    display: "inline-block",
                    marginTop: "2px",
                  }}
                />
              )}
            </button>
            {!collapsed && <button
              className="icon-btn"
              title="Настройки аккаунта, сессии, прокси"
              onClick={() => {
                onSelect(acc.account_id);
                onOpenAccountSettings(acc.account_id);
              }}
            >
              ⚙
            </button>}
          </div>
          );
        })}
      </div>

      <div className="rail-footer" style={collapsed ? { padding: "6px" } : undefined}>
        <button
          className="btn primary"
          title={tr(lang, "addAccount")}
          style={collapsed ? { padding: "8px 0", fontSize: "16px" } : undefined}
          onClick={openModal}
        >
          {collapsed ? "+" : tr(lang, "addAccount")}
        </button>
        <button
          className="btn secondary"
          title={tr(lang, "botStudio")}
          style={collapsed ? { padding: "8px 0", fontSize: "15px" } : undefined}
          onClick={onOpenBotStudio}
        >
          {collapsed ? "🤖" : tr(lang, "botStudio")}
        </button>
      </div>

      {modalOpen && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Подключить аккаунт</h3>

            <div className="tab-row">
              <button
                className={`tab-btn ${loginMode === "phone" ? "active" : ""}`}
                onClick={() => setLoginMode("phone")}
              >
                По номеру
              </button>
              <button
                className={`tab-btn ${loginMode === "api" ? "active" : ""}`}
                onClick={() => setLoginMode("api")}
              >
                По API ID / Hash
              </button>
            </div>

            <label>
              ID профиля
              <input value={accountId} onChange={(e) => setAccountId(e.target.value)} />
            </label>

            {loginMode === "phone" ? (
              <label>
                Номер телефона
                <input
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+79001234567 или +380..."
                />
              </label>
            ) : (
              <>
                <label>
                  API ID (my.telegram.org)
                  <input value={apiId} onChange={(e) => setApiId(e.target.value)} placeholder="123456" />
                </label>
                <label>
                  API Hash
                  <input value={apiHash} onChange={(e) => setApiHash(e.target.value)} />
                </label>
              </>
            )}

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={useProxy}
                onChange={(e) => setUseProxy(e.target.checked)}
              />
              <span>Заходить через прокси (sing-box)</span>
            </label>

            {useProxy && (
              <>
                <label>
                  Тип прокси
                  <select
                    value={proxyMode}
                    onChange={(e) => setProxyMode(e.target.value as "socks" | "http")}
                  >
                    <option value="socks">SOCKS5</option>
                    <option value="http">HTTP</option>
                  </select>
                </label>
                <label>
                  Быстрая вставка (ip:port:user:pass)
                  <input
                    value={quickProxy}
                    onChange={(e) => handleQuickProxyChange(e.target.value)}
                    placeholder="194.156.95.12:63047:login:pass"
                  />
                </label>
                <label>
                  Локальный порт sing-box
                  <input value={localPort} onChange={(e) => setLocalPort(e.target.value)} />
                </label>
                <label>
                  Сервер и порт внешнего прокси
                  <div style={{ display: "flex", gap: "6px" }}>
                    <input
                      value={server}
                      onChange={(e) => setServer(e.target.value)}
                      placeholder="194.156.95.12"
                    />
                    <input
                      style={{ width: "100px" }}
                      value={serverPort}
                      onChange={(e) => setServerPort(e.target.value)}
                      placeholder="63047"
                    />
                  </div>
                </label>
                <label>
                  Логин и пароль прокси
                  <div style={{ display: "flex", gap: "6px" }}>
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Логин"
                    />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Пароль"
                    />
                  </div>
                </label>
              </>
            )}

            {error && <div className="error-text">{error}</div>}
            <div className="modal-actions">
              <button className="btn secondary" onClick={() => setModalOpen(false)}>
                Отмена
              </button>
              <button className="btn primary" onClick={submit}>
                Запустить
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
