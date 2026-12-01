"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, ArrowRight, Award, Calendar, Check, ChevronLeft, Gift, ImagePlus, Lock, Medal, PenLine, Plus, QrCode, Radio, Send, Store, Trash2, Trophy, X } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import FieldError from "@/components/luckyDraw/FieldError";
import { focusFirstError } from "@/components/luckyDraw/focusFirstError";
import { api, toISTInputValue } from "@/lib/luckyDraw/clientApi";
import { CUSTOMER_FIELD_MODES, DRAW_TYPES, MAX_TOTAL_WINNERS } from "@/lib/luckyDraw/constants";
import { MAX_SMALLER_PRIZES, blankLevel, blankWizardForm, buildCampaignBody, entryClosesIso, entryDay, entryOpensIso, errorFieldId, formFromCampaign, selectedStores, smallerIndex, smallerKey, stepErrors } from "@/lib/luckyDraw/wizardValidation";
import { storeHasLocation } from "@/lib/luckyDraw/storeRules";
import { formatINR, formatNumber, parseAmount } from "@/lib/luckyDraw/calculator";
import { prizeLevelLabel, formatDay, formatDayTime } from "@/lib/luckyDraw/display";
import { compressBannerImage, compressPrizeImage } from "@/lib/luckyDraw/imageCompress";
import { clearWizardDraft, hasProgress, readWizardDraft, writeWizardDraft } from "@/lib/luckyDraw/wizardDraft";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import wz from "./wizard.module.css";

const STEP_COUNT = 3;
const STEP_TITLE = ["Lucky Draw details", "Setup Prizes", "Draw Type and Store Selection"];
const STEP_HINT = [
  "Name your draw, set its dates and who can enter.",
  "Add what customers can win. Winners are picked from the entries.",
  "Choose how the winners are picked and where customers can enter.",
];
const DAY_MS = 24 * 60 * 60 * 1000;
const PLACEHOLDER = { 1: "e.g. 43-inch Smart TV", 2: "e.g. Gold coin", 3: "e.g. Gift voucher" };
const VALUE_PLACEHOLDER = { 1: "20,000", 2: "5,000", 3: "2,000" };
const LEVEL_ICON = { 1: Trophy, 2: Medal, 3: Award };
const FIELD_MODE_LABEL = { off: "Don’t ask", optional: "Optional", required: "Required" };

// "How would you like to run your Lucky Draw?" Titles follow the draw-type labels used everywhere else
// (live_online is the "Digital Draw", digital the "Live Draw").
const DRAW_CHOICE = {
  physical: { icon: Store, title: "Physical Draw", text: "Keep your traditional draw, digitize everything around it." },
  live_online: { icon: Radio, title: "Digital Draw", text: "Let ScratchX handle winner selection digitally." },
  digital: { icon: QrCode, title: "Live Draw", text: "Turn winner selection into a live customer moment." },
};

/** localStorage, or null where the browser blocks it (private mode, disabled storage). */
function browserStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const Req = () => <span className={styles.required} aria-hidden="true">*</span>;
const Optional = () => <span className={wz.optional}> (optional)</span>;

/**
 * Groups the digits as the owner types ("20000" shows as "20,000" straight away, as it does after leaving
 * the field), keeping the caret after the same digit. Anything but digits and commas is ignored, so
 * "99.5" can't quietly become "995".
 */
function typeAmount(event, setValue, maxDigits = 10) {
  const input = event.target;
  if (/[^\d,]/.test(input.value)) return;
  const caret = input.selectionStart ?? input.value.length;
  const digitsBefore = input.value.slice(0, caret).replace(/\D/g, "").length;
  const digits = input.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, maxDigits);
  const shown = digits ? formatNumber(Number(digits)) : "";
  setValue(shown);
  window.requestAnimationFrame(() => {
    let at = 0;
    for (let seen = 0; at < shown.length && seen < digitsBefore; at++) if (/\d/.test(shown[at])) seen++;
    try {
      input.setSelectionRange(at, at);
    } catch {
      // Inputs that don't support a selection: nothing to restore.
    }
  });
}

const levelHasInput = (level) => !!(level.prizeDescription.trim() || level.prizeValue.trim() || level.imageUrl);

/** A date field with the campaign calendar icon. */
function DateField({ id, type = "date", value, onChange, invalid, disabled }) {
  return (
    <div className={wz.dateWrap}>
      <input id={id} type={type} className={`${wz.input} ${invalid ? styles.inputError : ""}`} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} disabled={disabled} />
      <Calendar size={16} className={wz.dateIcon} aria-hidden="true" />
    </div>
  );
}

