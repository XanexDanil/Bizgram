import { invoke } from "@tauri-apps/api/core";

export interface LinkVisitStatus {
  found: boolean;
  phone: string;
  link: string;
  visited_at?: string | null;
  clicked_at?: string | null;
  has_visited: boolean;
  has_clicked: boolean;
}

export interface WatchedLinkTask {
  id: string;
  accountId: string;
  chatId: number;
  peerName: string;
  phone: string;
  link: string;
  panelUrl: string;
  loginVal: string;
  passwordVal: string;
  scriptId: string;
  scriptName: string;
  sentText: string;
  startedAt: number;
  hasVisited: boolean;
  hasClicked: boolean;
  visitedAt?: string | null;
  clickedAt?: string | null;
  isManual?: boolean;
}

export type WorkflowStage =
  | "awaiting_phone"
  | "generating_link"
  | "awaiting_final_approval"
  | "sending"
  | "completed"
  | "error";

export interface ActiveLeadTask {
  id: string;
  accountId: string;
  chatId: number;
  peerName: string;
  incomingText: string;
  scriptId: string;
  scriptName: string;
  baseScriptText: string;
  stage: WorkflowStage;
  phoneInput: string;
  generatedLink?: string;
  finalComposedText?: string;
  errorMsg?: string;
  isManualLink?: boolean;
}

export interface InterceptDiagnostic {
  intercept: boolean;
  reason: string;
  matchedPattern?: string;
}

const TARGET_SCRIPT_PATTERNS = [
  "с какой именно поликлиники",
  "с какой поликлиники",
  "какая поликлиника",
  "первое соо",
  "поликлиника",
  "рост и вес",
];

const URL_REGEX = /https?:\/\/[^\s<>"']+/gi;
const PLACEHOLDER_REGEX = /\{\{\s*LINK(_URL)?\s*\}\}/gi;

export class TwoStepLeadWorkflow {
  static isTargetScript(scriptName?: string | null): boolean {
    if (!scriptName) return false;
    const normalized = scriptName.trim().toLowerCase();
    return TARGET_SCRIPT_PATTERNS.some((pattern) => normalized.includes(pattern));
  }

  static hasLinkOrPlaceholder(text?: string | null): boolean {
    if (!text) return false;
    return /\{\{\s*LINK(_URL)?\s*\}\}/i.test(text) || /https?:\/\/[^\s<>"']+/i.test(text);
  }

  static diagnoseIntercept(
    scriptName?: string | null,
    replyText?: string | null,
    incomingText?: string | null
  ): InterceptDiagnostic {
    if (scriptName) {
      const normalized = scriptName.trim().toLowerCase();
      const matched = TARGET_SCRIPT_PATTERNS.find((p) => normalized.includes(p));
      if (matched) {
        return { intercept: true, reason: "script_name_match", matchedPattern: matched };
      }
    }

    if (TwoStepLeadWorkflow.hasLinkOrPlaceholder(replyText)) {
      return { intercept: true, reason: "link_or_placeholder_in_reply" };
    }

    if (incomingText) {
      const inc = incomingText.trim().toLowerCase();
      if (inc.includes("какой поликлиники") || inc.includes("какая поликлиника")) {
        return { intercept: true, reason: "incoming_clinic_question" };
      }
      if (/(рост|р\.?)[\s:\-]*\d{2,3}/i.test(inc) && /(вес|в\.?)[\s:\-]*\d{2,3}/i.test(inc)) {
        return { intercept: true, reason: "incoming_height_weight" };
      }
    }

    return {
      intercept: false,
      reason: "no_match",
    };
  }

  static shouldIntercept(
    scriptName?: string | null,
    replyText?: string | null,
    incomingText?: string | null
  ): boolean {
    const diag = TwoStepLeadWorkflow.diagnoseIntercept(scriptName, replyText, incomingText);
    if (typeof console !== "undefined") {
      console.info("[TwoStepLeadWorkflow.shouldIntercept]", {
        scriptName,
        hasPlaceholder: TwoStepLeadWorkflow.hasLinkOrPlaceholder(replyText),
        diag,
      });
    }
    return diag.intercept;
  }

  static normalizePhone(rawPhone: string): string {
    const trimmed = rawPhone.trim();
    const hasPlus = trimmed.startsWith("+");
    const digits = trimmed.replace(/\D/g, "");
    return hasPlus ? `+${digits}` : digits;
  }

  static isValidPhone(rawPhone: string): boolean {
    const digits = rawPhone.replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15;
  }

  static composeScriptWithLink(scriptText: string, linkUrl: string): string {
    const cleanBase = scriptText.trim();
    const cleanLink = linkUrl.trim();
    if (!cleanLink) return cleanBase;
    if (/\{\{\s*LINK(_URL)?\s*\}\}/i.test(cleanBase)) {
      return cleanBase.replace(PLACEHOLDER_REGEX, cleanLink);
    }
    if (/https?:\/\/[^\s<>"']+/i.test(cleanBase)) {
      return cleanBase.replace(URL_REGEX, cleanLink);
    }
    return cleanBase ? `${cleanBase}\n${cleanLink}` : cleanLink;
  }

  static async generateLinkOnPanel(params: {
    panelUrl: string;
    loginVal: string;
    passwordVal: string;
    phoneNumber: string;
  }): Promise<string> {
    if (!TwoStepLeadWorkflow.isValidPhone(params.phoneNumber)) {
      throw new Error("Введите корректный номер телефона (от 10 до 15 цифр)");
    }
    const normalizedPhone = TwoStepLeadWorkflow.normalizePhone(params.phoneNumber);
    const url = await invoke<string>("automate_panel_create_link", {
      panelUrl: params.panelUrl.trim(),
      loginVal: params.loginVal,
      passwordVal: params.passwordVal,
      phoneNumber: normalizedPhone,
    });
    if (!url || !url.trim()) {
      throw new Error("Веб-панель не вернула сгенерированную ссылку");
    }
    return url.trim();
  }

  static async checkLinkVisitStatus(params: {
    panelUrl: string;
    loginVal: string;
    passwordVal: string;
    targetLink: string;
    targetPhone: string;
  }): Promise<LinkVisitStatus> {
    return invoke<LinkVisitStatus>("check_panel_link_status", {
      panelUrl: params.panelUrl.trim(),
      loginVal: params.loginVal,
      passwordVal: params.passwordVal,
      targetLink: params.targetLink.trim(),
      targetPhone: TwoStepLeadWorkflow.normalizePhone(params.targetPhone),
    });
  }
}
