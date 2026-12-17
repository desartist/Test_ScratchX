// Labels and the plain-English "what will change" for approval requests.

export const STATUS_LABEL = {
  draft: "Draft",
  submitted: "With Super Distributor",
  under_review: "With ScratchX",
  changes_required: "Changes needed",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  executed: "Done",
};

// Reuses the network StatusBadge colours: green / red / grey, plus the defaults.
export const STATUS_TONE = {
  executed: "active",
  approved: "active",
  rejected: "suspended",
  cancelled: "inactive",
  draft: "inactive",
};

export function statusText(request) {
  if (request.status === "approved" && request.executionError) return "Approved, not applied";
  return STATUS_LABEL[request.status] || request.status;
}

const list = (items) => (items && items.length ? items.join(", ") : "—");
const places = (items) => list((items || []).map((p) => `${p.name}, ${p.state}`));

/** Rows of { label, before, after } describing what approving would do. */
export function describeChange(request) {
  const p = request.payload || {};
  const s = request.snapshot || {};
  switch (request.type) {
    case "APPOINT_DISTRIBUTOR":
      return [
        { label: "New distributor", after: p.companyName },
        { label: "Contact", after: [p.name, p.email, p.phone].filter(Boolean).join(" · ") },
        { label: "Location", after: [p.city, p.state].filter(Boolean).join(", ") || "—" },
        { label: "Commission", after: p.commissionRate !== null && p.commissionRate !== undefined ? `${p.commissionRate}%` : "Platform default" },
        { label: "Territory", after: p.territoryId ? "The free territory chosen" : "None yet" },
      ];
    case "ASSIGN_TERRITORY":
      return [
        { label: "Distributor", after: s.distributor || request.subjectLabel },
        p.territoryId
          ? { label: "Territory", after: "An existing free territory in the region" }
          : { label: "New territory", after: `${p.name}: ${[places(p.cities), list(p.pincodes)].filter((x) => x !== "—").join(" · ")}` },
      ];
    case "EXPAND_REGION":
      return [
        { label: "States", before: list(s.states), after: list([...(s.states || []), ...(p.states || [])]) },
        ...(p.districts?.length ? [{ label: "Districts added", after: places(p.districts) }] : []),
      ];
    case "TRANSFER_DISTRIBUTOR":
      return [
        { label: "Super Distributor", before: "This network", after: "None (ScratchX maps it to a new one)" },
        ...(p.suggestedDestination ? [{ label: "Suggested", after: p.suggestedDestination }] : []),
      ];
    case "TRANSFER_RETAILER":
    case "TRANSFER_SALES_EXECUTIVE":
      return [{ label: "Distributor", before: "Current distributor", after: s.moveTo || "—" }];
    case "SUSPEND_DISTRIBUTOR":
    case "SUSPEND_RETAILER":
      return [{ label: "Status", before: s.status, after: "suspended (signed out everywhere)" }];
    case "TERMINATE_DISTRIBUTOR":
      return [
        { label: "Status", before: s.status, after: "deactivated" },
        { label: "Retailers, Sales Executives and leads", after: `move to ${s.takeoverDistributor || "the chosen distributor"}` },
        { label: "Territories", after: "unassigned" },
      ];
    case "REACTIVATE_ACCOUNT":
      return [{ label: "Status", before: s.status, after: "active" }];
    case "DEACTIVATE_ACCOUNT":
      return [{ label: "Status", before: s.status, after: "deactivated (signed out everywhere)" }];
    case "CAMPAIGN_PAUSE":
      return [
        { label: s.kind || "Campaign", after: s.retailer ? `of ${s.retailer}` : request.subjectLabel },
        { label: "Status", before: s.status, after: "paused (customers can’t take part)" },
      ];
    case "SUBSCRIPTION_CANCEL":
      return [{ label: "Plan", before: `${s.planType || ""} · ${s.status || ""}`, after: "cancelled" }];
    case "RETAILER_EDIT":
      return Object.keys(s.after || {}).map((k) => ({ label: k, before: s.before?.[k] ?? "—", after: s.after[k] ?? "—" }));
    case "ADD_STORE":
      return [{ label: "Extra stores allowed", before: String(s.extraStoreAllowance ?? 0), after: String((s.extraStoreAllowance ?? 0) + Number(p.count || 0)) }];
    case "SPECIAL_DISCOUNT":
      return [{ label: "Next plan purchase", after: `${s.discount || ""} until ${formatDateTime(s.validUntil)}` }];
    case "GRANT_EXCLUSIVITY":
      return [{ label: s.region || "Region", before: "not exclusive", after: "exclusive" }];
    case "APPOINTMENT_TERM_CHANGE":
      return [
        { label: "Start", before: formatDateTime(s.appointmentStart), after: formatDateTime(p.appointmentStart) },
        { label: "End", before: formatDateTime(s.appointmentEnd), after: formatDateTime(p.appointmentEnd) },
      ];
    case "LEAD_MERGE":
      return [
        { label: "Kept", after: s.keep },
        { label: s.merge || "Merged lead", before: s.mergeStatus, after: `Lost (merged; ${s.notesMoving || 0} notes move across)` },
      ];
    case "COMMISSION_ADJUSTMENT":
      return [
        { label: s.kind === "override" ? "Override commission" : "Commission", after: `${s.earner || ""}${s.period ? ` · ${s.period}` : ""}` },
        { label: "Amount", before: s.net !== undefined ? `₹${s.net}` : undefined, after: s.after !== undefined ? `₹${s.after} (${p.amount > 0 ? "+" : "−"}₹${Math.abs(p.amount)})` : `${p.amount}` },
      ];
    case "CAMPAIGN_RESUME":
      return [
        { label: s.kind || "Campaign", after: s.retailer ? `of ${s.retailer}` : request.subjectLabel },
        { label: "Status", before: s.status, after: "active again" },
      ];
    default:
      return Object.entries(p).map(([label, after]) => ({ label, after: typeof after === "object" ? JSON.stringify(after) : String(after) }));
  }
}

export const formatDateTime = (value) =>
  value ? new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
