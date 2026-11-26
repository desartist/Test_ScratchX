"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowLeft, ArrowRight, Award, CalendarDays, Check, ChevronLeft, CirclePlus, ClipboardList, Gift, ImagePlus, Lock, Medal, PenLine, QrCode, Radio, Send, Shapes, Store, Trash2, Trophy, X } from "lucide-react";
import Sheet from "@/components/luckyDraw/Sheet";
import ConfirmModal from "@/components/luckyDraw/ConfirmModal";
import SelectMenu from "@/components/luckyDraw/SelectMenu";
import FieldError from "@/components/luckyDraw/FieldError";
import StepBar from "@/components/luckyDraw/StepBar";
import { focusFirstError } from "@/components/luckyDraw/focusFirstError";
import { api, istInputToIso, toISTInputValue } from "@/lib/luckyDraw/clientApi";
import { LUCKY_DRAW_COUNTER_ENTRIES_ENABLED } from "@/lib/featureFlags";
import { CUSTOMER_FIELD_MODES, DRAW_TYPES, QR_ENTRY_DRAW_TYPES } from "@/lib/luckyDraw/constants";
import { MAX_SMALLER_PRIZES, blankLevel, blankWizardForm, buildCampaignBody, entryTargetError, errorFieldId, formFromCampaign, selectedStores, smallerIndex, smallerKey, stepErrors } from "@/lib/luckyDraw/wizardValidation";
import { storeHasLocation } from "@/lib/luckyDraw/storeRules";
import { formatINR, formatNumber, parseAmount } from "@/lib/luckyDraw/calculator";
import { DRAW_TYPE_HINT, DRAW_TYPE_LABEL, prizeLevelLabel, formatDay, formatDayTime } from "@/lib/luckyDraw/display";
import { compressBannerImage, compressPrizeImage } from "@/lib/luckyDraw/imageCompress";
import { clearWizardDraft, hasProgress, readWizardDraft, writeWizardDraft } from "@/lib/luckyDraw/wizardDraft";
import styles from "@/app/(dashboard)/lucky-draws/luckyDraws.module.css";
import wz from "./wizard.module.css";

const STEPS = [{ name: "Details & entry" }, { name: "Prizes" }, { name: "Review" }];
const STEP_HINT = ["The draw, its dates and stores", "What customers can win", "Check everything, then publish"];
const DAY_MS = 24 * 60 * 60 * 1000;
const PLACEHOLDER = { 1: "e.g. 43-inch Smart TV", 2: "e.g. Gold coin", 3: "e.g. Gift voucher" };
const DRAW_ICON = { physical: Store, live_online: Radio, digital: QrCode };
const VALUE_PLACEHOLDER = { 1: "20,000", 2: "5,000", 3: "2,000" };

/** localStorage, or null where the browser blocks it (private mode, disabled storage). */
function browserStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const Req = () => <span className={styles.required} aria-hidden="true">*</span>;

const LEVEL_ICON = { 1: Trophy, 2: Medal, 3: Award };

const levelHasInput = (level) => !!(level.prizeDescription.trim() || level.prizeValue.trim() || level.imageUrl);

