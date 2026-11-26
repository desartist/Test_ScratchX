"use client";

import Link from "next/link";
import React, { useState } from "react";
import { AlertTriangle, Calculator, CheckCircle2, ChevronLeft, Coins, Dices, Percent, Plus, Receipt, TrendingUp, Trophy, Users, Wallet } from "lucide-react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import FieldError from "@/components/luckyDraw/FieldError";
import { levelIcon } from "@/components/luckyDraw/icons";
import { CALCULATOR_DEFAULTS, billIncrease, formatINR, formatNumber, parseAmount, planBudget, planEntries, prizePoolSummary } from "@/lib/luckyDraw/calculator";
import { prizeLevelLabel } from "@/lib/luckyDraw/display";
import styles from "../luckyDraws.module.css";
import list from "../list.module.css";
import c from "./calculator.module.css";

/** Keeps what the owner typed but shows digits grouped the Indian way once they leave the field. */
const tidy = (value) => (parseAmount(value) ? formatNumber(parseAmount(value)) : "");

function NumberField({ id, label, value, onChange, prefix, hint, invalid = false, error = "" }) {
  const input = (
    <input id={id} className={`${styles.input} ${invalid ? styles.inputError : ""}`} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => onChange(tidy(value))} aria-invalid={invalid} />
  );
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      {prefix ? <div className={styles.moneyInput}><span>{prefix}</span>{input}</div> : input}
      {hint && <p className={styles.hint}>{hint}</p>}
      <FieldError message={error} />
    </div>
  );
}

/** One step of the plan: a numbered card with an icon header (the wizard's section style). */
function PlanCard({ id, step, icon: Icon, title, hint, children }) {
  return (
    <section className={c.card} aria-labelledby={id}>
      <header className={c.cardHead}>
        <span className={c.cardIcon}><Icon size={18} aria-hidden="true" /></span>
        <span className={c.cardTitle}>
          <h2 id={id}><span className={c.stepNo}>{step}</span>{title}</h2>
          {hint && <span>{hint}</span>}
        </span>
      </header>
      <div className={c.cardBody}>{children}</div>
    </section>
  );
}

/** The sum behind a step, written out, with its answer picked out on the right. */
function Working({ children, answer }) {
  return (
    <div className={c.working}>
      <span className={c.workingSum}><Calculator size={15} aria-hidden="true" /><span>{children}</span></span>
      <strong className={c.workingAnswer}>{answer}</strong>
    </div>
  );
}

const tier = (rank) => c[`tier${rank}`];

