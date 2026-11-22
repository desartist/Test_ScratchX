"use client";

import React from "react";
import { useParams } from "next/navigation";
import FlagGate from "@/components/luckyDraw/FlagGate";
import DrawWizard from "@/components/luckyDraw/DrawWizard";

/** Edits a draft (anything) or a published draw before its draw runs (name, banner, prizes, entry form). */
export default function EditLuckyDrawPage() {
  const { id } = useParams();
  return (
    <FlagGate>
      <DrawWizard editId={id} />
    </FlagGate>
  );
}
