"use client";

import React, { Suspense } from "react";
import FlagGate from "@/components/luckyDraw/FlagGate";
import ActivateAddon from "@/components/luckyDraw/addon/ActivateAddon";
import { LoadingScreen } from "@/components/luckyDraw/addon/AddonScreens";

/** The Lucky Draw add-on: the offer, and activating it with a code. */
export default function LuckyDrawAddonPage() {
  return (
    <FlagGate addon>
      <Suspense fallback={<LoadingScreen />}>
        <ActivateAddon />
      </Suspense>
    </FlagGate>
  );
}
