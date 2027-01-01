"use client";

import React from "react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import UsagePage from "@/components/luckyDraw/addon/UsagePage";

export default function LuckyDrawUsagePage() {
  return (
    <FlagGate addon>
      <UsagePage />
    </FlagGate>
  );
}
