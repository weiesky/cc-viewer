// The text endpoint caps bytes. Separately bound the number of allocations
// for inputs consisting mostly of commas or newlines. Never show a partial table.
const MAX_COLUMNS = 512;
const MAX_ROWS = 200_000;
const MAX_FIELDS = 1_000_000;

// Keep the source intact for the editor. Only delimiters outside quoted fields
// end a field or record, including when a quoted field spans physical lines.
export function parseCsv(text) {
  const rows = [];
  let row = [], columns = 0, fields = 0;
  let start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (start === text.length) return { header: [], rows };

  for (let i = start; i <= text.length; i++) {
    const quoted = text[start] === '"';
    if (i === start && quoted) {
      do {
        i = text.indexOf('"', i + 1);
        if (i < 0) return null;
        i++;
      } while (text[i] === '"');
      if (i < text.length && !',\r\n'.includes(text[i])) return null;
    }
    const delimiter = text[i];
    if (i < text.length && delimiter !== ',' && delimiter !== '\r' && delimiter !== '\n') continue;
    if (row.length >= MAX_COLUMNS || ++fields > MAX_FIELDS) return null;
    row.push(quoted ? text.slice(start + 1, i - 1).replaceAll('""', '"') : text.slice(start, i));
    if (delimiter !== ',') {
      if (rows.length > MAX_ROWS) return null;
      columns = Math.max(columns, row.length);
      rows.push(row);
      row = [];
      if (delimiter === '\r' && text[i + 1] === '\n') i++;
      if (i + 1 >= text.length) break;
    }
    start = i + 1;
  }

  const header = rows.shift();
  while (header.length < columns) header.push('');
  return { header, rows };
}

// Search and diff links use 1-based source lines. A record can span several
// lines, including the header (index -1). Only scan when following a link.
export function csvRowForLine(table, line) {
  if (!table?.header.length || !Number.isInteger(line) || line < 1) return null;
  const newline = /\r\n?|\n/g;
  let sourceLine = 1;
  for (let index = -1; index < table.rows.length; index++) {
    if (line === sourceLine) return index;
    const row = index === -1 ? table.header : table.rows[index];
    for (const field of row) {
      while (newline.test(field)) {
        if (++sourceLine === line) return index;
      }
    }
    sourceLine++;
  }
  return table.rows.length - 1;
}
