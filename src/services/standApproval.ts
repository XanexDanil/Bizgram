export interface PreparedLinkApproval {
  approvalId: string;
  accountId: string;
  chatId: number;
  peerName: string;
  phoneNumber: string;
  scriptName: string;
  generatedUrl: string;
  composedText: string;
  status: "pending" | "approved" | "rejected" | "sent";
  createdAt: string;
}

export interface ApprovedDispatchPayload {
  approvalId: string;
  decision: "approved" | "rejected";
  editedText?: string;
  operatorNote?: string;
}

export class StandApprovalService {
  private baseUrl: string;

  constructor(baseUrl = "http://localhost:3000") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async prepareApproval(payload: {
    accountId: string;
    chatId: number;
    peerName: string;
    phoneNumber: string;
    scriptName: string;
    generatedUrl: string;
    composedText: string;
  }): Promise<PreparedLinkApproval> {
    const resp = await fetch(`${this.baseUrl}/api/v1/links/prepare-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => resp.statusText);
      throw new Error(`Ошибка prepare-approval (${resp.status}): ${errText}`);
    }
    return (await resp.json()) as PreparedLinkApproval;
  }

  async submitDecision(payload: ApprovedDispatchPayload): Promise<PreparedLinkApproval> {
    const resp = await fetch(
      `${this.baseUrl}/api/v1/links/approval/${encodeURIComponent(payload.approvalId)}/decision`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: payload.decision,
          editedText: payload.editedText,
          operatorNote: payload.operatorNote,
        }),
      }
    );
    if (!resp.ok) {
      const errText = await resp.text().catch(() => resp.statusText);
      throw new Error(`Ошибка decision (${resp.status}): ${errText}`);
    }
    return (await resp.json()) as PreparedLinkApproval;
  }

  async markSent(approvalId: string, sentText: string): Promise<PreparedLinkApproval> {
    const resp = await fetch(
      `${this.baseUrl}/api/v1/links/approval/${encodeURIComponent(approvalId)}/sent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sentText }),
      }
    );
    if (!resp.ok) {
      const errText = await resp.text().catch(() => resp.statusText);
      throw new Error(`Ошибка markSent (${resp.status}): ${errText}`);
    }
    return (await resp.json()) as PreparedLinkApproval;
  }
}
