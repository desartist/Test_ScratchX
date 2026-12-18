import { IS_DEMO } from "@/lib/demoMode";

/** Opens a WhatsApp chat (wa.me) with the message. Does nothing on demo.thescratchx.com. */
export function openWhatsApp(number, message) {
  if (IS_DEMO) return false;
  const phone = number.replace(/\D/g, "");
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  window.open(url, "_blank");
}
