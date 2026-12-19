export interface ImportedRow {
  phone: string;
  fullName: string;
  username: string;
}

export interface ColumnMapping {
  phoneCol: number;
  labelCol: number;
  handleCol: number;
}

export interface ParseTableResult {
  items: ImportedRow[];
  totalLines: number;
  skippedLines: number;
  duplicatesRemoved: number;
}

export const DEFAULT_COLUMN_MAPPING: ColumnMapping = {
  phoneCol: 0, // Колонка A
  labelCol: 1, // Колонка B
  handleCol: 8, // Колонка I
};

function detectDelimiter(sampleLine: string): string {
  const tabCount = (sampleLine.match(/\t/g) || []).length;
  const semiCount = (sampleLine.match(/;/g) || []).length;
  const commaCount = (sampleLine.match(/,/g) || []).length;

  if (tabCount >= semiCount && tabCount >= commaCount && tabCount > 0) {
    return "\t";
  }
  if (semiCount >= commaCount && semiCount > 0) {
    return ";";
  }
  return ",";
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];

    if (ch === '"') {
      if (inQuotes && next === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  result.push(current.trim());
  return result;
}

export function normalizePhoneValue(raw?: string): string {
  if (!raw) return "";
  const cleaned = raw.trim().replace(/[^\d+]/g, "");
  const digitsOnly = cleaned.replace(/\D/g, "");
  if (digitsOnly.length < 10 || digitsOnly.length > 15) {
    return "";
  }
  if (cleaned.startsWith("+")) {
    return `+${digitsOnly}`;
  }
  if (digitsOnly.length === 11 && digitsOnly.startsWith("8")) {
    return `7${digitsOnly.slice(1)}`;
  }
  return digitsOnly;
}

export function normalizeUsernameValue(raw?: string): string {
  if (!raw) return "";
  const val = raw.trim().replace(/^@+/, "");
  if (
    !val ||
    /\s|,/.test(val) ||
    /^gmt[+-]/i.test(val) ||
    /^utc[+-]/i.test(val) ||
    /^\d+$/.test(val)
  ) {
    return "";
  }
  if (!/^[a-zA-Z0-9_]{4,32}$/.test(val)) {
    return "";
  }
  return `@${val}`;
}

export function normalizeLabelValue(raw?: string): string {
  if (!raw) return "";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned || /^\d+([.,]\d+)?$/.test(cleaned) || /^\?+$/.test(cleaned)) {
    return "";
  }
  return cleaned;
}

function detectPhoneFallback(cells: string[]): string {
  for (const cell of cells) {
    const normalized = normalizePhoneValue(cell);
    if (normalized) return normalized;
  }
  return "";
}

function detectUsernameFallback(cells: string[]): string {
  for (const cell of cells) {
    const normalized = normalizeUsernameValue(cell);
    if (normalized) return normalized;
  }
  return "";
}

function detectLabelFallback(cells: string[], usedValues: Set<string>): string {
  for (const cell of cells) {
    const trimmed = cell.trim();
    if (!trimmed || usedValues.has(trimmed) || /^\?+$/.test(trimmed)) continue;
    if (/^[А-ЯЁA-Z][а-яёa-z-]+(\s+[А-ЯЁA-Z][а-яёa-z-]+){1,2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  return "";
}

export function parseTableRowsWithStats(
  rawInput: string,
  mapping: Partial<ColumnMapping> = {}
): ParseTableResult {
  const cfg: ColumnMapping = {
    ...DEFAULT_COLUMN_MAPPING,
    ...mapping,
  };

  const lines = rawInput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { items: [], totalLines: 0, skippedLines: 0, duplicatesRemoved: 0 };
  }

  const delimiter = detectDelimiter(lines[0]);
  const items: ImportedRow[] = [];
  const seenKeys = new Set<string>();
  let skippedLines = 0;
  let duplicatesRemoved = 0;

  for (const line of lines) {
    const cells = splitDelimitedLine(line, delimiter);

    const rawPhone = cells[cfg.phoneCol];
    const rawLabel = cells[cfg.labelCol];
    const rawHandle = cells[cfg.handleCol];

    const phone = normalizePhoneValue(rawPhone) || detectPhoneFallback(cells);
    const fullName =
      normalizeLabelValue(rawLabel) ||
      detectLabelFallback(cells, new Set([phone]));
    const username =
      normalizeUsernameValue(rawHandle) || detectUsernameFallback(cells);

    if (!phone && !username) {
      skippedLines++;
      continue;
    }

    const dedupKey = `${phone.toLowerCase()}|${username.toLowerCase()}`;
    if (seenKeys.has(dedupKey)) {
      duplicatesRemoved++;
      continue;
    }

    seenKeys.add(dedupKey);
    items.push({
      phone,
      fullName,
      username,
    });
  }

  return {
    items,
    totalLines: lines.length,
    skippedLines,
    duplicatesRemoved,
  };
}

export function parseTableRows(
  rawInput: string,
  mapping: Partial<ColumnMapping> = {}
): ImportedRow[] {
  return parseTableRowsWithStats(rawInput, mapping).items;
}
