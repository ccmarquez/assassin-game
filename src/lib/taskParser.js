import * as XLSX from 'xlsx';

const HEADER_RE = /^(tasks?|missions?|challenges?|dares?|description)$/i;

/**
 * Reads tasks from .xlsx/.xls/.ods/.csv or a pipe-delimited text file.
 * Accepted shapes:
 *   - a column with a header named "Task" (other columns ignored)
 *   - one task per row/line
 *   - a single line of tasks separated by pipes: task 1|task 2|task 3
 *   - several columns, no header: the column with the longest text is used
 */
export async function parseTaskFile(file) {
  const name = file.name.toLowerCase();
  let rows;
  if (/\.(xlsx|xlsm|xls|xlsb|ods)$/.test(name)) {
    const wb = XLSX.read(await file.arrayBuffer());
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
  } else {
    const text = (await file.text()).replace(/^﻿/, '');
    if (text.includes('|')) {
      rows = text.split(/\r?\n/).map((line) => line.split('|'));
    } else if (name.endsWith('.csv')) {
      const wb = XLSX.read(text, { type: 'string' });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false, defval: '' });
    } else {
      rows = text.split(/\r?\n/).map((line) => [line]);
    }
  }
  return rowsToTasks(rows);
}

export function rowsToTasks(rawRows) {
  const rows = rawRows
    .map((r) => r.map((c) => String(c ?? '').replace(/\s+/g, ' ').trim()))
    .filter((r) => r.some(Boolean));
  if (!rows.length) return [];

  let tasks;
  const headerCol = rows[0].findIndex((c) => HEADER_RE.test(c));
  if (headerCol >= 0) {
    tasks = rows.slice(1).map((r) => r[headerCol]);
  } else if (rows.length === 1) {
    tasks = rows[0];
  } else if (rows.every((r) => r.filter(Boolean).length <= 1)) {
    tasks = rows.map((r) => r.find(Boolean));
  } else {
    const width = Math.max(...rows.map((r) => r.length));
    let best = 0;
    let bestLen = -1;
    for (let c = 0; c < width; c++) {
      const len = rows.reduce((s, r) => s + (r[c]?.length || 0), 0);
      if (len > bestLen) [best, bestLen] = [c, len];
    }
    tasks = rows.map((r) => r[best]);
  }

  const seen = new Set();
  return tasks
    .map((t) => (t || '').trim())
    .filter((t) => t.length > 1)
    .filter((t) => {
      const k = t.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

export function downloadTemplate() {
  const ws = XLSX.utils.aoa_to_sheet([
    ['Task'],
    ['Make {name} say "I love you"'],
    ['Make {name} hold a plate'],
    ['Make {name} give you a high five'],
  ]);
  ws['!cols'] = [{ wch: 50 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Tasks');
  XLSX.writeFile(wb, 'assassin-tasks-template.xlsx');
}

export function downloadPipeSample() {
  const text = [
    'Task|Notes',
    'Make {name} say "I love you"|classic',
    'Make {name} hold a plate|easy at dinner',
    'Make {name} give you a high five|',
  ].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = 'assassin-tasks-sample.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
