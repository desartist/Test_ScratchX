// Minimal CSV serializer — no external dependency needed for the report
// exports (admin/reports). Handles comma/quote/newline escaping per RFC 4180.

function escapeCell(value) {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Text typed by users (shop names, notes) that starts with = + - @ would run as a
  // formula when the CSV is opened in a spreadsheet. Prefix it so it stays text.
  // Numbers are left alone, so -5 still exports as -5.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(rows, columns) {
  const header = columns.map((c) => escapeCell(c.label)).join(",");
  const lines = rows.map((row) => columns.map((c) => escapeCell(c.value(row))).join(","));
  return [header, ...lines].join("\n");
}

export function csvResponse(csv, filename) {
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
