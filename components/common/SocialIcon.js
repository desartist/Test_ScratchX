import React from "react";

// Outline icons for the social platforms in lib/brandLinks.js — used on the
// customer reward screens and in Settings → Social Media.
export default function SocialIcon({ id, size = 18 }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  };
  if (id === "instagram") {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
      </svg>
    );
  }
  if (id === "youtube") {
    return (
      <svg {...common}>
        <rect x="2.5" y="5" width="19" height="14" rx="4" />
        <path d="M10 9.2v5.6l4.8-2.8z" />
      </svg>
    );
  }
  if (id === "facebook") {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <path d="M15.5 7.5h-1.6A2.4 2.4 0 0 0 11.5 10v11M9 12.5h5.5" />
      </svg>
    );
  }
  return null;
}
