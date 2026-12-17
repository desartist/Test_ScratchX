"use client";

// Rows of { state, name } for region districts and territory cities. The state is
// a fixed list (restricted to `states` when given), so names stay consistent and the
// server's overlap check can match them.
import React from "react";
import { Plus, X } from "lucide-react";
import { INDIAN_STATES } from "@/lib/network/indianStates";
import styles from "./adminNetwork.module.css";

export default function PlacesEditor({ label, hint, noun, places, onChange, states = INDIAN_STATES }) {
  const update = (index, key, value) => onChange(places.map((p, i) => (i === index ? { ...p, [key]: value } : p)));
  const remove = (index) => onChange(places.filter((_, i) => i !== index));
  const add = () => onChange([...places, { state: states.length === 1 ? states[0] : "", name: "" }]);

  return (
    <div className={styles.field}>
      <span className={styles.label}>{label}</span>
      {hint && <p className={styles.hint}>{hint}</p>}
      {places.map((place, index) => (
        <div key={index} className={styles.placeRow}>
          <select
            className={styles.select}
            aria-label={`State for ${noun} ${index + 1}`}
            value={place.state}
            onChange={(e) => update(index, "state", e.target.value)}
          >
            <option value="">State</option>
            {states.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <input
            className={styles.input}
            aria-label={`${noun} ${index + 1} name`}
            placeholder={`${noun[0].toUpperCase()}${noun.slice(1)} name`}
            value={place.name}
            onChange={(e) => update(index, "name", e.target.value)}
          />
          <button type="button" className={styles.iconButton} onClick={() => remove(index)} aria-label={`Remove ${noun} ${index + 1}`}>
            <X size={16} />
          </button>
        </div>
      ))}
      <button type="button" className={styles.secondaryButton} style={{ width: "fit-content" }} onClick={add}>
        <Plus size={15} /> Add {noun}
      </button>
    </div>
  );
}
