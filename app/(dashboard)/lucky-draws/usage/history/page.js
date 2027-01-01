"use client";

import React from "react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import HistoryPage from "@/components/luckyDraw/addon/HistoryPage";

export default function LuckyDrawHistoryPage() {
  return (
    <FlagGate addon>
      <HistoryPage />
    </FlagGate>
  );
}