/** One prize level as a campaign coupon card: name, value, winners (a − / + stepper) and a picture. */
function PrizeCard({ levelKey, rank, level, errors, onChange, onPickImage, imageBusy, onRemove, removeDisabled }) {
  const Icon = LEVEL_ICON[rank] || Gift;
  const fileInput = useRef(null);
  const key = (field) => `${levelKey}.${field}`;
  const id = (field) => errorFieldId(key(field));
  const quantity = rank === 1 ? 1 : parseAmount(level.quantity);
  const value = parseAmount(level.prizeValue);
  const label = prizeLevelLabel(rank);
  const step = (by) => onChange("quantity", String(Math.min(MAX_TOTAL_WINNERS, Math.max(1, (parseAmount(level.quantity) || 0) + by))));

  return (
    <section className={wz.couponCard} aria-labelledby={id("title")}>
      <header className={wz.couponHeader}>
        <h3 className={wz.couponTitle} id={id("title")}><Icon size={16} className={wz.couponIcon} aria-hidden="true" />{label}</h3>
        {rank === 1 && <span className={wz.couponTag}>1 winner</span>}
        {onRemove && (
          <button type="button" className={wz.couponRemove} onClick={onRemove} disabled={removeDisabled} aria-label={`Remove ${label}`} title="Remove">
            <Trash2 size={16} aria-hidden="true" />
          </button>
        )}
      </header>

      <div className={wz.couponGrid}>
        <div className={wz.cField}>
          <label className={wz.cLabel} htmlFor={id("prizeDescription")}>Prize name<Req /></label>
          <input id={id("prizeDescription")} className={`${wz.input} ${errors[key("prizeDescription")] ? styles.inputError : ""}`} value={level.prizeDescription} onChange={(e) => onChange("prizeDescription", e.target.value)} placeholder={PLACEHOLDER[rank] || "e.g. Gift hamper"} maxLength={200} aria-invalid={!!errors[key("prizeDescription")]} />
          <FieldError message={errors[key("prizeDescription")]} />
        </div>

        <div className={wz.cField}>
          <label className={wz.cLabel} htmlFor={id("prizeValue")}>Prize value<Req /></label>
          <div className={`${wz.prefixWrap} ${errors[key("prizeValue")] ? wz.prefixError : ""}`}>
            <span className={wz.prefix}>₹</span>
            <input id={id("prizeValue")} className={wz.input} inputMode="numeric" placeholder={VALUE_PLACEHOLDER[rank] || "1,000"} value={level.prizeValue} onChange={(e) => typeAmount(e, (v) => onChange("prizeValue", v))} aria-invalid={!!errors[key("prizeValue")]} />
          </div>
          <FieldError message={errors[key("prizeValue")]} />
        </div>

        {rank !== 1 && (
          <div className={wz.cField}>
            <div className={wz.qtyRow}>
              <label className={wz.qtyLabel} htmlFor={id("quantity")}>Number of winners<Req /></label>
              <div className={`${wz.stepper} ${errors[key("quantity")] ? wz.stepperError : ""}`}>
                <button type="button" className={wz.stepBtn} onClick={() => step(-1)} disabled={quantity <= 1} aria-label={`Fewer ${label} winners`}>−</button>
                <input id={id("quantity")} className={wz.stepInput} inputMode="numeric" value={level.quantity} onChange={(e) => onChange("quantity", e.target.value.replace(/[^\d]/g, ""))} aria-invalid={!!errors[key("quantity")]} />
                <button type="button" className={wz.stepBtn} onClick={() => step(1)} disabled={quantity >= MAX_TOTAL_WINNERS} aria-label={`More ${label} winners`}>+</button>
              </div>
            </div>
            <FieldError message={errors[key("quantity")]} />
          </div>
        )}

        <div className={wz.cField}>
          <span className={wz.cLabel}>Prize image<Optional /></span>
          <input
            ref={fileInput}
            id={id("imageUrl")}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className={styles.hiddenFile}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              onPickImage(file);
            }}
          />
          {level.imageUrl ? (
            <div className={wz.giftPreviewWrap}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={wz.giftPreviewImg} src={level.imageUrl} alt={`${level.prizeDescription || label} picture`} />
              <button type="button" className={wz.giftRemoveBtn} onClick={() => onChange("imageUrl", "")} aria-label="Remove picture"><X size={14} aria-hidden="true" /></button>
            </div>
          ) : (
            <button type="button" className={`${wz.giftUploadBtn} ${errors[key("imageUrl")] ? styles.inputError : ""}`} onClick={() => fileInput.current?.click()} disabled={imageBusy}>
              <ImagePlus size={16} aria-hidden="true" />{imageBusy ? "Adding picture…" : "Upload image"}
            </button>
          )}
          <FieldError message={errors[key("imageUrl")]} />
        </div>

        {value > 0 && quantity > 0 && (
          <p className={wz.couponTotal}>
            {rank === 1 ? `1 winner · ${formatINR(value)}` : `${formatNumber(quantity)} × ${formatINR(value)} = ${formatINR(value * quantity)}`}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * The create wizard, also used to edit: `editId` loads that Lucky Draw. Three screens, as the campaign
 * create flow: 1 details, 2 prizes, 3 draw type and stores, then publish. A draft can change anything;
 * a published draw (whose draw has not run) only its name, description, target, banner, prizes, GPS
 * check and optional customer fields, the rest shows read-only.
 */
export default function DrawWizard({ editId = null }) {
  const router = useRouter();
  const [form, setForm] = useState(blankWizardForm);
  // The Lucky Draw being edited (null when creating), and whether it is already published.
  const [editing, setEditing] = useState(null);
  const [loadError, setLoadError] = useState("");
  const published = !!editing && editing.status !== "draft";
  const bannerInput = useRef(null);
  const [bannerBusy, setBannerBusy] = useState(false);
  const [step, setStep] = useState(1);
  const [stores, setStores] = useState(null);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState("");
  const [saving, setSaving] = useState("");
  const [imageBusy, setImageBusy] = useState(null);
  const [leaving, setLeaving] = useState(false);
  // The smaller prize (index into form.smaller) waiting for "Remove this prize?" to be answered.
  const [removing, setRemoving] = useState(null);
  // A draft found on this device, while the owner decides whether to continue it.
  const [resume, setResume] = useState(null);
  // "Clone" from the list (/lucky-draws/new?from=<id>): the name of the draw the form was copied from.
  const [clonedFrom, setClonedFrom] = useState("");
  // The form once defaults were filled in; anything different is unsaved work.
  const baseline = useRef(null);

  useEffect(() => {
    let cancelled = false;
    if (editId) {
      api(`/api/lucky-draws/campaigns/${editId}`)
        .then(({ campaign }) => {
          if (cancelled) return;
          if (campaign.status === "ended" || campaign.status === "cancelled") {
            setLoadError(`This lucky draw is ${campaign.status === "ended" ? "finished" : "cancelled"}, so it can no longer be edited.`);
            return;
          }
          const loaded = formFromCampaign(campaign);
          baseline.current = loaded;
          setEditing(campaign);
          setForm(loaded);
        })
        .catch((err) => !cancelled && setLoadError(err.message));
    } else {
      // Default dates are filled in after the first render, so server and client markup match:
      // entries for 30 days from today, the draw two days later at 6 pm.
      const now = Date.now();
      const defaults = {
        ...blankWizardForm(),
        startDate: entryDay(toISTInputValue(new Date(now))),
        endDate: entryDay(toISTInputValue(new Date(now + 30 * DAY_MS))),
        revealDate: `${entryDay(toISTInputValue(new Date(now + 32 * DAY_MS)))}T18:00`,
      };
      baseline.current = defaults;
      setForm(defaults);
      const fromId = new URLSearchParams(window.location.search).get("from");
      if (fromId) {
        // Clone: the source draw's setup (type, stores, prizes, form) with fresh dates.
        api(`/api/lucky-draws/campaigns/${fromId}`)
          .then(({ campaign }) => {
            if (cancelled) return;
            const copy = formFromCampaign(campaign);
            setForm({ ...copy, entryRule: "one_per_bill", name: `Copy of ${campaign.name}`.slice(0, 120), startDate: defaults.startDate, endDate: defaults.endDate, revealDate: defaults.revealDate });
            setClonedFrom(campaign.name);
          })
          .catch((err) => !cancelled && setSubmitError(`We could not copy that lucky draw: ${err.message}`));
      } else {
        // An unfinished draw saved on this device: offer to continue it.
        const saved = readWizardDraft(browserStorage());
        if (saved) setResume(saved);
      }
    }
    api("/api/stores?limit=100&status=active")
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : data?.stores || [];
        setStores(list.filter((s) => !s.status || s.status === "active"));
      })
      .catch((err) => {
        if (cancelled) return;
        setStores([]);
        setSubmitError(`We could not load your stores: ${err.message}`);
      });
    return () => {
      cancelled = true;
    };
  }, [editId]);

  // Keep the work on this device as the owner goes, so a refresh or a closed browser loses nothing.
  // Nothing is written while the "continue where you left off?" question is open, so it can't overwrite the draft.
  useEffect(() => {
    // Edits of a saved draw are not kept on the device: they are saved to the draw itself.
    if (editId || baseline.current === null || resume || !hasProgress(form)) return undefined;
    const timer = setTimeout(() => writeWizardDraft(browserStorage(), { form, step }), 400);
    return () => clearTimeout(timer);
  }, [form, step, resume, editId]);

  const continueDraft = () => {
    setForm(resume.form);
    setStep(resume.step);
    setErrors({});
    setResume(null);
  };
  const startOver = () => {
    clearWizardDraft(browserStorage());
    setResume(null);
  };

  const clearError = (key) =>
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    clearError(key);
  };
  // grand/second/third live on the form itself; smaller prizes ('p4', 'p5', …) in form.smaller.
  const levelOf = (f, levelKey) => {
    const i = smallerIndex(levelKey);
    return i < 0 ? f[levelKey] : f.smaller[i];
  };
  const updateLevel = (f, levelKey, patch) => {
    const level = levelOf(f, levelKey);
    if (!level) return f;
    const i = smallerIndex(levelKey);
    const next = { ...level, ...patch };
    return i < 0 ? { ...f, [levelKey]: next } : { ...f, smaller: f.smaller.map((l, j) => (j === i ? next : l)) };
  };
  const setLevel = (levelKey, key, value) => {
    setForm((f) => updateLevel(f, levelKey, { [key]: value }));
    clearError(`${levelKey}.${key}`);
  };
  const addSmaller = () => {
    const key = smallerKey(form.smaller.length);
    setForm((f) => (f.smaller.length < MAX_SMALLER_PRIZES ? { ...f, smaller: [...f.smaller, blankLevel(true)] } : f));
    window.requestAnimationFrame(() => document.getElementById(errorFieldId(`${key}.prizeDescription`))?.focus());
  };
  // The prizes after the removed one move up a place, and so do their errors.
  const removeSmaller = (index) => {
    setForm((f) => ({ ...f, smaller: f.smaller.filter((_, i) => i !== index) }));
    setErrors((e) => {
      const next = {};
      for (const [k, message] of Object.entries(e)) {
        const dot = k.indexOf(".");
        const i = dot < 0 ? -1 : smallerIndex(k.slice(0, dot));
        if (i === index) continue;
        next[i > index ? `${smallerKey(i - 1)}${k.slice(dot)}` : k] = message;
      }
      return next;
    });
    setRemoving(null);
  };
  // Guard: a prize with anything filled in is only removed once the owner confirms.
  const requestRemoveSmaller = (index) => (levelHasInput(form.smaller[index]) ? setRemoving(index) : removeSmaller(index));

  const showErrors = (found) => {
    setErrors(found);
    window.requestAnimationFrame(() => focusFirstError(found));
  };

  const errorsOn = (n) => stepErrors(n, form, { stores: stores || [], now: new Date(), published });

  const goTo = (next) => {
    setSubmitError("");
    if (next > step) {
      const found = errorsOn(step);
      if (Object.keys(found).length) {
        showErrors(found);
        return;
      }
    }
    setErrors({});
    setStep(next);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  async function pickImage(levelKey, file) {
    if (!file) return;
    setImageBusy(levelKey);
    clearError(`${levelKey}.imageUrl`);
    try {
      setLevel(levelKey, "imageUrl", await compressPrizeImage(file));
    } catch (err) {
      setErrors((e) => ({ ...e, [`${levelKey}.imageUrl`]: err.message }));
    } finally {
      setImageBusy(null);
    }
  }

  async function pickBanner(file) {
    if (!file) return;
    setBannerBusy(true);
    clearError("bannerUrl");
    try {
      set("bannerUrl", await compressBannerImage(file));
    } catch (err) {
      setErrors((e) => ({ ...e, bannerUrl: err.message }));
    } finally {
      setBannerBusy(false);
    }
  }

  const toggleStore = (storeId) => {
    setForm((f) => {
      const ids = new Set(f.storeIds.map(String));
      if (ids.has(storeId)) ids.delete(storeId);
      else ids.add(storeId);
      return { ...f, storeIds: [...ids] };
    });
    clearError("stores");
  };

  async function saveEdit(publish) {
    setSubmitError("");
    setSaving(publish ? "publish" : "draft");
    try {
      await api(`/api/lucky-draws/campaigns/${editId}`, { method: "PATCH", body: buildCampaignBody(form, { published }) });
    } catch (err) {
      setSubmitError(err.message);
      setSaving("");
      window.scrollTo?.({ top: 0, behavior: "smooth" });
      return;
    }
    if (!publish) {
      router.push(`/lucky-draws/${editId}?saved=1`);
      return;
    }
    try {
      await api(`/api/lucky-draws/campaigns/${editId}/status`, { method: "PATCH", body: { status: "active" } });
      router.push(`/lucky-draws/${editId}?published=1`);
    } catch (err) {
      router.push(`/lucky-draws/${editId}?notPublished=${encodeURIComponent(err.message)}`);
    }
  }

  async function save(publish) {
    setSubmitError("");
    // Every screen is checked again (a draft continued on this device can open on the last one);
    // the first screen with a problem is shown. Only publishing needs the tick.
    for (const n of [1, 2, 3]) {
      const found = errorsOn(n);
      if (!publish) delete found.confirmed;
      if (Object.keys(found).length) {
        if (n !== step) {
          setStep(n);
          window.scrollTo?.({ top: 0, behavior: "smooth" });
        }
        showErrors(found);
        return;
      }
    }
    if (editId) {
      await saveEdit(publish);
      return;
    }
    setSaving(publish ? "publish" : "draft");
    let created;
    try {
      created = await api("/api/lucky-draws/campaigns", { method: "POST", body: buildCampaignBody(form) });
      clearWizardDraft(browserStorage());
    } catch (err) {
      setSubmitError(err.message);
      setSaving("");
      window.scrollTo?.({ top: 0, behavior: "smooth" });
      return;
    }
    if (!publish) {
      router.push(`/lucky-draws/${created._id}`);
      return;
    }
    try {
      await api(`/api/lucky-draws/campaigns/${created._id}/status`, { method: "PATCH", body: { status: "active" } });
      router.push(`/lucky-draws/${created._id}?published=1`);
    } catch (err) {
      // Saved, but could not go live (for example the plan's campaign limit): show it on its page.
      router.push(`/lucky-draws/${created._id}?notPublished=${encodeURIComponent(err.message)}`);
    }
  }

  const leaveTo = editId ? `/lucky-draws/${editId}` : "/lucky-draws";
  const dirty = editId ? JSON.stringify(form) !== JSON.stringify(baseline.current) : hasProgress(form);
  const requestLeave = () => (dirty ? setLeaving(true) : router.push(leaveTo));
  const cls = (key) => `${wz.input} ${errors[key] ? styles.inputError : ""}`;

  const storeList = stores || [];
  // A published draw's stores are fixed: show the ones it runs at.
  const chosenStores = published ? (editing?.assignedStores || []).map((s) => ({ _id: s.storeId, store_name: s.storeName, city: s.city, latitude: s.latitude, longitude: s.longitude })) : selectedStores(form, storeList);
  const storeNames = chosenStores.map((s) => s.store_name);
  const unlocated = chosenStores.filter((s) => !storeHasLocation(s)).map((s) => s.store_name);
  const title = editId ? (published ? "Edit lucky draw" : "Edit draft") : "Create Lucky Draw";

  const levels = [
    { key: "grand", rank: 1, level: form.grand, quantity: 1 },
    { key: "second", rank: 2, level: form.second, quantity: parseAmount(form.second.quantity) },
    { key: "third", rank: 3, level: form.third, quantity: parseAmount(form.third.quantity) },
    ...form.smaller.map((level, i) => ({ key: smallerKey(i), rank: i + 4, index: i, level, quantity: parseAmount(level.quantity) })),
  ];
  const removingLevel = removing === null ? null : levels.find((l) => l.index === removing);
  const totalValue = levels.reduce((sum, l) => sum + parseAmount(l.level.prizeValue) * l.quantity, 0);
  const totalWinners = levels.reduce((sum, l) => sum + l.quantity, 0);
  const lockedChoice = DRAW_CHOICE[form.drawType] || DRAW_CHOICE.physical;
  const LockedIcon = lockedChoice.icon;

  if (editId && (loadError || !editing)) {
    return (
      <div className={wz.page}>
        <div className={`${styles.wizard} ${wz.shell}`}>
          <Link href={leaveTo} className={wz.back}><ChevronLeft size={16} aria-hidden="true" />Back to the draw</Link>
          {loadError ? (
            <section className={wz.loadError} role="alert">
              <span className={wz.loadErrorIcon}><AlertCircle size={22} aria-hidden="true" /></span>
              <strong>This lucky draw couldn&rsquo;t be opened for editing</strong>
              <span>{loadError}</span>
            </section>
          ) : (
            <div className={wz.skeleton} aria-busy="true" aria-label="Loading the lucky draw">
              <span className={wz.skTitle} />
              <span className={wz.skCard} style={{ height: 96 }} />
              <span className={wz.skCard} style={{ height: 180 }} />
              <span className={wz.skCard} style={{ height: 240 }} />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={wz.page}>
      <div className={`${styles.wizard} ${wz.shell}`}>
        <div className={wz.head}>
          <div className={wz.headText}>
            {editing && (
              <span className={wz.editing}>
                <span className={wz.editingName}>{editing.name}</span>
                <span className={`${wz.editingStatus} ${published ? wz.editingLive : ""}`}>{published ? "Published" : "Draft"}</span>
              </span>
            )}
            <h1>{title}</h1>
            <p>Step {step} of {STEP_COUNT}</p>
          </div>
          {/* Leaving the wizard is a close action, not "back"; on phones it lives in the footer instead. */}
          <button type="button" className={`${styles.secondaryButton} ${styles.wizardClose}`} onClick={requestLeave}><X size={16} aria-hidden="true" />Cancel</button>
        </div>

        {submitError && <p className={styles.submitError} role="alert"><AlertCircle size={16} aria-hidden="true" />{submitError}</p>}
        {clonedFrom && step === 1 && (
          <p className={styles.notice} role="status">Copied from &ldquo;{clonedFrom}&rdquo;. Check the name and set the new dates, then publish.</p>
        )}
        {published && (
          <section className={wz.rules} role="note" aria-label="What can change">
            <div className={wz.rulesRow}>
              <span className={wz.rulesLabel}><PenLine size={14} aria-hidden="true" />You can change</span>
              <span className={wz.chips}>
                {["Name", "Description", "Target entries", "Banner", "Customer details", "Prizes"].map((t) => <span key={t} className={`${wz.chip} ${wz.chipOpen}`}>{t}</span>)}
              </span>
            </div>
            <div className={wz.rulesRow}>
              <span className={wz.rulesLabel}><Lock size={14} aria-hidden="true" />Locked once published</span>
              <span className={wz.chips}>
                {["Dates", "Min. bill", "Draw type", "Stores"].map((t) => <span key={t} className={wz.chip}>{t}</span>)}
              </span>
            </div>
            <p className={wz.rulesNote}>Need more time? Use <Link href={`/lucky-draws/${editId}`}>Extend dates</Link> on the draw page.</p>
          </section>
        )}

        <section className={wz.card} aria-labelledby="ld-step-title">
          <div className={wz.cardHead}>
            <h2 id="ld-step-title">{STEP_TITLE[step - 1]}</h2>
            <p>{STEP_HINT[step - 1]}</p>
          </div>

          {step === 1 && (
            <>
              <div className={wz.group}>
                <label className={wz.label} htmlFor={errorFieldId("name")}>Lucky Draw Name<Req /></label>
                <input id={errorFieldId("name")} className={cls("name")} value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={120} placeholder="e.g. Diwali Dhamaka" aria-invalid={!!errors.name} />
                <FieldError message={errors.name} />
              </div>

              <div className={wz.group}>
                <label className={wz.label} htmlFor="ld-description">Description<Optional /></label>
                <textarea id="ld-description" className={wz.input} rows={3} value={form.description} onChange={(e) => set("description", e.target.value)} maxLength={1000} placeholder="Tell customers what they can win" />
              </div>

              {published ? (
                <>
                  <dl className={wz.lockedFacts}>
                    <div><dt>Entries open</dt><dd>{formatDay(entryOpensIso(form.startDate))}</dd></div>
                    <div><dt>Entries close</dt><dd>{formatDay(entryClosesIso(form.endDate))}</dd></div>
                    <div><dt>Draw date</dt><dd>{formatDayTime(editing.revealDate || editing.endDate)}</dd></div>
                  </dl>
                  <p className={wz.lockedNote}>Dates and the minimum bill ({parseAmount(form.minBillAmount) > 0 ? formatINR(parseAmount(form.minBillAmount)) : "any bill"}) are locked. To move the dates, use <Link href={`/lucky-draws/${editId}`}>Extend dates</Link> on the draw page.</p>
                </>
              ) : (
                <>
                  <fieldset className={wz.group}>
                    <legend className={wz.label}>Entry Period<Req /></legend>
                    <div className={wz.pair}>
                      {[
                        ["startDate", "Opens"],
                        ["endDate", "Closes"],
                      ].map(([key, label]) => (
                        <div key={key} className={wz.group}>
                          <label className={wz.subLabel} htmlFor={errorFieldId(key)}>{label}</label>
                          <DateField id={errorFieldId(key)} value={form[key]} onChange={(v) => set(key, v)} invalid={!!errors[key]} />
                          <FieldError message={errors[key]} />
                        </div>
                      ))}
                    </div>
                    <p className={wz.hint}>Entries open at the start of the first day and close at the end of the last day (India time).</p>
                  </fieldset>

                  <div className={wz.group}>
                    <label className={wz.label} htmlFor={errorFieldId("revealDate")}>Draw Date &amp; Time<Req /></label>
                    <DateField id={errorFieldId("revealDate")} type="datetime-local" value={form.revealDate} onChange={(v) => set("revealDate", v)} invalid={!!errors.revealDate} />
                    <FieldError message={errors.revealDate} />
                  </div>

                  <div className={wz.group}>
                    <label className={wz.label} htmlFor={errorFieldId("minBillAmount")}>Min. Bill Amount<Req /></label>
                    <div className={`${wz.prefixWrap} ${errors.minBillAmount ? wz.prefixError : ""}`}>
                      <span className={wz.prefix}>₹</span>
                      <input id={errorFieldId("minBillAmount")} className={wz.input} inputMode="numeric" value={form.minBillAmount} onChange={(e) => typeAmount(e, (v) => set("minBillAmount", v))} placeholder="1,000" aria-invalid={!!errors.minBillAmount} />
                    </div>
                    <p className={wz.hint}>Every bill is one entry: customers type their bill amount when they scan the QR. Smaller bills can&rsquo;t enter; enter 0 to accept any bill.</p>
                    <FieldError message={errors.minBillAmount} />
                  </div>
                </>
              )}

              <div className={wz.group}>
                <label className={wz.label} htmlFor={errorFieldId("entryTarget")}>Target Entries<Req /></label>
                <input
                  id={errorFieldId("entryTarget")}
                  className={cls("entryTarget")}
                  inputMode="numeric"
                  value={form.entryTarget}
                  onChange={(e) => typeAmount(e, (v) => set("entryTarget", v), 8)}
                  placeholder="e.g. 750"
                  aria-invalid={!!errors.entryTarget}
                />
                <p className={wz.hint}>How many entries you&rsquo;re aiming for. Only you see it, as the entry progress on your Lucky Draws list.</p>
                <FieldError message={errors.entryTarget} />
              </div>

              <div className={wz.group}>
                <span className={wz.label}>Banner picture<Optional /></span>
                <input
                  ref={bannerInput}
                  id={errorFieldId("bannerUrl")}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className={styles.hiddenFile}
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    pickBanner(file);
                  }}
                />
                {form.bannerUrl ? (
                  <div className={`${wz.giftPreviewWrap} ${wz.bannerWrap}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className={wz.giftPreviewImg} src={form.bannerUrl} alt="Banner" />
                    <button type="button" className={wz.giftRemoveBtn} onClick={() => set("bannerUrl", "")} aria-label="Remove banner"><X size={14} aria-hidden="true" /></button>
                  </div>
                ) : (
                  <button type="button" className={`${wz.uploadBtn} ${errors.bannerUrl ? styles.inputError : ""}`} onClick={() => bannerInput.current?.click()} disabled={bannerBusy}>
                    <ImagePlus size={16} aria-hidden="true" />{bannerBusy ? "Adding banner…" : "Upload banner"}
                  </button>
                )}
                <p className={wz.hint}>Shown at the top of the customer entry page, never cropped. A wide picture (about 16:10) fills the space best.</p>
                <FieldError message={errors.bannerUrl} />
              </div>

              <div className={wz.subHead}>
                <h3>Optional customer details</h3>
                <p>Name, WhatsApp number and email are always asked. Ask for more only if you need it.</p>
              </div>
              <div className={wz.pair}>
                {[
                  ["gender", "Gender"],
                  ["dateOfBirth", "Date of birth"],
                ].map(([key, label]) => (
                  <div key={key} className={wz.group}>
                    <label className={wz.subLabel} htmlFor={`ld-field-${key}`}>{label}</label>
                    <SelectMenu
                      id={`ld-field-${key}`}
                      value={form.customerFields?.[key] || "off"}
                      options={CUSTOMER_FIELD_MODES.map((mode) => ({ value: mode, label: FIELD_MODE_LABEL[mode] }))}
                      onChange={(mode) => set("customerFields", { ...form.customerFields, [key]: mode })}
                    />
                  </div>
                ))}
              </div>
              <label className={styles.plainCheck}>
                <input type="checkbox" checked={form.requireLocation === true} onChange={(e) => { set("requireLocation", e.target.checked); clearError("stores"); }} />
                <span><strong>Also check the customer&rsquo;s location (GPS)</strong><span className={styles.choiceHint}>On top of the store QR code. Customers must allow location and be within about 250 m of the store.</span></span>
              </label>
            </>
          )}

          {step === 2 && (
            <>
              <div className={wz.couponStack}>
                {levels.map(({ key: levelKey, rank, level, index }) => (
                  <PrizeCard
                    key={levelKey}
                    levelKey={levelKey}
                    rank={rank}
                    level={level}
                    errors={errors}
                    onChange={(k, v) => setLevel(levelKey, k, v)}
                    onPickImage={(file) => pickImage(levelKey, file)}
                    imageBusy={imageBusy === levelKey}
                    onRemove={index === undefined ? undefined : () => requestRemoveSmaller(index)}
                    // Removing renumbers the prizes after it, so wait for a picture that is still being added.
                    removeDisabled={imageBusy !== null}
                  />
                ))}
              </div>
              {form.smaller.length < MAX_SMALLER_PRIZES ? (
                <button type="button" className={wz.addMoreRow} onClick={addSmaller}>
                  <span className={wz.addMoreIcon}><Plus size={14} strokeWidth={2.5} aria-hidden="true" /></span>Add More Prizes
                </button>
              ) : (
                <p className={wz.hint}>A draw can have up to {MAX_SMALLER_PRIZES + 3} prize levels.</p>
              )}
              <div className={wz.pool}>
                <span>Prize pool</span>
                <strong>{formatINR(totalValue)} · {formatNumber(totalWinners)} winner{totalWinners === 1 ? "" : "s"}</strong>
              </div>
            </>
          )}

          {step === 3 && (
            <div className={styles.reviewPage} style={{ display: "contents" }}>
              <fieldset className={wz.group}>
                <legend className={wz.question}>How would you like to run your Lucky Draw?{!published && <Req />}</legend>
                {published ? (
                  <div className={`${wz.type} ${wz.typeOn} ${wz.typeLocked}`}>
                    <span className={wz.typeIcon}><LockedIcon size={20} aria-hidden="true" /></span>
                    <span className={wz.typeText}>
                      <strong>{lockedChoice.title}</strong>
                      <span>{lockedChoice.text}</span>
                    </span>
                  </div>
                ) : (
                  <div id={errorFieldId("drawType")} tabIndex={-1} className={`${wz.types} ${errors.drawType ? wz.typesError : ""}`} role="radiogroup" aria-label="Draw type">
                    {DRAW_TYPES.map((key) => {
                      const choice = DRAW_CHOICE[key];
                      const TypeIcon = choice.icon;
                      const on = form.drawType === key;
                      return (
                        <button key={key} type="button" role="radio" aria-checked={on} className={`${wz.type} ${on ? wz.typeOn : ""}`} onClick={() => { set("drawType", key); clearError("stores"); }}>
                          <span className={wz.typeIcon}><TypeIcon size={20} aria-hidden="true" /></span>
                          <span className={wz.typeText}>
                            <strong>{choice.title}</strong>
                            <span>{choice.text}</span>
                          </span>
                          <span className={wz.typeCheck} aria-hidden="true">{on && <Check size={14} />}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <FieldError message={errors.drawType} />
                {!published && <p className={wz.hint}>The draw type can&rsquo;t be changed after publishing.</p>}
              </fieldset>

              <div className={wz.subHead}>
                <h3>Stores</h3>
                <p>Where customers can scan the QR and enter.</p>
              </div>
              <fieldset className={wz.group} id={errorFieldId("stores")} tabIndex={-1}>
                <legend className={styles.srOnly}>Participating stores</legend>
                {published ? (
                  <span className={wz.chips}>
                    {storeNames.map((name) => <span key={name} className={wz.storeChip}><Store size={14} aria-hidden="true" />{name}</span>)}
                  </span>
                ) : stores === null || storeList.length === 0 ? (
                  <p className={`${styles.metaLine} ${errors.stores ? styles.metaLineError : ""}`}>
                    <Store size={16} aria-hidden="true" />
                    <span>{stores === null ? "Loading your stores…" : "You have no active stores."}</span>
                  </p>
                ) : (
                  <>
                    <div className={styles.choiceRow} role="radiogroup" aria-label="Participating stores">
                      <label className={styles.plainCheck}>
                        <input type="radio" name="ld-stores" checked={form.allStores !== false} onChange={() => { set("allStores", true); clearError("stores"); }} />
                        <span>All my stores ({storeList.length})</span>
                      </label>
                      <label className={styles.plainCheck}>
                        <input type="radio" name="ld-stores" checked={form.allStores === false} onChange={() => { set("allStores", false); clearError("stores"); }} />
                        <span>Choose stores</span>
                      </label>
                    </div>
                    {form.allStores === false && (
                      <ul className={styles.storePicks}>
                        {storeList.map((s) => (
                          <li key={s._id}>
                            <label className={styles.plainCheck}>
                              <input type="checkbox" checked={form.storeIds.includes(String(s._id))} onChange={() => toggleStore(String(s._id))} />
                              <span>{s.store_name}{s.city ? <span className={styles.labelHint}> · {s.city}</span> : null}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
                <FieldError message={errors.stores} />
                {form.requireLocation && unlocated.length > 0 && !errors.stores && (
                  <p className={styles.notice} role="note">No map location for {unlocated.join(", ")}, so the GPS check can&rsquo;t pass there.</p>
                )}
              </fieldset>

              {!published && (
                <div className={`${wz.confirm} ${errors.confirmed ? wz.confirmError : ""}`}>
                  <label id={errorFieldId("confirmed")} tabIndex={-1} className={`${styles.plainCheck} ${errors.confirmed ? styles.plainCheckError : ""}`}>
                    <input type="checkbox" checked={form.confirmed} onChange={(e) => set("confirmed", e.target.checked)} aria-invalid={!!errors.confirmed} />
                    <span>I&rsquo;ll give these prizes to the winners, and I understand the draw type can&rsquo;t be changed after publishing.</span>
                  </label>
                  <FieldError message={errors.confirmed} />
                </div>
              )}
            </div>
          )}
        </section>

        <div className={`${styles.wizardFoot} ${wz.foot}`}>
          {step === 1 ? (
            <button type="button" className={`${styles.secondaryButton} ${styles.mobileOnly}`} onClick={requestLeave}>Cancel</button>
          ) : (
            <button type="button" className={styles.secondaryButton} onClick={() => goTo(step - 1)}><ArrowLeft size={16} aria-hidden="true" />Back</button>
          )}
          {step < STEP_COUNT ? (
            <button type="button" className={styles.primaryButton} onClick={() => goTo(step + 1)}>Next step<ArrowRight size={16} aria-hidden="true" /></button>
          ) : (
            published ? (
              <button type="button" className={styles.primaryButton} disabled={saving !== ""} onClick={() => save(false)}>{saving ? "Saving…" : "Save changes"}</button>
            ) : (
              <div className={styles.actions}>
                <button type="button" className={styles.secondaryButton} disabled={saving !== "" || stores === null} onClick={() => save(false)}>{saving === "draft" ? "Saving…" : editId ? "Save draft" : "Save as draft"}</button>
                <button type="button" className={styles.primaryButton} disabled={saving !== "" || stores === null || !form.confirmed} onClick={() => save(true)}>
                  <Send size={16} aria-hidden="true" />{saving === "publish" ? "Publishing…" : "Publish lucky draw"}
                </button>
              </div>
            )
          )}
        </div>
      </div>

      <Sheet
        isOpen={leaving}
        title={editId ? "Discard your changes?" : "Leave for now?"}
        onClose={() => setLeaving(false)}
        footer={
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.dangerButton}
              onClick={() => {
                if (!editId) clearWizardDraft(browserStorage());
                router.push(leaveTo);
              }}
            >
              {editId ? "Discard changes" : "Discard draft"}
            </button>
            {/* Staying is the safe choice, so it's the main action; on a phone sheet it comes first. */}
            {!editId && <button type="button" className={styles.secondaryButton} onClick={() => router.push(leaveTo)}>Leave</button>}
            <button type="button" className={styles.primaryButton} onClick={() => setLeaving(false)}>Keep editing</button>
          </div>
        }
      >
        <p className={styles.muted} style={{ margin: 0 }}>{editId ? "Nothing you changed here has been saved yet." : "Your progress is saved on this device."}</p>
      </Sheet>

      <ConfirmModal
        isOpen={!!removingLevel}
        title="Remove this prize?"
        confirmLabel="Remove prize"
        danger
        onConfirm={() => removeSmaller(removing)}
        onClose={() => setRemoving(null)}
      >
        {removingLevel && (
          <p className={styles.muted} style={{ margin: 0 }}>
            <strong>{prizeLevelLabel(removingLevel.rank)}{removingLevel.level.prizeDescription.trim() ? ` (${removingLevel.level.prizeDescription.trim()})` : ""}</strong> will be removed.
            {removingLevel.index < form.smaller.length - 1 ? " Later prizes move up one place." : ""}
          </p>
        )}
      </ConfirmModal>

      <Sheet
        isOpen={!!resume}
        title="Continue where you left off?"
        onClose={continueDraft}
        footer={
          <div className={styles.actions}>
            <button type="button" className={styles.secondaryButton} onClick={startOver}>Start over</button>
            <button type="button" className={styles.primaryButton} onClick={continueDraft}>Continue</button>
          </div>
        }
      >
        {resume && (
          <p className={styles.muted} style={{ margin: 0 }}>
            {resume.form.name.trim() ? <strong>{resume.form.name.trim()}</strong> : "Unfinished lucky draw"}
            {resume.savedAt ? ` · saved ${formatDayTime(resume.savedAt)}` : ""} · step {resume.step} of {STEP_COUNT}
          </p>
        )}
      </Sheet>
    </div>
  );
}
