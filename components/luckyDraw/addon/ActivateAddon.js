"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthContext } from "@/components/auth/AuthContext";
import { luckyDrawAddonQueryKey, useLuckyDrawAddonQuery } from "@/hooks/queries/useLuckyDrawAddonQuery";
import { api } from "@/lib/luckyDraw/clientApi";
import { ADDON_PATH, USAGE_PATH, ActivatedScreen, CodeScreen, FailedScreen, LoadingScreen, NoticeScreen, NumberScreen, OfferScreen } from "./AddonScreens";

/** Whole seconds until `until`, counting down by itself. */
function useSecondsLeft(until, from) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!until) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - Math.max(now, from)) / 1000)) : 0;
}

// The offer changed under the page (it closed, a plan ended, another tab activated it): look again.
const STATE_CODES = ["OFFER_CLOSED", "OFFER_NOT_OPEN", "NOT_NEEDED", "NO_PLAN", "NO_PHONE"];

/**
 * Activating the Lucky Draw add-on: offer → registered number → code and terms → activated. The step
 * is in the address, so the phone's Back button goes one step back. Everything that counts is decided
 * by the server; this page never sends a number, a date or an amount.
 */
export default function ActivateAddon() {
  const router = useRouter();
  const step = useSearchParams().get("step");
  const queryClient = useQueryClient();
  const { account } = useAuthContext();
  const { data: status, error: loadError, refetch, isFetching } = useLuckyDrawAddonQuery();

  const [sent, setSent] = useState(null); // { at, resendAt }: a code is on its way
  const [code, setCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(""); // "send" | "activate"
  const [problem, setProblem] = useState(null); // { message, support }
  const [just, setJust] = useState(false);
  const codeInput = useRef(null);
  const secondsLeft = useSecondsLeft(sent?.resendAt, sent?.at);

  // Counted once per business, for the admin's numbers. It doesn't matter when this fails.
  const viewing = status?.state === "eligible";
  useEffect(() => {
    if (viewing) api("/api/lucky-draws/addon/viewed", { method: "POST" }).catch(() => {});
  }, [viewing]);

  // Activated earlier: their page is Plan & Usage.
  const activated = ["active", "no_credits"].includes(status?.state);
  const moveOn = activated && !just;
  useEffect(() => {
    if (moveOn) router.replace(USAGE_PATH);
  }, [moveOn, router]);

  const waitFor = (seconds) => {
    const at = Date.now();
    setSent({ at, resendAt: at + seconds * 1000 });
  };
  const toCode = () => router.push(`${ADDON_PATH}?step=code`);

  function failed(error) {
    if (STATE_CODES.includes(error.code)) refetch();
    setProblem({ message: error.message, support: error.code === "CODE_NOT_SENT" });
  }

  async function sendCode() {
    setBusy("send");
    setProblem(null);
    try {
      const result = await api("/api/lucky-draws/addon/code", { method: "POST" });
      if (result.activated) {
        await refetch();
        return;
      }
      waitFor(result.resendInSeconds);
      setCode("");
      if (step !== "code") toCode();
      else codeInput.current?.focus();
    } catch (error) {
      // Asked again within a minute, for example after a refresh: that code still works.
      if (error.code === "CODE_JUST_SENT") {
        waitFor(error.details?.resendInSeconds || 60);
        if (step !== "code") toCode();
      } else {
        failed(error);
      }
    } finally {
      setBusy("");
    }
  }

  async function activate() {
    setBusy("activate");
    setProblem(null);
    try {
      const activated = await api("/api/lucky-draws/addon/activate", { method: "POST", body: { code, acceptTerms: agreed } });
      setJust(true);
      queryClient.setQueryData(luckyDrawAddonQueryKey(account?.id || account?._id), activated);
      router.replace(ADDON_PATH);
    } catch (error) {
      failed(error);
      if (["CODE_INCORRECT", "CODE_EXPIRED"].includes(error.code)) {
        setCode("");
        codeInput.current?.focus();
      }
    } finally {
      setBusy("");
    }
  }

  if (!status) {
    if (loadError?.status === 403) return <NoticeScreen state="not_owner" />;
    if (loadError) return <FailedScreen message={loadError.message} onRetry={() => refetch()} busy={isFetching} />;
    return <LoadingScreen />;
  }
  if (activated) return just ? <ActivatedScreen status={status} /> : <LoadingScreen />;
  if (status.state !== "eligible") return <NoticeScreen key={status.state} state={status.state} untilDay={status.untilDay} />;

  // Without a code on its way (a refresh, a link) the code step starts at the number.
  if (step === "code" && sent) {
    return (
      <CodeScreen
        key="code"
        phone={status.phone}
        freeEntries={status.offer.freeEntries}
        code={code}
        onCode={(value) => {
          setCode(value);
          setProblem(null);
        }}
        agreed={agreed}
        onAgreed={setAgreed}
        secondsLeft={secondsLeft}
        onResend={sendCode}
        onSubmit={activate}
        busy={busy}
        error={problem?.message}
        support={problem?.support}
        inputRef={codeInput}
      />
    );
  }
  if (step === "number" || step === "code") {
    return (
      <NumberScreen
        key="number"
        phone={status.phone}
        businessName={status.businessName}
        busy={busy === "send"}
        error={problem?.message}
        onSend={() => (secondsLeft > 0 ? toCode() : sendCode())}
      />
    );
  }
  return (
    <OfferScreen
      key="offer"
      offer={status.offer}
      pricing={status.pricing}
      onActivate={() => {
        setProblem(null);
        router.push(`${ADDON_PATH}?step=number`);
      }}
    />
  );
}
