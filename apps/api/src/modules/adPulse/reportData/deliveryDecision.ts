// The message of a report as it is saved with the run. reportMessages builds and renders it.

export type StoredDeliveryDecisionSection = {
  heading: string;
  lines: string[];
  listItems?: string[];
  table?: StoredDeliveryDecisionTable;
};

export type StoredDeliveryDecisionTableCell = {
  value: string;
  badge?: string;
  tone?: 'positive' | 'negative' | 'neutral';
};

export type StoredDeliveryDecisionTable = {
  headers: string[];
  rows: StoredDeliveryDecisionTableCell[][];
};

export type StoredDeliveryDecisionPayload = {
  version: 1;
  header: string;
  sections: StoredDeliveryDecisionSection[];
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function parseStoredDecisionTable(value: unknown): StoredDeliveryDecisionTable | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as { headers?: unknown; rows?: unknown };
  if (!isStringArray(record.headers) || !Array.isArray(record.rows)) {
    return null;
  }

  const rows: StoredDeliveryDecisionTableCell[][] = [];
  for (const row of record.rows) {
    if (!Array.isArray(row)) {
      return null;
    }

    const cells: StoredDeliveryDecisionTableCell[] = [];
    for (const cellValue of row) {
      if (!cellValue || typeof cellValue !== 'object') {
        return null;
      }

      const cell = cellValue as { value?: unknown; badge?: unknown; tone?: unknown };
      if (typeof cell.value !== 'string') {
        return null;
      }

      if (cell.badge !== undefined && typeof cell.badge !== 'string') {
        return null;
      }

      if (cell.tone !== undefined && cell.tone !== 'positive' && cell.tone !== 'negative' && cell.tone !== 'neutral') {
        return null;
      }

      cells.push({
        value: cell.value,
        ...(cell.badge ? { badge: cell.badge } : {}),
        ...(cell.tone ? { tone: cell.tone } : {}),
      });
    }

    rows.push(cells);
  }

  return {
    headers: [...record.headers],
    rows,
  };
}

export function parseStoredDeliveryDecisionPayload(value: unknown): StoredDeliveryDecisionPayload | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as {
    version?: unknown;
    header?: unknown;
    sections?: unknown;
  };

  if (record.version !== 1 || typeof record.header !== 'string' || !Array.isArray(record.sections)) {
    return null;
  }

  const sections: StoredDeliveryDecisionSection[] = [];

  for (const sectionValue of record.sections) {
    if (!sectionValue || typeof sectionValue !== 'object') {
      return null;
    }

    const section = sectionValue as {
      heading?: unknown;
      lines?: unknown;
      listItems?: unknown;
      table?: unknown;
    };

    if (typeof section.heading !== 'string' || !isStringArray(section.lines)) {
      return null;
    }

    if (section.listItems !== undefined && !isStringArray(section.listItems)) {
      return null;
    }

    const table = section.table !== undefined ? parseStoredDecisionTable(section.table) : null;
    if (section.table !== undefined && !table) {
      return null;
    }

    sections.push({
      heading: section.heading,
      lines: [...section.lines],
      ...(section.listItems && section.listItems.length > 0 ? { listItems: [...section.listItems] } : {}),
      ...(table ? { table } : {}),
    });
  }

  return {
    version: 1,
    header: record.header,
    sections,
  };
}
