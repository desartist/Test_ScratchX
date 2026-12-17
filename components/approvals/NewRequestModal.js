"use client";

// Raise a request for ScratchX. `initial` prefills the type and payload when it is opened
// from a distributor or retailer ("Request…" buttons); `types` limits the choices there.
// The server re-checks everything; this form only collects it.
import React, { useMemo, useState } from "react";
import { useAuthContext } from "@/components/auth/AuthContext";
import AdminModal, { Field } from "@/components/network/AdminModal";
import PlacesEditor from "@/components/network/PlacesEditor";
import { INDIAN_STATES } from "@/lib/network/indianStates";
import { useApprovalTypesQuery, useApprovalMutation } from "@/hooks/queries/useApprovalsQuery";
import { useSdRegionQuery } from "@/hooks/queries/useSdNetworkQuery";
import { DistributorPicker, FreeTerritoryPicker, RetailerPicker, SalesExecutivePicker, LeadPicker } from "./Pickers";
import styles from "@/components/network/adminNetwork.module.css";

const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";

// What each type needs before it can be sent (the server checks the rest).
const READY = {
  APPOINT_DISTRIBUTOR: (p) => has(p.name) && has(p.email) && has(p.companyName),
  ASSIGN_TERRITORY: (p) => has(p.distributorId) && (has(p.territoryId) || (has(p.name) && (p.cities?.length || has(p.pincodesText)))),
  EXPAND_REGION: (p) => p.states?.length || p.districts?.some((d) => d.state && d.name),
  TRANSFER_DISTRIBUTOR: (p) => has(p.distributorId),
  TRANSFER_SALES_EXECUTIVE: (p) => has(p.salesExecutiveId) && has(p.toDistributorId),
  TRANSFER_RETAILER: (p) => has(p.merchantId) && has(p.toDistributorId),
  SUSPEND_DISTRIBUTOR: (p) => has(p.distributorId),
  TERMINATE_DISTRIBUTOR: (p) => has(p.distributorId) && has(p.transferRetailersTo),
  SUSPEND_RETAILER: (p) => has(p.merchantId),
  REACTIVATE_ACCOUNT: (p) => has(p.accountId),
  DEACTIVATE_ACCOUNT: (p) => has(p.accountId),
  CAMPAIGN_PAUSE: (p) => has(p.campaignId) && has(p.campaignKind),
  CAMPAIGN_RESUME: (p) => has(p.campaignId) && has(p.campaignKind),
  COMMISSION_ADJUSTMENT: (p) => has(p.commissionId) && Number(p.amount) !== 0 && Number.isFinite(Number(p.amount)),
  // P1 step 12
  SUBSCRIPTION_CANCEL: (p) => has(p.merchantId),
  RETAILER_EDIT: (p) => has(p.merchantId) && ["businessName", "address", "city", "state", "pincode", "gstNumber", "storeName", "ownerName", "phone"].some((k) => has(p[k])),
  ADD_STORE: (p) => has(p.merchantId) && Number(p.count) >= 1,
  SPECIAL_DISCOUNT: (p) => has(p.merchantId) && has(p.kind) && Number(p.value) > 0 && has(p.validUntil),
  GRANT_EXCLUSIVITY: () => true,
  APPOINTMENT_TERM_CHANGE: (p) => has(p.appointmentEnd),
  LEAD_MERGE: (p) => has(p.keepLeadId) && has(p.mergeLeadId) && p.keepLeadId !== p.mergeLeadId,
};

function toPayload(type, p) {
  if (type === "ASSIGN_TERRITORY" && !p.territoryId) {
    const { pincodesText, ...rest } = p;
    return { ...rest, cities: (p.cities || []).filter((c) => c.state && c.name), pincodes: String(pincodesText || "").split(/[\s,]+/).filter(Boolean) };
  }
  if (type === "EXPAND_REGION") return { states: p.states || [], districts: (p.districts || []).filter((d) => d.state && d.name) };
  return p;
}

