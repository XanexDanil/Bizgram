export type PanelFillMode = "phone" | "fio" | "both";

export interface PanelPortConfig {
  url: string;
  port?: string;
  login: string;
  password: string;
  fillMode?: PanelFillMode;
  fioFieldHint?: string;
  phoneFieldHint?: string;
  sessionHint?: string;
  compactMode?: boolean;
}

export interface CompactVisitStatus {
  link: string;
  phone: string;
  fio: string;
  visited: boolean;
  clicked: boolean;
  rawLine: string;
  checkedAt: string;
}

/**
 * Normalizes panel URL with optional port (for Python web apps running on a specific port).
 */
export function buildPanelFullUrl(baseUrl: string, port?: string): string {
  const cleanUrl = (baseUrl || "").trim().replace(/\/+$/, "");
  const cleanPort = (port || "").trim().replace(/^:/, "");
  if (!cleanUrl) return "";
  if (!cleanPort) return cleanUrl;
  try {
    const parsed = new URL(cleanUrl.startsWith("http") ? cleanUrl : `http://${cleanUrl}`);
    parsed.port = cleanPort;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return cleanUrl;
  }
}

/**
 * Builds a minimal, low-token prompt instruction for the AI agent.
 * Only includes fields required by fillMode ("phone", "fio", or "both").
 */
export function buildCompactPanelInstruction(cfg: PanelPortConfig): string {
  const fullUrl = buildPanelFullUrl(cfg.url, cfg.port);
  const mode: PanelFillMode = cfg.fillMode || "phone";
  const fillStep =
    mode === "fio"
      ? "fill_fio"
      : mode === "both"
      ? "fill_phone+fio"
      : "fill_phone";

  const parts: string[] = [
    `URL:${fullUrl}`,
    cfg.port?.trim() ? `PORT:${cfg.port.trim()}` : "",
    cfg.login.trim() ? `LOGIN:${cfg.login.trim()}` : "",
    cfg.password.trim() ? `PASS:${cfg.password.trim()}` : "",
    `FILL:${mode}`,
    (mode === "phone" || mode === "both") && cfg.phoneFieldHint?.trim()
      ? `PHONE_FIELD:${cfg.phoneFieldHint.trim()}`
      : "",
    (mode === "fio" || mode === "both") && cfg.fioFieldHint?.trim()
      ? `FIO_FIELD:${cfg.fioFieldHint.trim()}`
      : "",
    "MODE:COMPACT",
    `FLOW:1)login 2)${fillStep} 3)make_link 4)send_with_script 5)detect_visit`,
  ].filter(Boolean);
  return parts.join(" | ");
}

/**
 * Compresses table/HTML text from the panel before sending anything to the AI API.
 * Keeps only matching rows (phone / link / fio) and truncates noise to cut token usage by 80-95%.
 */
export function compressPanelSnapshotForAi(
  rawText: string,
  phone?: string,
  link?: string,
  fio?: string,
  maxChars = 400
): string {
  const lines = (rawText || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const phoneDigits = (phone || "").replace(/\D+/g, "").slice(-9);
  const linkClean = (link || "").trim();
  const fioLower = (fio || "").trim().toLowerCase();

  const matched = lines.filter((line) => {
    const low = line.toLowerCase();
    const digits = line.replace(/\D+/g, "");
    if (linkClean && line.includes(linkClean)) return true;
    if (phoneDigits && digits.includes(phoneDigits)) return true;
    if (fioLower && fioLower.length >= 3 && low.includes(fioLower)) return true;
    return false;
  });

  const payload = (matched.length > 0 ? matched : lines.slice(-6)).join("\n");
  return payload.slice(0, maxChars);
}

/**
 * Local zero-token parser for detecting link visit / button click in panel text.
 * Only escalate to AI if status is ambiguous.
 */
export function detectVisitZeroToken(
  rawText: string,
  params: { phone?: string; link?: string; fio?: string }
): CompactVisitStatus | null {
  const compact = compressPanelSnapshotForAi(rawText, params.phone, params.link, params.fio, 600);
  if (!compact) return null;
  const low = compact.toLowerCase();

  const visited = /переход|перешел|перешёл|opened|visited|клик|click|\bда\b|\byes\b|✅/.test(low);
  const clicked = /нажал|кнопк|button|confirm|submit|оплат|заявк/.test(low);

  return {
    link: params.link || "",
    phone: params.phone || "",
    fio: params.fio || "",
    visited,
    clicked,
    rawLine: compact.split("\n")[0] || "",
    checkedAt: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
  };
}