/** One prize level as a form card, in the style of the Scratch reward cards. */
function LevelCard({ levelKey, rank, level, errors, onChange, onTidy, onPickImage, imageBusy, onRemove, removeDisabled }) {
  const Icon = LEVEL_ICON[rank] || Gift;
  const fileInput = useRef(null);
  const key = (field) => `${levelKey}.${field}`;
  const id = (field) => errorFieldId(key(field));
  const cls = (field) => `${styles.input} ${errors[key(field)] ? styles.inputError : ""}`;
  const quantity = rank === 1 ? 1 : parseAmount(level.quantity);
  const value = parseAmount(level.prizeValue);
  const label = prizeLevelLabel(rank);

  return (
    <section className={styles.prizeCard} aria-labelledby={id("title")}>
      <header className={styles.prizeCardHead}>
        <span className={styles.prizeCardIcon}><Icon size={18} aria-hidden="true" /></span>
        <h2 className={styles.prizeCardTitle} id={id("title")}>{label}</h2>
        {rank === 1 && <span className={styles.prizeCardTag}>1 winner</span>}
        {onRemove && (
          <button type="button" className={styles.prizeCardRemove} onClick={onRemove} disabled={removeDisabled} aria-label={`Remove ${label}`} title="Remove">
            <Trash2 size={18} aria-hidden="true" />
          </button>
        )}
      </header>

      <div className={styles.prizeCardBody}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={id("prizeDescription")}>Prize name<Req /></label>
          <input id={id("prizeDescription")} className={cls("prizeDescription")} value={level.prizeDescription} onChange={(e) => onChange("prizeDescription", e.target.value)} placeholder={PLACEHOLDER[rank] || "e.g. Gift hamper"} maxLength={200} aria-invalid={!!errors[key("prizeDescription")]} />
          <FieldError message={errors[key("prizeDescription")]} />
        </div>

        <div className={rank === 1 ? styles.prizeRowSingle : styles.prizeRowPair}>
          {rank !== 1 && (
            <div className={styles.field}>
              <label className={styles.label} htmlFor={id("quantity")}>Winners<Req /></label>
              <input id={id("quantity")} className={cls("quantity")} inputMode="numeric" value={level.quantity} onChange={(e) => onChange("quantity", e.target.value.replace(/[^\d]/g, ""))} aria-invalid={!!errors[key("quantity")]} />
              <FieldError message={errors[key("quantity")]} />
            </div>
          )}
          <div className={styles.field}>
            <label className={styles.label} htmlFor={id("prizeValue")}>{rank === 1 ? "Prize value (₹)" : "Value per winner (₹)"}<Req /></label>
            <div className={styles.moneyInput}>
              <span>₹</span>
              <input id={id("prizeValue")} className={cls("prizeValue")} inputMode="numeric" placeholder={VALUE_PLACEHOLDER[rank] || "1,000"} value={level.prizeValue} onChange={(e) => onChange("prizeValue", e.target.value)} onBlur={() => onTidy("prizeValue")} aria-invalid={!!errors[key("prizeValue")]} />
            </div>
            <FieldError message={errors[key("prizeValue")]} />
          </div>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Prize picture <span className={styles.labelHint}>(optional)</span></span>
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
            <div className={styles.prizePicture}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={level.imageUrl} alt={`${level.prizeDescription || label} picture`} />
              <button type="button" className={styles.prizePictureRemove} onClick={() => onChange("imageUrl", "")} aria-label="Remove picture"><X size={14} aria-hidden="true" /></button>
            </div>
          ) : (
            <button type="button" className={`${styles.uploadButton} ${errors[key("imageUrl")] ? styles.inputError : ""}`} onClick={() => fileInput.current?.click()} disabled={imageBusy}>
              <ImagePlus size={16} aria-hidden="true" />{imageBusy ? "Adding picture…" : "Upload image"}
            </button>
          )}
          <FieldError message={errors[key("imageUrl")]} />
        </div>

        {value > 0 && quantity > 0 && (
          <p className={styles.prizeCardTotal}>
            {rank === 1 ? `1 winner · ${formatINR(value)}` : `${formatNumber(quantity)} × ${formatINR(value)} = ${formatINR(value * quantity)}`}
          </p>
        )}
      </div>
    </section>
  );
}

const FIELD_MODE_LABEL = { off: "Don’t ask", optional: "Optional", required: "Required" };

/** A card around one group of fields, with an icon, title and one-line hint. */
function FormSection({ icon: Icon, title, hint, children, id, locked = false }) {
  return (
    <section className={wz.section} aria-labelledby={id}>
      <header className={wz.sectionHead}>
        <span className={wz.sectionIcon}><Icon size={18} aria-hidden="true" /></span>
        <span className={wz.sectionTitle}>
          <h2 id={id}>{title}</h2>
          {hint && <span>{hint}</span>}
        </span>
        {locked && <span className={wz.lockTag}><Lock size={12} aria-hidden="true" />Locked</span>}
      </header>
      <div className={wz.sectionBody}>{children}</div>
    </section>
  );
}

