"use client";

// Printable monthly commission statement for a Distributor or Super Distributor
// (docs/super-distributor.md, P1 step 7). Outside the dashboard layout so it prints cleanly;
// "Print / save as PDF" uses the browser's print dialog.
import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";

const inr = (n) => `${n < 0 ? "−" : ""}₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n || 0))}`;
const monthName = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const ROLE = { Distributor: "Distributor", Super_Distributor: "Super Distributor" };
const cell = { padding: "6px 8px", borderBottom: "1px solid #e2e8f0", fontSize: 12, textAlign: "left" };
const num = { ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" };

function Statement() {
  const month = useSearchParams().get("month") || "";
  const { data, error } = useQuery({
    queryKey: ["statement", month],
    queryFn: async () => {
      const res = await fetch(`/api/earnings/statement?month=${encodeURIComponent(month)}`, { credentials: "include" });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Could not load the statement");
      return json.data;
    },
  });
  if (error) return <p style={{ padding: 32, fontFamily: "system-ui" }}>{error.message}</p>;
  if (!data) return <p style={{ padding: 32, fontFamily: "system-ui" }}>Loading…</p>;
  const t = data.totals;
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: 32, fontFamily: "system-ui, sans-serif", color: "#0f172a" }}>
      <style>{"@media print { .no-print { display: none !important } main { padding: 0 !important } }"}</style>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 20 }}>ScratchX</div>
          <h1 style={{ fontSize: 22, margin: "8px 0 4px" }}>Commission statement · {monthName(data.month)}</h1>
          <div style={{ color: "#475569", fontSize: 14 }}>
            {data.earner.name} ({ROLE[data.earner.role] || data.earner.role}) · {data.earner.email}
          </div>
        </div>
        <button className="no-print" type="button" onClick={() => window.print()} style={{ padding: "10px 16px", borderRadius: 8, border: 0, background: "#0f172a", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
          Print / save as PDF
        </button>
      </div>

      <table style={{ marginTop: 24, borderCollapse: "collapse" }}>
        <tbody>
          {[
            ["Earned this month", t.earned],
            ["Corrections (refunds, adjustments)", t.corrections],
            ["Net", t.net],
            ["of which pending ScratchX approval", t.pending],
            ["of which approved, awaiting payout", t.approved],
            ["of which paid", t.paid],
          ].map(([label, value], i) => (
            <tr key={label}>
              <td style={{ ...cell, fontWeight: i === 2 ? 700 : 400, paddingLeft: i > 2 ? 24 : 8 }}>{label}</td>
              <td style={{ ...num, fontWeight: i === 2 ? 700 : 400 }}>{inr(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 style={{ fontSize: 16, marginTop: 28 }}>Lines</h2>
      {data.lines.length === 0 ? (
        <p style={{ color: "#64748b" }}>No commission this month.</p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              {["Date", "Type", "Retailer", "From distributor", "Plan", "Before GST", "Rate", "Earning", "Status"].map((h) => (
                <th key={h} style={{ ...cell, fontWeight: 700, color: "#475569", textAlign: ["Before GST", "Rate", "Earning"].includes(h) ? "right" : "left" }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l) => (
              <tr key={l._id}>
                <td style={cell}>{new Date(l.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}</td>
                <td style={cell}>
                  {l.kindLabel}
                  {l.basis === "licence_list_price" ? " (licence)" : ""}
                </td>
                <td style={cell}>{l.retailer}</td>
                <td style={cell}>{l.fromDistributor || "—"}</td>
                <td style={cell}>{l.planType || "—"}</td>
                <td style={num}>{l.base ? inr(l.base) : "—"}</td>
                <td style={num}>{l.rate != null ? `${l.rate}%` : "—"}</td>
                <td style={num}>{inr(l.amount)}</td>
                <td style={cell}>{l.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p style={{ marginTop: 24, fontSize: 11, color: "#64748b" }}>
        Commission is a percentage of the retailer&apos;s plan payment before GST (for a licence-assigned plan, the plan&apos;s list price before GST). Lines are never
        changed once written; refunds and approved corrections appear as separate lines. Generated {new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST.
      </p>
    </main>
  );
}

export default function EarningsStatementPage() {
  return (
    <Suspense>
      <Statement />
    </Suspense>
  );
}
