import { redirect } from "next/navigation";

// The old Upgrade page could not take payments. Plans are bought on /subscription, which leads to the
// working checkout. This address stays because emails already sent link to it.
export default function UpgradePage() {
  redirect("/subscription");
}