/**
 * The create wizard, also used to edit: `editId` loads that Lucky Draw. A draft can change anything;
 * a published draw (whose draw has not run) only its name, description, banner, prizes, GPS check
 * and optional customer fields, the rest shows read-only.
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
      // Default dates are filled in after the first render, so server and client markup match.
      const now = Date.now();
      const defaults = {
        ...blankWizardForm(),
        startDate: toISTInputValue(new Date(now)),
        endDate: toISTInputValue(new Date(now + 30 * DAY_MS)),
        revealDate: toISTInputValue(new Date(now + 32 * DAY_MS)),
      };
      baseline.current = defaults;
      setForm(defaults);
      const fromId = new URLSearchParams(window.location.search).get("from");
      if (fromId) {
        // Clone: the source draw's setup (type, stores, entry rules, prizes, form) with fresh dates.
        api(`/api/lucky-draws/campaigns/${fromId}`)
          .then(({ campaign }) => {
            if (cancelled) return;
            const copy = formFromCampaign(campaign);
            setForm({ ...copy, name: `Copy of ${campaign.name}`.slice(0, 120), startDate: defaults.startDate, endDate: defaults.endDate, revealDate: defaults.revealDate });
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
  // Groups the digits once the owner leaves a value field, without hiding an error that is still true.
  const tidyLevel = (levelKey, key) =>
    setForm((f) => {
      const amount = parseAmount(levelOf(f, levelKey)?.[key]);
      return amount ? updateLevel(f, levelKey, { [key]: formatNumber(amount) }) : f;
    });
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

  const goTo = (next) => {
    setSubmitError("");
    if (next > step) {
      const found = stepErrors(step, form, { stores: stores || [], now: new Date(), published, counterEntries: LUCKY_DRAW_COUNTER_ENTRIES_ENABLED === true });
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
      await api(`/api/lucky-draws/campaigns/${editId}`, { method: "PATCH", body: buildCampaignBody(form, { published, counterEntries: LUCKY_DRAW_COUNTER_ENTRIES_ENABLED === true }) });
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
    if (publish) {
      const found = stepErrors(3, form, { published });
      if (Object.keys(found).length) {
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
      created = await api("/api/lucky-draws/campaigns", { method: "POST", body: buildCampaignBody(form, { counterEntries: LUCKY_DRAW_COUNTER_ENTRIES_ENABLED === true }) });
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
  const cls = (key) => `${styles.input} ${errors[key] ? styles.inputError : ""}`;

  const storeList = stores || [];
  // A published draw's stores are fixed: show the ones it runs at.
  const chosenStores = published ? (editing?.assignedStores || []).map((s) => ({ _id: s.storeId, store_name: s.storeName, city: s.city, latitude: s.latitude, longitude: s.longitude })) : selectedStores(form, storeList);
  const storeNames = chosenStores.map((s) => s.store_name);
  const unlocated = chosenStores.filter((s) => !storeHasLocation(s)).map((s) => s.store_name);
  const takesQr = QR_ENTRY_DRAW_TYPES.includes(form.drawType) || !form.drawType;
  // No bill is entered when customers register by QR, so the minimum bill and "one entry per bill" only apply to counter entries.
  const counterEntries = LUCKY_DRAW_COUNTER_ENTRIES_ENABLED === true;
  const title = editId ? (published ? "Edit lucky draw" : "Edit draft") : "New lucky draw";
  const start = istInputToIso(form.startDate);
  const end = istInputToIso(form.endDate);
  const reveal = istInputToIso(form.revealDate);
  const minBillText = form.minBillAmount.trim();
  const minBillValid = /^[\d,]+$/.test(minBillText);

  const levels = [
    { key: "grand", rank: 1, level: form.grand, quantity: 1 },
    { key: "second", rank: 2, level: form.second, quantity: parseAmount(form.second.quantity) },
    { key: "third", rank: 3, level: form.third, quantity: parseAmount(form.third.quantity) },
    ...form.smaller.map((level, i) => ({ key: smallerKey(i), rank: i + 4, index: i, level, quantity: parseAmount(level.quantity) })),
  ];
  const removingLevel = removing === null ? null : levels.find((l) => l.index === removing);
  const totalValue = levels.reduce((sum, l) => sum + parseAmount(l.level.prizeValue) * l.quantity, 0);
  const totalWinners = levels.reduce((sum, l) => sum + l.quantity, 0);
  const description = form.description.trim();
  const DrawIcon = DRAW_ICON[form.drawType] || Store;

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
          {/* One title for every step; the step bar below says where you are. */}
          <div className={wz.headText}>
            {editing && (
              <span className={wz.editing}>
                <span className={wz.editingName}>{editing.name}</span>
                <span className={`${wz.editingStatus} ${published ? wz.editingLive : ""}`}>{published ? "Published" : "Draft"}</span>
              </span>
            )}
            <h1>{title}</h1>
            <p>Step {step} of {STEPS.length} · {STEP_HINT[step - 1]}</p>
          </div>
          {/* Leaving the wizard is a close action, not "back"; on phones it lives in the footer instead. */}
          <button type="button" className={`${styles.secondaryButton} ${styles.wizardClose}`} onClick={requestLeave}><X size={16} aria-hidden="true" />Cancel</button>
        </div>
        <div className={wz.stepCard}>
          <StepBar steps={STEPS} done={step - 1} current={step - 1} />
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
                {["Name", "Description", "Entry target", "Banner", "Prizes", "Entry form"].map((t) => <span key={t} className={`${wz.chip} ${wz.chipOpen}`}>{t}</span>)}
              </span>
            </div>
            <div className={wz.rulesRow}>
              <span className={wz.rulesLabel}><Lock size={14} aria-hidden="true" />Locked once published</span>
              <span className={wz.chips}>
                {["Draw type", "Dates", "Stores", "Entry rule"].map((t) => <span key={t} className={wz.chip}>{t}</span>)}
              </span>
            </div>
            <p className={wz.rulesNote}>Need more time? Use <Link href={`/lucky-draws/${editId}`}>Extend dates</Link> on the draw page.</p>
          </section>
        )}

        {step === 1 && (
          <div className={wz.sections}>
            <FormSection icon={Shapes} title="Draw type" hint={published ? "How the winners are picked" : "How the winners are picked. This can't change once published."} id="ld-sec-type" locked={published}>
              {published ? (
                <div className={`${wz.type} ${wz.typeOn} ${wz.typeLocked}`}>
                  <span className={wz.typeIcon}><DrawIcon size={20} aria-hidden="true" /></span>
                  <span className={wz.typeText}>
                    <strong>{DRAW_TYPE_LABEL[form.drawType]}</strong>
                    <span>{DRAW_TYPE_HINT[form.drawType]}</span>
                  </span>
                </div>
              ) : (
                <div id={errorFieldId("drawType")} tabIndex={-1} className={`${wz.types} ${errors.drawType ? wz.typesError : ""}`} role="radiogroup" aria-label="Draw type">
                  {DRAW_TYPES.map((key) => {
                    const TypeIcon = DRAW_ICON[key] || Store;
                    const on = form.drawType === key;
                    return (
                      <button key={key} type="button" role="radio" aria-checked={on} className={`${wz.type} ${on ? wz.typeOn : ""}`} onClick={() => set("drawType", key)}>
                        <span className={wz.typeIcon}><TypeIcon size={20} aria-hidden="true" /></span>
                        <span className={wz.typeText}>
                          <strong>{DRAW_TYPE_LABEL[key]}</strong>
                          <span>{DRAW_TYPE_HINT[key]}</span>
                        </span>
                        <span className={wz.typeCheck} aria-hidden="true">{on && <Check size={14} />}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <FieldError message={errors.drawType} />
            </FormSection>

            <FormSection icon={PenLine} title="Basics" hint="What customers see on the entry page" id="ld-sec-basics">
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={errorFieldId("name")}>Draw name<Req /></label>
                  <input id={errorFieldId("name")} className={cls("name")} value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={120} placeholder="e.g. Diwali Dhamaka" aria-invalid={!!errors.name} />
                  <FieldError message={errors.name} />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="ld-description">Description <span className={styles.labelHint}>(optional)</span></label>
                  <textarea id="ld-description" className={styles.input} rows={2} value={form.description} onChange={(e) => set("description", e.target.value)} maxLength={1000} placeholder="What customers can win" />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={errorFieldId("entryTarget")}>Entry target <span className={styles.labelHint}>(optional)</span></label>
                  <input
                    id={errorFieldId("entryTarget")}
                    className={cls("entryTarget")}
                    inputMode="numeric"
                    value={form.entryTarget}
                    onChange={(e) => set("entryTarget", e.target.value.replace(/[^\d,]/g, ""))}
                    onBlur={() => !entryTargetError(form.entryTarget) && form.entryTarget.trim() && set("entryTarget", formatNumber(parseAmount(form.entryTarget)))}
                    placeholder="e.g. 750"
                    aria-invalid={!!errors.entryTarget}
                  />
                  <p className={styles.hint} style={{ margin: 0 }}>How many entries you&rsquo;re aiming for. Only you see it, as the entry progress bar on your Lucky Draws list.</p>
                  <FieldError message={errors.entryTarget} />
                </div>
                <div className={styles.field}>
                  <span className={styles.label}>Banner picture <span className={styles.labelHint}>(optional)</span></span>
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
                    <div className={styles.bannerPreview}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={form.bannerUrl} alt="Banner" />
                      <button type="button" className={styles.prizePictureRemove} onClick={() => set("bannerUrl", "")} aria-label="Remove banner"><X size={14} aria-hidden="true" /></button>
                    </div>
                  ) : (
                    <button type="button" className={`${styles.uploadButton} ${errors.bannerUrl ? styles.inputError : ""}`} onClick={() => bannerInput.current?.click()} disabled={bannerBusy}>
                      <ImagePlus size={16} aria-hidden="true" />{bannerBusy ? "Adding banner…" : "Upload banner"}
                    </button>
                  )}
                  <p className={styles.hint} style={{ margin: 0 }}>Shown at the top of the customer entry page, never cropped. A wide picture (about 16:10) fills the space best.</p>
                  <FieldError message={errors.bannerUrl} />
                </div>
            </FormSection>

            <FormSection icon={CalendarDays} title="Dates" hint="All times are India time (IST)" id="ld-sec-dates" locked={published}>
              {published ? (
                <>
                  <dl className={wz.lockedFacts}>
                    <div><dt>Entries open</dt><dd>{formatDayTime(start)}</dd></div>
                    <div><dt>Entries close</dt><dd>{formatDayTime(end)}</dd></div>
                    <div><dt>Draw date</dt><dd>{formatDayTime(reveal)}</dd></div>
                  </dl>
                  <p className={wz.lockedNote}>To move the dates, use <Link href={`/lucky-draws/${editId}`}>Extend dates</Link> on the draw page.</p>
                </>
              ) : (
                <>
                <fieldset className={styles.fieldGroup}>
                  <legend className={styles.label}>Entry period<Req /></legend>
                  <div className={styles.fieldPair}>
                    {[
                      ["startDate", "Opens"],
                      ["endDate", "Closes"],
                    ].map(([key, label]) => (
                      <div key={key} className={styles.field}>
                        <label className={styles.subLabel} htmlFor={errorFieldId(key)}>{label}</label>
                        <input id={errorFieldId(key)} type="datetime-local" className={cls(key)} value={form[key]} onChange={(e) => set(key, e.target.value)} aria-invalid={!!errors[key]} disabled={published} />
                        <FieldError message={errors[key]} />
                      </div>
                    ))}
                  </div>
                </fieldset>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor={errorFieldId("revealDate")}>Draw date<Req /></label>
                  <input id={errorFieldId("revealDate")} type="datetime-local" className={cls("revealDate")} value={form.revealDate} onChange={(e) => set("revealDate", e.target.value)} aria-invalid={!!errors.revealDate} disabled={published} />
                  <FieldError message={errors.revealDate} />
                </div>
                </>
              )}
            </FormSection>

            <FormSection icon={Store} title="Stores & entries" hint="Where customers can enter" id="ld-sec-stores" locked={published}>
                <fieldset className={styles.fieldGroup} id={errorFieldId("stores")} tabIndex={-1}>
                  <legend className={styles.srOnly}>Participating stores</legend>
                  {published ? (
                    <span className={wz.chips}>
                      {storeNames.map((name) => <span key={name} className={wz.storeChip}><Store size={14} aria-hidden="true" />{name}</span>)}
                    </span>
                  ) : stores === null || storeList.length === 0 ? (
                    <p className={`${styles.metaLine} ${errors.stores ? styles.metaLineError : ""}`}>
                      <Store size={16} aria-hidden="true" />
                      <span>{!published && stores === null ? "Loading your stores…" : storeNames.length ? storeNames.join(", ") : "You have no active stores."}</span>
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
                  {takesQr && form.requireLocation && unlocated.length > 0 && !errors.stores && (
                    <p className={styles.notice} role="note">No map location for {unlocated.join(", ")}, so the GPS check can&rsquo;t pass there.</p>
                  )}
                </fieldset>
                <fieldset className={styles.fieldGroup}>
                  <legend className={styles.label}>Entries per customer<Req /></legend>
                  <div className={styles.choiceColumn} role="radiogroup" aria-label="Entries per customer">
                    {[
                      ["one_per_customer", "One entry per customer", "Each mobile number enters once, at any of the stores. Recommended."],
                      ["one_per_bill", "One entry per bill", "Customers type their bill amount, and each new bill (with a fresh QR scan) is another entry, so regular shoppers get more chances. Each person still wins at most once."],
                    ].map(([value, label, hint]) => (
                      <label key={value} className={styles.plainCheck}>
                        <input type="radio" name="ld-entry-rule" checked={form.entryRule === value} onChange={() => { set("entryRule", value); clearError("minBillAmount"); }} disabled={published} />
                        <span><strong>{label}</strong><span className={styles.choiceHint}>{hint}</span></span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {(counterEntries || form.entryRule === "one_per_bill") && <div className={styles.field}>
                  <label className={styles.label} htmlFor={errorFieldId("minBillAmount")}>Minimum bill amount<Req /></label>
                  <div className={styles.moneyInput}>
                    <span>₹</span>
                    <input id={errorFieldId("minBillAmount")} className={cls("minBillAmount")} inputMode="numeric" value={form.minBillAmount} onChange={(e) => set("minBillAmount", e.target.value)} onBlur={() => minBillValid && set("minBillAmount", formatNumber(parseAmount(minBillText)))} placeholder="1,000" aria-invalid={!!errors.minBillAmount} disabled={published} />
                  </div>
                  <p className={styles.hint} style={{ margin: 0 }}>Smaller bills can&rsquo;t enter. Enter 0 to accept any bill.</p>
                  <FieldError message={errors.minBillAmount} />
                </div>}
            </FormSection>

            {takesQr && (
              <FormSection icon={ClipboardList} title="Customer entry form" hint="Name, WhatsApp number and email are always asked. Ask for more only if you need it." id="ld-sec-form">
                <fieldset className={styles.fieldGroup}>
                  <legend className={styles.srOnly}>Customer entry form</legend>
                  <div className={styles.fieldPair}>
                    {[
                      ["gender", "Gender"],
                      ["dateOfBirth", "Date of birth"],
                    ].map(([key, label]) => (
                      <div key={key} className={styles.field}>
                        <label className={styles.subLabel} htmlFor={`ld-field-${key}`}>{label}</label>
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
                </fieldset>
              </FormSection>
            )}
          </div>
        )}

        {step === 2 && (
          <div className={styles.stack}>
            {levels.map(({ key: levelKey, rank, level, index }) => (
              <LevelCard
                key={levelKey}
                levelKey={levelKey}
                rank={rank}
                level={level}
                errors={errors}
                onChange={(k, v) => setLevel(levelKey, k, v)}
                onTidy={(k) => tidyLevel(levelKey, k)}
                onPickImage={(file) => pickImage(levelKey, file)}
                imageBusy={imageBusy === levelKey}
                onRemove={index === undefined ? undefined : () => requestRemoveSmaller(index)}
                // Removing renumbers the prizes after it, so wait for a picture that is still being added.
                removeDisabled={imageBusy !== null}
              />
            ))}
            {form.smaller.length < MAX_SMALLER_PRIZES ? (
              <button type="button" className={styles.addLevel} onClick={addSmaller}>
                <CirclePlus size={18} aria-hidden="true" />Add More Prizes
              </button>
            ) : (
              <p className={styles.hint}>A draw can have up to {MAX_SMALLER_PRIZES + 3} prize levels.</p>
            )}
            {totalValue > 0 && (
              <div className={styles.alloc}>
                <div className={styles.allocTop}>
                  <span>Total prize cost</span>
                  <b>{formatINR(totalValue)} · {formatNumber(totalWinners)} winner{totalWinners === 1 ? "" : "s"}</b>
                </div>
              </div>
            )}
          </div>
        )}

        {step === 3 && (
          <div className={styles.reviewPage}>
            {/* The draw type can't change once published, so it leads the review on its own card, with the tick that confirms it. */}
            {!published && <div className={styles.publishCheck}>
              <section id={errorFieldId("typeAcknowledged")} tabIndex={-1} className={`${styles.typeCard} ${errors.typeAcknowledged ? styles.typeCardError : ""}`} aria-labelledby="ld-review-type">
                <div className={styles.typeCardHead}>
                  <span className={styles.typeCardIcon}><DrawIcon size={24} aria-hidden="true" /></span>
                  <h2 className={styles.typeCardName} id="ld-review-type">{DRAW_TYPE_LABEL[form.drawType]}</h2>
                  <button type="button" className={styles.textLink} onClick={() => goTo(1)}>Change</button>
                </div>
                <label className={`${styles.plainCheck} ${errors.typeAcknowledged ? styles.plainCheckError : ""}`}>
                  <input type="checkbox" checked={form.typeAcknowledged} onChange={(e) => set("typeAcknowledged", e.target.checked)} aria-invalid={!!errors.typeAcknowledged} />
                  <span>The draw type can&rsquo;t be changed after publishing.</span>
                </label>
              </section>
              <FieldError message={errors.typeAcknowledged} />
            </div>}

            {/* Each part has a title with an Edit link above its card. Details: as the Figma "Campaign Details" card. */}
            <section aria-labelledby="ld-review-details">
              <div className={styles.listHead}>
                <h2 className={styles.listTitle} id="ld-review-details">Details</h2>
                <button type="button" className={styles.textLink} onClick={() => goTo(1)}>Edit</button>
              </div>
              <section className={styles.summaryCard} aria-labelledby="ld-review-name">
              <div className={styles.summaryTitle}>
                <h3 className={styles.summaryName} id="ld-review-name">{form.name.trim()}</h3>
              </div>
              {description && <p className={styles.summaryDesc}>{description}</p>}
              <dl className={styles.factGrid}>
                <div><dt>Entries</dt><dd>{formatDay(start)} – {formatDay(end)}</dd></div>
                <div><dt>Draw</dt><dd>{formatDayTime(reveal).replace(/^\w+, /, "")}</dd></div>
                <div><dt>Stores</dt><dd>{storeNames.length}</dd></div>
                {String(form.entryTarget || "").trim() && <div><dt>Entry target</dt><dd>{formatNumber(parseAmount(form.entryTarget))}</dd></div>}
                {(counterEntries || form.entryRule === "one_per_bill") && <div><dt>Min. bill</dt><dd>{parseAmount(form.minBillAmount) > 0 ? `₹${formatNumber(parseAmount(form.minBillAmount))}` : "Any bill"}</dd></div>}
                <div><dt>Entries</dt><dd>{form.entryRule === "one_per_bill" ? "One per bill" : "One per customer, by QR"}</dd></div>
                {takesQr && <div><dt>GPS check</dt><dd>{form.requireLocation ? "On" : "Off"}</dd></div>}
              </dl>
              {storeNames.length > 0 && <p className={styles.summaryDesc}>{storeNames.join(", ")}</p>}
              {form.bannerUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.bannerReview} src={form.bannerUrl} alt="Banner" />
              )}
            </section>
          </section>

            <section aria-labelledby="ld-review-prizes">
              <div className={styles.listHead}>
                <h2 className={styles.listTitle} id="ld-review-prizes">Prizes</h2>
                <button type="button" className={styles.textLink} onClick={() => goTo(2)}>Edit</button>
              </div>
              {/* Rows as the Figma "Reward Distribution" list: icon or picture, name over level, total on the right. */}
              <ul className={styles.rowList}>
                {levels.map((l) => {
                  const value = parseAmount(l.level.prizeValue);
                  const Icon = LEVEL_ICON[l.rank] || Gift;
                  return (
                    <li key={l.key} className={styles.row}>
                      {l.level.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className={styles.rowIcon} src={l.level.imageUrl} alt="" />
                      ) : (
                        <span className={styles.rowIcon}><Icon size={20} aria-hidden="true" /></span>
                      )}
                      <span className={styles.rowMain}>
                        <strong>{l.level.prizeDescription.trim()}</strong>
                        <span>{prizeLevelLabel(l.rank)}</span>
                      </span>
                      <span className={styles.rowSide}>
                        <strong>{formatINR(value * l.quantity)}</strong>
                        <span>{formatNumber(l.quantity)} × {formatINR(value)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className={`${styles.summaryPool} ${styles.poolAfterList}`}>
                <span>Prize pool</span>
                <strong>{formatINR(totalValue)}</strong>
                <span className={styles.summaryPoolSub}>{formatNumber(totalWinners)} winner{totalWinners === 1 ? "" : "s"}</span>
              </div>
            </section>

            {!published && <div className={styles.publishCheck}>
              <label id={errorFieldId("confirmed")} tabIndex={-1} className={`${styles.plainCheck} ${errors.confirmed ? styles.plainCheckError : ""}`}>
                <input type="checkbox" checked={form.confirmed} onChange={(e) => set("confirmed", e.target.checked)} aria-invalid={!!errors.confirmed} />
                <span>I&rsquo;ll give these prizes to the winners.</span>
              </label>
              <FieldError message={errors.confirmed} />
            </div>}
          </div>
        )}

        <div className={`${styles.wizardFoot} ${wz.foot}`}>
          {step === 1 ? (
            <button type="button" className={`${styles.secondaryButton} ${styles.mobileOnly}`} onClick={requestLeave}>Cancel</button>
          ) : (
            <button type="button" className={styles.secondaryButton} onClick={() => goTo(step - 1)}><ArrowLeft size={16} aria-hidden="true" />Back</button>
          )}
          {step < STEPS.length ? (
            <button type="button" className={styles.primaryButton} onClick={() => goTo(step + 1)} disabled={step === 1 && stores === null}>Continue<ArrowRight size={16} aria-hidden="true" /></button>
          ) : (
            published ? (
              <button type="button" className={styles.primaryButton} disabled={saving !== ""} onClick={() => save(false)}>{saving ? "Saving…" : "Save changes"}</button>
            ) : (
              <div className={styles.actions}>
                <button type="button" className={styles.secondaryButton} disabled={saving !== ""} onClick={() => save(false)}>{saving === "draft" ? "Saving…" : editId ? "Save draft" : "Save as draft"}</button>
                <button type="button" className={styles.primaryButton} disabled={saving !== "" || !form.typeAcknowledged || !form.confirmed} onClick={() => save(true)}>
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
            {resume.savedAt ? ` · saved ${formatDayTime(resume.savedAt)}` : ""} · step {resume.step} of {STEPS.length}
          </p>
        )}
      </Sheet>
    </div>
  );
}
