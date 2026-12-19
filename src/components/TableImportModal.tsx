import React, { useMemo, useState } from "react";
import {
  DEFAULT_COLUMN_MAPPING,
  ImportedRow,
  parseTableRowsWithStats,
} from "../services/tableColumnImporter";

interface TableImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportRows: (rows: ImportedRow[]) => void;
}

export const TableImportModal: React.FC<TableImportModalProps> = ({
  isOpen,
  onClose,
  onImportRows,
}) => {
  const [rawText, setRawText] = useState("");
  const [phoneCol, setPhoneCol] = useState(DEFAULT_COLUMN_MAPPING.phoneCol);
  const [labelCol, setLabelCol] = useState(DEFAULT_COLUMN_MAPPING.labelCol);
  const [handleCol, setHandleCol] = useState(DEFAULT_COLUMN_MAPPING.handleCol);

  const parsed = useMemo(
    () =>
      parseTableRowsWithStats(rawText, {
        phoneCol,
        labelCol,
        handleCol,
      }),
    [rawText, phoneCol, labelCol, handleCol]
  );

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    setRawText(content);
    e.target.value = "";
  };

  const handleConfirm = () => {
    if (parsed.items.length === 0) return;
    onImportRows(parsed.items);
    onClose();
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.65)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 10000,
        padding: 16,
      }}
    >
      <div
        style={{
          width: "min(780px, 100%)",
          maxHeight: "88vh",
          overflowY: "auto",
          background: "#17212b",
          color: "#f5f5f5",
          border: "1px solid #2b5278",
          borderRadius: 12,
          padding: 18,
          boxShadow: "0 16px 40px rgba(0, 0, 0, 0.6)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 12,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 16 }}>
            Импорт записей из таблицы (телефон, ФИО, username)
          </h3>
          <button
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              color: "#9eb1c4",
              fontSize: 18,
              cursor: "pointer",
            }}
          >
            ✕
          </button>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "center",
            marginBottom: 10,
            fontSize: 13,
          }}
        >
          <label>
            Телефон (индекс):{" "}
            <input
              type="number"
              min={0}
              value={phoneCol}
              onChange={(e) => setPhoneCol(Math.max(0, Number(e.target.value) || 0))}
              style={{ width: 56, padding: "4px 6px", borderRadius: 6, background: "#0e1621", color: "#fff", border: "1px solid #2b5278" }}
            />
          </label>
          <label>
            ФИО (индекс):{" "}
            <input
              type="number"
              min={0}
              value={labelCol}
              onChange={(e) => setLabelCol(Math.max(0, Number(e.target.value) || 0))}
              style={{ width: 56, padding: "4px 6px", borderRadius: 6, background: "#0e1621", color: "#fff", border: "1px solid #2b5278" }}
            />
          </label>
          <label>
            Username (индекс):{" "}
            <input
              type="number"
              min={0}
              value={handleCol}
              onChange={(e) => setHandleCol(Math.max(0, Number(e.target.value) || 0))}
              style={{ width: 56, padding: "4px 6px", borderRadius: 6, background: "#0e1621", color: "#fff", border: "1px solid #2b5278" }}
            />
          </label>

          <label
            style={{
              marginLeft: "auto",
              padding: "6px 10px",
              borderRadius: 8,
              background: "#23303d",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            Загрузить .csv / .txt / .tsv
            <input
              type="file"
              accept=".csv,.txt,.tsv"
              onChange={handleFileChange}
              style={{ display: "none" }}
            />
          </label>
        </div>

        <textarea
          rows={6}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="Вставьте скопированные строки из таблицы (Ctrl+V) или содержимое CSV..."
          style={{
            width: "100%",
            boxSizing: "border-box",
            padding: 10,
            borderRadius: 8,
            border: "1px solid #2b5278",
            background: "#0e1621",
            color: "#fff",
            fontFamily: "monospace",
            fontSize: 12,
            marginBottom: 10,
          }}
        />

        <div style={{ fontSize: 12, color: "#9eb1c4", marginBottom: 10 }}>
          Распознано: <b style={{ color: "#81c784" }}>{parsed.items.length}</b> |
          Пропущено пустых/невалидных: <b>{parsed.skippedLines}</b> |
          Удалено дублей: <b>{parsed.duplicatesRemoved}</b>
        </div>

        {parsed.items.length > 0 && (
          <div
            style={{
              maxHeight: 220,
              overflowY: "auto",
              border: "1px solid #243447",
              borderRadius: 8,
              marginBottom: 14,
            }}
          >
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ background: "#0e1621", textAlign: "left" }}>
                  <th style={{ padding: "8px 10px" }}>Телефон</th>
                  <th style={{ padding: "8px 10px" }}>ФИО</th>
                  <th style={{ padding: "8px 10px" }}>Username</th>
                </tr>
              </thead>
              <tbody>
                {parsed.items.slice(0, 100).map((row, idx) => (
                  <tr key={`${row.phone}_${row.username}_${idx}`} style={{ borderTop: "1px solid #243447" }}>
                    <td style={{ padding: "6px 10px" }}>{row.phone || "—"}</td>
                    <td style={{ padding: "6px 10px" }}>{row.fullName || "—"}</td>
                    <td style={{ padding: "6px 10px" }}>{row.username || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            onClick={onClose}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid #3a4a5c",
              background: "transparent",
              color: "#cfd8dc",
              cursor: "pointer",
            }}
          >
            Отмена
          </button>
          <button
            onClick={handleConfirm}
            disabled={parsed.items.length === 0}
            style={{
              padding: "8px 16px",
              borderRadius: 8,
              border: "none",
              background: parsed.items.length > 0 ? "#2b5278" : "#243447",
              color: "#fff",
              fontWeight: 600,
              cursor: parsed.items.length > 0 ? "pointer" : "not-allowed",
            }}
          >
            Импортировать ({parsed.items.length})
          </button>
        </div>
      </div>
    </div>
  );
};
