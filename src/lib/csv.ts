// CSV for spreadsheet downloads (Lab results #163, Exit Ticket report #198):
// a UTF-8 BOM so Excel reads the Thai, CRLF rows, quoted fields, and a leading
// `'` on a field Excel would run as a formula (CSV injection).

/**
 * A CSV field: a text starting like a formula (= + - @, tab, CR) gets a leading
 * apostrophe so a spreadsheet shows it rather than runs it (names and answers
 * are typed by people; a plain number is left alone); quoted when it holds a
 * comma, quote or line break.
 */
export function csvField(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Rows of fields → the CSV text, BOM first. */
export const csvText = (rows: string[][]): string =>
  "﻿" + rows.map((cols) => cols.map(csvField).join(",")).join("\r\n") + "\r\n"
