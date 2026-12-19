export type SkipReason =
  | "missing_config"
  | "condition_not_met"
  | "invalid_input"
  | "already_processed";

export type BranchDecision =
  | { run: true; reason: "matched_rule" }
  | { run: false; reason: SkipReason; detail?: string };

export interface BranchContext {
  accountId: string | null;
  alreadyHandled: boolean;
  hasValidInput: boolean;
  matchesCondition: boolean;
}

export function evaluateBranch(ctx: BranchContext): BranchDecision {
  if (!ctx.accountId) {
    return { run: false, reason: "missing_config", detail: "accountId is empty" };
  }
  if (ctx.alreadyHandled) {
    return { run: false, reason: "already_processed" };
  }
  if (!ctx.hasValidInput) {
    return { run: false, reason: "invalid_input" };
  }
  if (!ctx.matchesCondition) {
    return { run: false, reason: "condition_not_met" };
  }
  return { run: true, reason: "matched_rule" };
}

export async function runWithDiagnostics(
  label: string,
  ctx: BranchContext,
  action: () => Promise<void>,
  onError?: (message: string) => void
): Promise<BranchDecision> {
  const decision = evaluateBranch(ctx);
  if (!decision.run) {
    console.info(`[${label}] branch skipped:`, {
      accountId: ctx.accountId,
      reason: decision.reason,
      detail: decision.detail,
    });
    return decision;
  }

  try {
    await action();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[${label}] branch failed:`, { accountId: ctx.accountId, err });
    onError?.(message);
  }
  return decision;
}