function PrizeCalculator() {
  const [plan, setPlan] = useState(CALCULATOR_DEFAULTS);
  const set = (key, value) => setPlan((p) => ({ ...p, [key]: value }));
  const setLevel = (level, key, value) => setPlan((p) => ({ ...p, [level]: { ...p[level], [key]: value } }));

  const entries = planEntries(plan);
  const bills = billIncrease({ ...plan, entries: entries.entries });
  const budget = planBudget({ entries: entries.entries, spendPerEntry: plan.spendPerEntry });
  const pool = prizePoolSummary({ ...plan, entries: entries.entries, budget: budget.budget, extraSales: bills.extraSales });
  const campaignBillLow = bills.campaign > 0 && bills.perBill <= 0;
  const over = pool.budgetLeft != null && pool.budgetLeft < 0;
  const budgetLine = pool.budgetLeft == null ? "" : over ? `${formatINR(-pool.budgetLeft)} over your budget` : `${formatINR(pool.budgetLeft)} of your budget left`;
  // How much of the budget the prizes use, for the bar in the result.
  const used = budget.budget > 0 ? Math.min(100, Math.round((pool.totalCost * 100) / budget.budget)) : 0;

  const metrics = [
    { icon: Users, label: "Expected entries", value: formatNumber(entries.entries) },
    { icon: Wallet, label: "Budget", value: formatINR(budget.budget) },
    { icon: TrendingUp, label: "Extra sales", value: formatINR(bills.extraSales) },
    { icon: Percent, label: "Prizes vs extra sales", value: pool.shareOfExtraSales != null ? `${pool.shareOfExtraSales}%` : "—" },
    { icon: Dices, label: "Chance to win", value: pool.chanceOneIn != null ? `1 in ${formatNumber(pool.chanceOneIn)}` : "—" },
    { icon: Coins, label: "Prize cost per entry", value: pool.costPerEntry != null ? formatINR(pool.costPerEntry) : "—" },
  ];

  return (
    <div className={list.container}>
      <Link href="/lucky-draws" className={c.back}><ChevronLeft size={16} aria-hidden="true" />All lucky draws</Link>
      <div className={list.header}>
        <div>
          <h1 className={list.title}>Prize calculator</h1>
          <p className={list.subtitle}>Plan a prize pool that fits your footfall and budget</p>
        </div>
      </div>

      <div className={c.layout}>
        <div className={c.inputs}>
          <PlanCard id="calc-entries-title" step={1} icon={Users} title="Expected entries" hint="How many customers will enter">
            <div className={c.fields3}>
              <NumberField id="calc-walkins" label="Daily walk-ins" value={plan.dailyWalkIns} onChange={(v) => set("dailyWalkIns", v)} />
              <NumberField id="calc-extra" label="Extra footfall (%)" value={plan.extraPercent} onChange={(v) => set("extraPercent", v)} />
              <NumberField id="calc-days" label="Duration (days)" value={plan.days} onChange={(v) => set("days", v)} />
            </div>
            <Working answer={`${formatNumber(entries.entries)} entries`}>
              {formatNumber(entries.walkIns)}/day + {entries.extra}% = {formatNumber(entries.perDay)} × {formatNumber(entries.days)} days
            </Working>
          </PlanCard>

          <PlanCard id="calc-bill-title" step={2} icon={Receipt} title="Bill size" hint="How much more customers spend during the draw">
            <div className={c.fields2}>
              <NumberField id="calc-normal" label="Normal average bill" prefix="₹" value={plan.normalBill} onChange={(v) => set("normalBill", v)} />
              <NumberField id="calc-campaign" label="Campaign average bill" prefix="₹" value={plan.campaignBill} onChange={(v) => set("campaignBill", v)} invalid={campaignBillLow} error={campaignBillLow ? "Should be higher than the normal bill." : ""} />
            </div>
            <Working answer={`${formatINR(bills.extraSales)} extra sales`}>
              {formatINR(Math.max(0, bills.perBill))} more per bill × {formatNumber(entries.entries)} entries
            </Working>
          </PlanCard>

          <PlanCard id="calc-budget-title" step={3} icon={Wallet} title="Budget" hint="What you are happy to spend on each entry">
            <div className={c.fields2}>
              <NumberField id="calc-spend" label="Spend per entry" prefix="₹" value={plan.spendPerEntry} onChange={(v) => set("spendPerEntry", v)} />
            </div>
            <Working answer={`${formatINR(budget.budget)} budget`}>
              {formatNumber(entries.entries)} entries × {formatINR(budget.spendPerEntry)}
            </Working>
          </PlanCard>

          <PlanCard id="calc-pool-title" step={4} icon={Trophy} title="Prize pool" hint="The prizes and how many winners each">
            <ul className={c.levels}>
              {["grand", "second", "third"].map((level, i) => {
                const row = pool.levels[i];
                const Icon = levelIcon(row.rank);
                const name = prizeLevelLabel(row.rank);
                return (
                  <li key={level} className={c.level}>
                    <div className={c.levelHead}>
                      <span className={`${c.levelIcon} ${tier(row.rank)}`}><Icon size={18} aria-hidden="true" /></span>
                      <strong>{name}</strong>
                      <span className={c.levelTotal}>{row.total ? formatINR(row.total) : "—"}</span>
                    </div>
                    <div className={c.fields2}>
                      <div className={styles.field}>
                        <label className={styles.subLabel} htmlFor={`calc-${level}-qty`}>Winners</label>
                        {level === "grand" ? (
                          <input id={`calc-${level}-qty`} className={styles.input} value="1" disabled />
                        ) : (
                          <input id={`calc-${level}-qty`} className={styles.input} inputMode="numeric" value={plan[level].quantity} onChange={(e) => setLevel(level, "quantity", e.target.value)} />
                        )}
                      </div>
                      <div className={styles.field}>
                        <label className={styles.subLabel} htmlFor={`calc-${level}-value`}>Value each</label>
                        <div className={styles.moneyInput}>
                          <span>₹</span>
                          <input id={`calc-${level}-value`} className={styles.input} inputMode="numeric" value={plan[level].prizeValue} onChange={(e) => setLevel(level, "prizeValue", e.target.value)} onBlur={() => setLevel(level, "prizeValue", tidy(plan[level].prizeValue))} />
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </PlanCard>
        </div>

        <aside className={c.result} aria-live="polite" aria-labelledby="calc-result-title">
          <div className={c.hero}>
            <span className={c.heroLabel} id="calc-result-title">Total prize pool</span>
            <strong className={c.heroValue}>{formatINR(pool.totalCost)}</strong>
            <span className={c.heroSub}>{formatNumber(pool.totalWinners)} winner{pool.totalWinners === 1 ? "" : "s"}</span>
            {budget.budget > 0 && (
              <div className={c.budget}>
                <div className={`${c.budgetBar} ${over ? c.budgetBarOver : ""}`} aria-hidden="true"><span style={{ width: `${over ? 100 : used}%` }} /></div>
                <span className={`${c.budgetPill} ${over ? c.budgetPillOver : ""}`}>
                  {over ? <AlertTriangle size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
                  {budgetLine}
                </span>
              </div>
            )}
          </div>
          <dl className={c.metrics}>
            {metrics.map(({ icon: Icon, label, value }) => (
              <div key={label} className={c.metric}>
                <Icon size={16} aria-hidden="true" />
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <Link href="/lucky-draws/new" className={c.create}><Plus size={18} aria-hidden="true" />Create Lucky Draw</Link>
        </aside>
      </div>

      {/* The running answer, pinned at the bottom on phones so it stays in view while editing. */}
      <div className={`${styles.wizardFoot} ${styles.phoneFoot} ${styles.calcFoot}`}>
        <div>
          <strong>{formatINR(pool.totalCost)}</strong>
          <span className={over ? styles.calcFootOver : undefined}>{budgetLine || `${formatNumber(pool.totalWinners)} winners`}</span>
        </div>
        <Link href="/lucky-draws/new" className={styles.primaryButton}>Create</Link>
      </div>
    </div>
  );
}

export default function CalculatorPage() {
  return (
    <FlagGate>
      <PrizeCalculator />
    </FlagGate>
  );
}