export default function NewRequestModal({ onClose, onCreated, initial = {}, types: allowedTypes, locked = {} }) {
  const { account } = useAuthContext();
  const role = account?.role;
  const { data: types, isPending: typesLoading } = useApprovalTypesQuery();
  const choices = useMemo(
    () => Object.entries(types || {}).filter(([type]) => !allowedTypes || allowedTypes.includes(type)),
    [types, allowedTypes]
  );
  const [type, setType] = useState(initial.type || "");
  const [payload, setPayload] = useState(initial.payload || {});
  const [reason, setReason] = useState("");
  const [docs, setDocs] = useState("");
  const mutation = useApprovalMutation();
  const set = (key) => (value) => setPayload((p) => ({ ...p, [key]: value }));
  const ready = !!type && READY[type]?.(payload) && reason.trim().length > 0;

  const send = (submit) =>
    mutation.mutate(
      {
        method: "POST",
        url: "/api/approvals",
        body: {
          type,
          payload: toPayload(type, payload),
          reason: reason.trim(),
          documents: docs.split(/\s+/).filter(Boolean).map((url) => ({ url })),
          submit,
        },
      },
      { onSuccess: (created) => (onCreated ? onCreated(created) : onClose()) }
    );

  return (
    <AdminModal
      title="New request"
      submitLabel="Send to ScratchX"
      onClose={onClose}
      canSubmit={ready}
      submitting={mutation.isPending}
      error={mutation.error?.message}
      onSubmit={() => send(true)}
    >
      <Field label="What do you need?" id="request-type">
        <select
          id="request-type"
          className={styles.select}
          value={type}
          disabled={typesLoading || (!!initial.type && choices.length <= 1)}
          onChange={(e) => {
            setType(e.target.value);
            setPayload(initial.payload || {});
          }}
        >
          <option value="">{typesLoading ? "Loading…" : "Choose a request"}</option>
          {choices.map(([value, t]) => (
            <option key={value} value={value}>
              {t.label}
            </option>
          ))}
        </select>
      </Field>

      {type && <TypeFields type={type} role={role} payload={payload} set={set} setPayload={setPayload} locked={locked} />}

      {type && (
        <>
          <Field label="Why" id="request-reason" hint="ScratchX sees this when deciding.">
            <textarea id="request-reason" className={styles.input} rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Field label="Supporting documents (optional)" id="request-docs" hint="Paste links (https://…), one per line.">
            <textarea id="request-docs" className={styles.input} rows={2} value={docs} onChange={(e) => setDocs(e.target.value)} />
          </Field>
          <button type="button" className={styles.secondaryButton} style={{ width: "fit-content" }} disabled={!ready || mutation.isPending} onClick={() => send(false)}>
            Save as draft instead
          </button>
        </>
      )}
    </AdminModal>
  );
}

