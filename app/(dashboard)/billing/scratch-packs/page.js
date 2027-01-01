import { redirect } from "next/navigation";
import { RENEW_PATH } from "@/lib/planRenewal";

// Scratch packs can't be bought: a plan is renewed on the Subscription page. This address stays because
// emails and alerts already sent link to it.
export default function ScratchPacksPage() {
  redirect(RENEW_PATH);
}
