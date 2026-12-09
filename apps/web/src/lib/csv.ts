// One CSV writer for every export. A cell is quoted, its quotes doubled, and a cell that a spreadsheet could read as a
// formula (starts with = + - @, a tab or a carriage return, also after spaces) gets an apostrophe in front. Cells hold
// creators' and partners' words, so none is trusted.
export function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
