import React from "react";
import SocialIcon from "@/components/common/SocialIcon";
import styles from "./FollowUs.module.css";

/**
 * "Follow us for offers & updates" — the retailer's own social pages
 * (Settings → Social Media) on the customer screens: the Instant Win reward
 * screens and the Lucky Draw entry, ticket and draw pages.
 *
 * `links` is the checked list the public APIs return (lib/brandLinks.js
 * toSocialLinkList); nothing renders when it is empty.
 * `tone`: "light" for white pages, "dark" for the dark ones.
 */
export default function FollowUs({ links, tone = "light", className = "" }) {
  if (!Array.isArray(links) || links.length === 0) return null;
  return (
    <div className={`${styles.wrap} ${tone === "dark" ? styles.dark : ""} ${className}`}>
      <p className={styles.title}>Follow us for offers &amp; updates</p>
      <div className={styles.row}>
        {links.map((link) => (
          <a
            key={link.id}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.link}
            aria-label={link.label}
          >
            <SocialIcon id={link.id} />
          </a>
        ))}
      </div>
    </div>
  );
}
