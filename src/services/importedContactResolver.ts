export interface ImportedContactRow {
  username: string;
  phone: string;
  fullName: string;
}

export function getImportedContactsForAccount(accountId?: string | null): ImportedContactRow[] {
  if (!accountId) return [];
  try {
    const raw = localStorage.getItem(`bizgram_imported_contacts_${accountId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getAllImportedContactsFallback(excludeAccountId?: string | null): ImportedContactRow[] {
  const out: ImportedContactRow[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith("bizgram_imported_contacts_")) continue;
      if (excludeAccountId && key === `bizgram_imported_contacts_${excludeAccountId}`) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        out.push(...parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return out;
}

function matchInList(
  list: ImportedContactRow[],
  cleanHandle: string,
  cleanName: string
): ImportedContactRow | null {
  if (list.length === 0) return null;

  if (cleanHandle) {
    const byHandle = list.find(
      (row) => (row.username || "").replace(/^@+/, "").trim().toLowerCase() === cleanHandle
    );
    if (byHandle) return byHandle;
  }

  if (cleanName) {
    const byName = list.find(
      (row) => row.fullName && row.fullName.trim().toLowerCase() === cleanName
    );
    if (byName) return byName;

    const byPartial = list.find(
      (row) =>
        row.fullName &&
        (cleanName.includes(row.fullName.trim().toLowerCase()) ||
          row.fullName.trim().toLowerCase().includes(cleanName))
    );
    if (byPartial) return byPartial;
  }

  return null;
}

export function findImportedContact(params: {
  accountId?: string | null;
  username?: string | null;
  displayName?: string | null;
}): ImportedContactRow | null {
  const cleanHandle = (params.username || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
  const cleanName = (params.displayName || "").trim().toLowerCase();

  const direct = matchInList(getImportedContactsForAccount(params.accountId), cleanHandle, cleanName);
  if (direct) return direct;

  return matchInList(getAllImportedContactsFallback(params.accountId), cleanHandle, cleanName);
}

export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return {
    firstName: parts[1] || parts[0],
    lastName: parts.length >= 2 ? parts[0] : "",
  };
}

export function normalizePhoneForPanel(rawPhone?: string | null): string {
  if (!rawPhone) return "";
  const cleaned = rawPhone.replace(/[^\d+]/g, "").trim();
  if (!cleaned) return "";
  if (cleaned.startsWith("+")) return cleaned;
  if (cleaned.length === 11 && cleaned.startsWith("8")) {
    return `+7${cleaned.slice(1)}`;
  }
  return `+${cleaned}`;
}
