"use client";
import React, { useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import SocialIcon from "@/components/common/SocialIcon";
import { SOCIAL_PLATFORMS, SOCIAL_LINK_MAX_LENGTH, normalizeSocialLinks } from "@/lib/brandLinks";
import styles from "./SettingsSocialLinksCard.module.css";

const toForm = (links) =>
  Object.fromEntries(SOCIAL_PLATFORMS.map(({ id }) => [id, links?.[id] || ""]));

// Retailer (Merchant) card — their Instagram, YouTube and Facebook pages,
// shown to their customers as "Follow us for offers & updates" on the
// Instant Win reward screens. Every link is optional.
export default function SettingsSocialLinksCard({ socialLinks: initialLinks }) {
  const [isEditing, setIsEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [errorField, setErrorField] = useState(null);
  const [success, setSuccess] = useState(false);

  // Last-saved links, shown in view mode (updated from the save response).
  const [links, setLinks] = useState(() => toForm(initialLinks));
  const [form, setForm] = useState(() => toForm(initialLinks));

  const savedPlatforms = SOCIAL_PLATFORMS.filter(({ id }) => links[id]);

  const handleSave = async () => {
    setError(null);
    setErrorField(null);
    setSuccess(false);

    // Same check as the server, for an instant message.
    const checked = normalizeSocialLinks(form);
    if (checked.error) {
      setError(checked.error);
      setErrorField(checked.field);
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/settings/social-links", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(checked.links),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setErrorField(json.field || null);
        throw new Error(json.error || "Failed to save social media links");
      }

      const saved = toForm(json.socialLinks);
      setLinks(saved);
      setForm(saved);
      setIsEditing(false);
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
    setError(null);
    setErrorField(null);
    setForm(links);
  };

  return (
    <div className={styles.card}>
      <h3>Social Media</h3>

      {success && (
        <div className={styles.successMessage}>
          <CheckCircle2 size={16} />
          Social media links updated
        </div>
      )}
      {error && (
        <div className={styles.errorMessage} role="alert">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      {!isEditing && savedPlatforms.length > 0 && (
        <div className={styles.viewMode}>
          {savedPlatforms.map(({ id, label }) => (
            <div key={id} className={styles.linkItem}>
              <span className={styles.linkIcon}><SocialIcon id={id} /></span>
              <span className={styles.linkText}>
                <span className={styles.label}>{label}</span>
                <a href={links[id]} target="_blank" rel="noopener noreferrer" className={styles.linkUrl}>
                  {links[id].replace(/^https:\/\//, "")}
                </a>
              </span>
            </div>
          ))}
          <button onClick={() => setIsEditing(true)} className={styles.editBtn}>
            Edit Social Media
          </button>
        </div>
      )}

      {isEditing && (
        <div className={styles.editMode}>
          <p className={styles.hint}>
            Your customers see these on the reward screen after they scratch, as
            &ldquo;Follow us for offers &amp; updates&rdquo;. Add any that apply; leave the rest blank.
          </p>

          {SOCIAL_PLATFORMS.map(({ id, label, example }) => (
            <React.Fragment key={id}>
              <label htmlFor={`social-${id}`}>{label}</label>
              <input
                id={`social-${id}`}
                type="url"
                inputMode="url"
                autoComplete="off"
                placeholder={example}
                maxLength={SOCIAL_LINK_MAX_LENGTH}
                value={form[id]}
                onChange={(e) => {
                  setForm({ ...form, [id]: e.target.value });
                  if (errorField === id) { setError(null); setErrorField(null); }
                }}
                className={`${styles.input} ${errorField === id ? styles.inputError : ""}`}
                aria-invalid={errorField === id}
              />
            </React.Fragment>
          ))}

          <div className={styles.buttonGroup}>
            <button className={styles.saveBtn} onClick={handleSave} disabled={loading}>
              {loading ? "Saving..." : "Save Social Media"}
            </button>
            <button className={styles.cancelBtn} onClick={handleCancel} disabled={loading}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {!isEditing && savedPlatforms.length === 0 && (
        <div className={styles.emptyState}>
          <p>No social media links added yet</p>
          <button onClick={() => setIsEditing(true)} className={styles.editBtn}>
            Add Social Media
          </button>
        </div>
      )}
    </div>
  );
}
