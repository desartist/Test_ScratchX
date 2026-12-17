"use client";

// A Distributor's or Super Distributor's own payouts (P1 step 8): amount, status, where it
// went (last 4 digits only) and the bank / UPI reference once sent. Also says whether their
// payout details are verified, since nothing can be paid until they are.
import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

const inr = (n) => `${n < 0 ? "−" : ""}₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n || 0))}`;
const day = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—");
const STATUS = { pending_approval: "Waiting for approval", approved: "Approved", processing: "Being sent", completed: "Paid", failed: "Failed", cancelled: "Cancelled" };
const COLORS = { pending_approval: "#a16207", approved: "#4338ca", processing: "#0369a1", completed: "#15803d", failed: "#b91c1c", cancelled: "#64748b" };
const cell = { padding: "10px 8px", borderBottom: "1px solid #eef2f7", fontSize: 14, textAlign: "left" };

export default function PayoutHistory() {
  const { data, error } = useQuery({
    queryKey: ["my-payouts"],
    queryFn: async () => {
      const res = await fetch("/api/earnings/payouts", { credentials: "include" });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to load payouts");
      return json.data;
    },
  });
  if (error) return <p style={{ color: "#b91c1c" }}>{error.message}</p>;
  if (!data) return <p style={{ color: "#64748b" }}>Loading…</p>;
  return (
    <div>
      {!data.details.onFile ? (
        <p style={{ color: "#a16207", fontWeight: 600 }}>
          Add your bank account or UPI ID in <Link href="/settings">Settings</Link> so ScratchX can pay your commission.
        </p>
      ) : !data.details.verified ? (
        <p style={{ color: "#a16207", fontWeight: 600 }}>ScratchX is checking your payout details. Payouts start once they are verified.</p>
      ) : null}
      {!data.payouts.length ? (
        <p style={{ color: "#64748b" }}>No payouts yet. Approved commission is paid out by ScratchX.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
            <thead>
              <tr>
                {["Payout", "Amount", "Status", "Paid to", "Reference"].map((h) => (
                  <th key={h} style={{ ...cell, fontSize: 12, color: "#64748b", textTransform: "uppercase", textAlign: h === "Amount" ? "right" : "left" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.payouts.map((p) => (
                <tr key={p._id}>
                  <td style={cell}>
                    <div style={{ fontWeight: 600 }}>{p.payoutId}</div>
                    <div style={{ color: "#64748b", fontSize: 12 }}>
                      {day(p.completedAt || p.approvedAt || p.createdAt)} · {p.commissionCount} lines
                    </div>
                  </td>
                  <td style={{ ...cell, textAlign: "right", fontWeight: 600 }}>{inr(p.payoutAmount)}</td>
                  <td style={{ ...cell, color: COLORS[p.status], fontWeight: 600 }}>
                    {STATUS[p.status] || p.status}
                    {p.status === "failed" && p.failureReason ? <div style={{ color: "#64748b", fontSize: 12, fontWeight: 400 }}>{p.failureReason}</div> : null}
                  </td>
                  <td style={cell}>{p.paidTo || "—"}</td>
                  <td style={cell}>{p.utrNumber || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
