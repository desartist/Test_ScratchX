"use client";

import React from "react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import AddonTerms from "@/components/luckyDraw/addon/AddonTerms";

export default function LuckyDrawAddonTermsPage() {
  return (
    <FlagGate addon>
      <AddonTerms />
    </FlagGate>
  );
}
