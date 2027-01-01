"use client";

import React from "react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import DrawWizard from "@/components/luckyDraw/DrawWizard";
import NeedsAddon from "@/components/luckyDraw/addon/NeedsAddon";

export default function NewLuckyDrawPage() {
  return (
    <FlagGate>
      <NeedsAddon>
        <DrawWizard />
      </NeedsAddon>
    </FlagGate>
  );
}
