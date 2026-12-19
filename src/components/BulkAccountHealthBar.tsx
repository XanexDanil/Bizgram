import type { AccountSendState } from "../services/accountHealth";

interface Props {
  accounts: string[];
  activeAccount: string;
  countsByAccount: Record<string, number>;
  states: Record<string, AccountSendState>;
  checkingAll: boolean;
  onSelectAccount: (acc: string) => void;
  onToggleEnabled: (acc: string) => void;
  onCheckAccount: (acc: string) => void;
  onCheckAll: () => void;
}

export function BulkAccountHealthBar({
  accounts,
  activeAccount,
  countsByAccount,
  states,
  checkingAll,
  onSelectAccount,
  onToggleEnabled,
  onCheckAccount,
  onCheckAll,
}: Props) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "10px" }}>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "stretch" }}>
        {accounts.map((acc) => {
          const st = states[acc] || { accountId: acc, enabled: true, health: "unknown" as const };
          const isSelected = activeAccount === acc;
          const isBanned = st.health === "banned";
          const isFlood = st.health === "flood" || st.health === "frozen";
          const isDisabled = !st.enabled || isBanned;

          const borderColor = isBanned
            ? "#ef4444"
            : isFlood
            ? "#f59e0b"
            : isSelected
            ? "#3b82f6"
            : "rgba(148,163,184,0.25)";

          const bgColor = isBanned
            ? "rgba(239,68,68,0.14)"
            : isFlood
            ? "rgba(245,158,11,0.12)"
            : isSelected
            ? "rgba(59,130,246,0.22)"
            : "rgba(15,23,42,0.55)";

          const statusLabel = isBanned
            ? "В БАНЕ / НЕ РАБОЧИЙ"
            : st.health === "frozen"
            ? "ЗАМОРОЖЕН"
            : st.health === "flood"
            ? "ЛИМИТ / ФЛУД"
            : st.health === "ok"
            ? "OK"
            : "НЕ ПРОВЕРЕН";

          return (
            <div
              key={acc}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                padding: "6px 8px",
                borderRadius: "8px",
                border: `1px solid ${borderColor}`,
                background: bgColor,
                opacity: isDisabled ? 0.78 : 1,
                minWidth: "126px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                <span
                  style={{
                    fontSize: "10px",
                    fontWeight: 700,
                    letterSpacing: "0.03em",
                    color: isBanned ? "#f87171" : isFlood ? "#fbbf24" : "#94a3b8",
                  }}
                >
                  {statusLabel}
                </span>
                <label
                  title="Участвует ли аккаунт в рассылке"
                  style={{ display: "flex", alignItems: "center", gap: "3px", fontSize: "10px", cursor: "pointer" }}
                >
                  <input
                    type="checkbox"
                    checked={st.enabled && !isBanned}
                    disabled={isBanned}
                    onChange={() => onToggleEnabled(acc)}
                  />
                  <span>Слать</span>
                </label>
              </div>

              <button
                type="button"
                className={`btn small ${isSelected ? "primary" : "secondary"}`}
                onClick={() => onSelectAccount(acc)}
                style={{
                  justifyContent: "space-between",
                  textDecoration: isBanned ? "line-through" : "none",
                }}
              >
                <span>{acc}</span>
                <span>({countsByAccount[acc] ?? 0})</span>
              </button>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
                <button
                  type="button"
                  className="btn small secondary"
                  style={{ padding: "2px 6px", fontSize: "10px" }}
                  onClick={() => onCheckAccount(acc)}
                >
                  Проверить
                </button>
                {st.checkedAt && (
                  <span style={{ fontSize: "10px", color: "var(--muted)" }}>{st.checkedAt}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn small secondary"
          disabled={checkingAll}
          onClick={onCheckAll}
        >
          {checkingAll ? "Проверяю аккаунты..." : "🩺 Проверить все аккаунты на бан"}
        </button>
        <span style={{ fontSize: "11px", color: "var(--muted)" }}>
          Аккаунты в бане подсвечиваются красным, отключаются от рассылки и пропускаются при «Старт (все акки)».
        </span>
      </div>
    </div>
  );
}