function TypeFields({ type, role, payload: p, set, setPayload, locked }) {
  switch (type) {
    case "APPOINT_DISTRIBUTOR":
      return (
        <>
          <div className={styles.pair}>
            <Field label="Company" id="ad-company">
              <input id="ad-company" className={styles.input} value={p.companyName || ""} onChange={(e) => set("companyName")(e.target.value)} />
            </Field>
            <Field label="Contact name" id="ad-name">
              <input id="ad-name" className={styles.input} value={p.name || ""} onChange={(e) => set("name")(e.target.value)} />
            </Field>
          </div>
          <div className={styles.pair}>
            <Field label="Email" id="ad-email">
              <input id="ad-email" type="email" className={styles.input} value={p.email || ""} onChange={(e) => set("email")(e.target.value)} />
            </Field>
            <Field label="Phone" id="ad-phone">
              <input id="ad-phone" className={styles.input} value={p.phone || ""} onChange={(e) => set("phone")(e.target.value)} />
            </Field>
          </div>
          <div className={styles.pair}>
            <Field label="City" id="ad-city">
              <input id="ad-city" className={styles.input} value={p.city || ""} onChange={(e) => set("city")(e.target.value)} />
            </Field>
            <Field label="State" id="ad-state">
              <select id="ad-state" className={styles.select} value={p.state || ""} onChange={(e) => set("state")(e.target.value)}>
                <option value="">Choose</option>
                {INDIAN_STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className={styles.pair}>
            <Field label="Recommended commission %" id="ad-rate" hint="ScratchX sets the final rate.">
              <input id="ad-rate" type="number" min="0" max="100" step="0.1" className={styles.input} value={p.commissionRate ?? ""} onChange={(e) => set("commissionRate")(e.target.value)} />
            </Field>
            <FreeTerritoryPicker id="ad-territory" label="Recommended territory" value={p.territoryId} onChange={set("territoryId")} hint="Only free territories in your region." />
          </div>
        </>
      );
    case "ASSIGN_TERRITORY":
      return <AssignTerritoryFields p={p} set={set} />;
    case "EXPAND_REGION":
      return <ExpandRegionFields p={p} set={set} />;
    case "TRANSFER_DISTRIBUTOR":
      return (
        <>
          <DistributorPicker value={p.distributorId} onChange={set("distributorId")} />
          <Field label="Where should they go? (optional)" id="td-dest" hint="ScratchX decides who takes them on.">
            <input id="td-dest" className={styles.input} value={p.suggestedDestination || ""} onChange={(e) => set("suggestedDestination")(e.target.value)} />
          </Field>
        </>
      );
    case "TRANSFER_SALES_EXECUTIVE":
      return (
        <>
          <SalesExecutivePicker role={role} value={p.salesExecutiveId} onChange={set("salesExecutiveId")} />
          <DistributorPicker id="tse-to" label="Move to distributor" value={p.toDistributorId} onChange={set("toDistributorId")} activeOnly />
        </>
      );
    case "TRANSFER_RETAILER":
      return (
        <>
          <RetailerPicker role={role} value={p.merchantId} onChange={set("merchantId")} lockedLabel={locked.merchantId} />
          <DistributorPicker id="tr-to" label="Move to distributor" value={p.toDistributorId} onChange={set("toDistributorId")} activeOnly />
        </>
      );
    case "SUSPEND_DISTRIBUTOR":
      return <DistributorPicker value={p.distributorId} onChange={set("distributorId")} />;
    case "TERMINATE_DISTRIBUTOR":
      return (
        <>
          <DistributorPicker value={p.distributorId} onChange={set("distributorId")} />
          <DistributorPicker
            id="term-to"
            label="Who takes over their retailers, Sales Executives and leads"
            value={p.transferRetailersTo}
            onChange={set("transferRetailersTo")}
            exclude={p.distributorId}
            activeOnly
          />
        </>
      );
    case "SUSPEND_RETAILER":
      return <RetailerPicker role={role} value={p.merchantId} onChange={set("merchantId")} lockedLabel={locked.merchantId} />;
    case "REACTIVATE_ACCOUNT":
    case "DEACTIVATE_ACCOUNT":
      return <AccountFields type={type} role={role} p={p} setPayload={setPayload} />;
    case "SUBSCRIPTION_CANCEL":
      return (
        <>
          <RetailerPicker role={role} value={p.merchantId} onChange={set("merchantId")} lockedLabel={locked.merchantId} />
          <p className={styles.muted} style={{ margin: 0 }}>Cancels their current plan straight away. No refund is made by this request.</p>
        </>
      );
    case "RETAILER_EDIT":
      return (
        <>
          <RetailerPicker role={role} value={p.merchantId} onChange={set("merchantId")} lockedLabel={locked.merchantId} />
          <p className={styles.muted} style={{ margin: 0 }}>
            Fill in only what should change. The owner&apos;s name and phone can be changed only if ScratchX has authorized you to see contacts; the email (their sign-in) never.
          </p>
          {[
            ["businessName", "Business name"],
            ["storeName", "Store name"],
            ["address", "Address"],
            ["city", "City"],
            ["state", "State"],
            ["pincode", "Pincode"],
            ["gstNumber", "GST number"],
            ...(role === "Super_Distributor" ? [["ownerName", "Owner name (authorized only)"], ["phone", "Owner phone (authorized only)"]] : []),
          ].map(([k, text]) => (
            <Field key={k} label={text} id={`re-${k}`}>
              <input id={`re-${k}`} className={styles.input} value={p[k] || ""} onChange={(e) => set(k)(e.target.value)} />
            </Field>
          ))}
        </>
      );
    case "ADD_STORE":
      return (
        <>
          <RetailerPicker role={role} value={p.merchantId} onChange={set("merchantId")} lockedLabel={locked.merchantId} />
          <Field label="How many more stores" id="as-count" hint="On top of their plan's limit, at no charge.">
            <select id="as-count" className={styles.select} value={p.count || 1} onChange={(e) => set("count")(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
        </>
      );
    case "SPECIAL_DISCOUNT":
      return (
        <>
          <RetailerPicker role={role} value={p.merchantId} onChange={set("merchantId")} lockedLabel={locked.merchantId} />
          <div className={styles.grid2}>
            <Field label="Discount" id="sd-kind">
              <select id="sd-kind" className={styles.select} value={p.kind || ""} onChange={(e) => set("kind")(e.target.value)}>
                <option value="">Choose</option>
                <option value="percent">% off</option>
                <option value="amount">₹ off</option>
              </select>
            </Field>
            <Field label={p.kind === "amount" ? "Rupees off" : "Percent off"} id="sd-value" hint={p.kind === "amount" ? "Up to ₹2,998" : "Up to 90%"}>
              <input id="sd-value" className={styles.input} inputMode="decimal" value={p.value ?? ""} onChange={(e) => set("value")(e.target.value.replace(/[^\d.]/g, ""))} />
            </Field>
          </div>
          <Field label="Valid until" id="sd-until" hint="Up to 90 days. It applies once, to their next plan purchase.">
            <input id="sd-until" type="date" className={styles.input} value={p.validUntil ? String(p.validUntil).slice(0, 10) : ""} onChange={(e) => set("validUntil")(e.target.value ? `${e.target.value}T23:59:00+05:30` : "")} />
          </Field>
        </>
      );
    case "GRANT_EXCLUSIVITY":
      return <p className={styles.muted} style={{ margin: 0 }}>Asks ScratchX to make your region exclusive to you.</p>;
    case "APPOINTMENT_TERM_CHANGE":
      return (
        <div className={styles.grid2}>
          <Field label="New start (optional)" id="at-start">
            <input id="at-start" type="date" className={styles.input} value={p.appointmentStart ? String(p.appointmentStart).slice(0, 10) : ""} onChange={(e) => set("appointmentStart")(e.target.value || undefined)} />
          </Field>
          <Field label="New end" id="at-end">
            <input id="at-end" type="date" className={styles.input} value={p.appointmentEnd ? String(p.appointmentEnd).slice(0, 10) : ""} onChange={(e) => set("appointmentEnd")(e.target.value || undefined)} />
          </Field>
        </div>
      );
    case "LEAD_MERGE":
      return (
        <>
          <LeadPicker role={role} id="lm-keep" label="Keep this lead" value={p.keepLeadId} onChange={set("keepLeadId")} />
          <LeadPicker role={role} id="lm-merge" label="Merge this one into it (it becomes Lost)" value={p.mergeLeadId} onChange={set("mergeLeadId")} exclude={p.keepLeadId} />
        </>
      );
    case "COMMISSION_ADJUSTMENT":
      // Raised from a commission line on the Earnings page, which fills in the line.
      return (
        <>
          <Field label="Commission line" id="cm-line" hint={p.commissionId ? undefined : "Open this from a line on your Earnings page."}>
            <input id="cm-line" className={styles.input} value={locked.commissionId || ""} readOnly placeholder="No line chosen" />
          </Field>
          <Field label="Correction (₹)" id="cm-amount" hint="Positive adds to the line; negative takes off. The original line stays as it is.">
            <input id="cm-amount" type="number" step="0.01" className={styles.input} value={p.amount ?? ""} onChange={(e) => set("amount")(e.target.value === "" ? "" : Number(e.target.value))} />
          </Field>
        </>
      );
    case "CAMPAIGN_PAUSE":
    case "CAMPAIGN_RESUME":
      // Raised from a campaign row on the Campaigns page, which fills these in.
      return (
        <Field label="Campaign" id="cmp-name" hint={p.campaignId ? undefined : "Open this from a campaign on the Campaigns page."}>
          <input id="cmp-name" className={styles.input} value={locked.campaignId || ""} readOnly placeholder="No campaign chosen" />
        </Field>
      );
    default:
      return null;
  }
}

function AccountFields({ type, role, p, setPayload }) {
  const kinds = [
    ["merchant", "A retailer"],
    ["salesExecutive", "A Sales Executive"],
    ...(type === "REACTIVATE_ACCOUNT" && role === "Super_Distributor" ? [["distributor", "A distributor"]] : []),
  ];
  const [kind, setKind] = useState(p.kind || "merchant");
  const pick = (accountId) => setPayload({ accountId });
  return (
    <>
      <Field label="Whose account" id="acct-kind">
        <select
          id="acct-kind"
          className={styles.select}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setPayload({});
          }}
        >
          {kinds.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </Field>
      {kind === "merchant" && <RetailerPicker role={role} value={p.accountId} onChange={pick} />}
      {kind === "salesExecutive" && <SalesExecutivePicker role={role} value={p.accountId} onChange={pick} />}
      {kind === "distributor" && <DistributorPicker value={p.accountId} onChange={pick} />}
    </>
  );
}

function AssignTerritoryFields({ p, set }) {
  const { data } = useSdRegionQuery();
  const regionStates = data?.region ? [...new Set([...data.region.states, ...data.region.districts.map((d) => d.state)])] : [];
  const [mode, setMode] = useState(p.name && !p.territoryId ? "new" : "existing");
  return (
    <>
      <DistributorPicker value={p.distributorId} onChange={set("distributorId")} activeOnly />
      <Field label="Territory" id="at-mode">
        <select id="at-mode" className={styles.select} value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="existing">A free territory in my region</option>
          <option value="new">A new territory</option>
        </select>
      </Field>
      {mode === "existing" ? (
        <FreeTerritoryPicker value={p.territoryId} onChange={set("territoryId")} />
      ) : (
        <>
          <Field label="New territory name" id="at-name">
            <input
              id="at-name"
              className={styles.input}
              value={p.name || ""}
              onChange={(e) => {
                set("territoryId")("");
                set("name")(e.target.value);
              }}
            />
          </Field>
          <PlacesEditor label="Cities" noun="city" states={regionStates} places={p.cities || []} onChange={set("cities")} />
          <Field label="Pincodes" id="at-pins" hint="Separated by commas or spaces.">
            <textarea id="at-pins" className={styles.input} rows={2} value={p.pincodesText || ""} onChange={(e) => set("pincodesText")(e.target.value)} />
          </Field>
        </>
      )}
    </>
  );
}

function ExpandRegionFields({ p, set }) {
  const { data } = useSdRegionQuery();
  const current = data?.region?.states || [];
  const chosen = p.states || [];
  const toggle = (s) => set("states")(chosen.includes(s) ? chosen.filter((x) => x !== s) : [...chosen, s]);
  return (
    <>
      <div className={styles.field}>
        <span className={styles.label}>States to add</span>
        <div className={styles.checkGrid} role="group" aria-label="States to add">
          {INDIAN_STATES.filter((s) => !current.includes(s)).map((s) => (
            <label key={s} className={styles.check}>
              <input type="checkbox" checked={chosen.includes(s)} onChange={() => toggle(s)} />
              <span>{s}</span>
            </label>
          ))}
        </div>
      </div>
      <PlacesEditor label="Or districts" noun="district" places={p.districts || []} onChange={set("districts")} />
    </>
  );
}
