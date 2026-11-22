"use client";

import React from "react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import DrawWizard from "@/components/luckyDraw/DrawWizard";

export default function NewLuckyDrawPage() {
  return (
    <FlagGate>
      <DrawWizard />
    </FlagGate>
  );
}
