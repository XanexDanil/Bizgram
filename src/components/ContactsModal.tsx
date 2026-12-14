import { useState } from "react";
import type { UserProfileInfo } from "../types";

interface Props {
  contacts: UserProfileInfo[];
  avatarUrls: Record<number, string>;
  statuses: Record<number, string>;
  onSelectUser: (userId: number) => void;
  onRefresh: () => void;
  onClose: () => void;
}

export function ContactsModal({
  contacts,
  avatarUrls,
  statuses,
  onSelectUser,
  onRefresh,
  onClose,
}: Props) {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const filtered = contacts.filter((c) => {
    const full = `${c.first_name} ${c.last_name} ${c.username || ""} ${c.phone_number || ""}`.toLowerCase();
    return !q || full.includes(q);
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="card-head">
          <h3>Контакты ({contacts.length})</h3>
          <div style={{ display: "flex", gap: "6px" }}>
            <button className="btn small secondary" onClick={onRefresh}>
              Обновить
            </button>
            <button className="btn small secondary" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        <input
          placeholder="Поиск контакта по имени, @username или телефону..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />

        <div className="sessions-list" style={{ maxHeight: "360px" }}>
          {filtered.length === 0 ? (
            <div className="empty-hint">Контакты не найдены или ещё загружаются...</div>
          ) : (
            filtered.map((c) => {
              const name = `${c.first_name} ${c.last_name}`.trim() || `User ${c.id}`;
              const av = c.photoFileId ? avatarUrls[c.photoFileId] : undefined;
              const st = statuses[c.id];
              return (
                <button
                  key={c.id}
                  className="session-row"
                  style={{ cursor: "pointer", border: "1px solid var(--border)", textAlign: "left", color: "var(--text)" }}
                  onClick={() => {
                    onSelectUser(c.id);
                    onClose();
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    {av ? (
                      <img src={av} alt="" className="avatar-circle sm" />
                    ) : (
                      <div className="avatar-circle sm placeholder">{name.slice(0, 1).toUpperCase()}</div>
                    )}
                    <div>
                      <div style={{ fontWeight: 500 }}>{name}</div>
                      <div style={{ fontSize: "11px", color: "var(--muted)" }}>
                        {c.username ? `@${c.username}` : ""}
                        {c.phone_number ? ` · +${c.phone_number}` : ""}
                        {st ? ` · ${st}` : ""}
                      </div>
                    </div>
                  </div>
                  <span style={{ fontSize: "12px", color: "var(--accent)" }}>Написать</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
