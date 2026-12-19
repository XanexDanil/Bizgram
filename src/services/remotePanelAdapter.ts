export interface RemotePanelConfig {
  baseUrl: string;
  loginPath?: string;
  createLinkPath?: string;
  username: string;
  password: string;
}

export interface RemoteLinkResult {
  url: string;
  code?: string;
  phoneNumber: string;
  rawResponse?: unknown;
}

export class RemotePanelAdapter {
  private config: RemotePanelConfig;
  private authToken: string | null = null;

  constructor(config: RemotePanelConfig) {
    this.config = {
      ...config,
      baseUrl: config.baseUrl.replace(/\/+$/, ""),
      loginPath: config.loginPath || "/api/login",
      createLinkPath: config.createLinkPath || "/api/links",
    };
  }

  async authenticate(): Promise<boolean> {
    const loginUrl = `${this.config.baseUrl}${this.config.loginPath}`;
    const resp = await fetch(loginUrl, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        login: this.config.username,
        username: this.config.username,
        password: this.config.password,
      }),
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => resp.statusText);
      throw new Error(`Ошибка авторизации панели (${resp.status}): ${text}`);
    }

    const contentType = resp.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await resp.json().catch(() => ({}));
      if (data?.token) {
        this.authToken = String(data.token);
      }
    }
    return true;
  }

  async createLinkByPhone(phoneNumber: string, fio = "Клиент"): Promise<RemoteLinkResult> {
    const cleanPhone = phoneNumber.trim();
    if (!cleanPhone) {
      throw new Error("Не указан номер телефона для создания ссылки");
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.authToken) {
      headers["Authorization"] = `Bearer ${this.authToken}`;
    }

    const endpoint = `${this.config.baseUrl}${this.config.createLinkPath}`;
    const resp = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({
        fio,
        phone: cleanPhone,
      }),
    });

    if (resp.status === 401) {
      await this.authenticate();
      return this.createLinkByPhone(cleanPhone, fio);
    }

    if (!resp.ok) {
      const text = await resp.text().catch(() => resp.statusText);
      throw new Error(`Ошибка создания ссылки (${resp.status}): ${text}`);
    }

    const data = await resp.json();
    const url =
      data?.url ||
      data?.link ||
      (data?.code ? `${this.config.baseUrl}/l/${data.code}` : "");

    if (!url) {
      throw new Error("Панель не вернула URL в JSON-ответе");
    }

    return {
      url: String(url),
      code: data?.code ? String(data.code) : undefined,
      phoneNumber: cleanPhone,
      rawResponse: data,
    };
  }
}
