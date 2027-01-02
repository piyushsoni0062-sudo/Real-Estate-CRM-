/**
 * Phone contacts.
 *
 * A web app can't read the phone's address book or notice a contact being
 * saved there, so we go the other way round:
 *  - saveToPhone(): after a lead is saved in the CRM, one tap hands the phone
 *    a contact card (vCard) and its "New contact" screen opens pre-filled.
 *  - pickPhoneContacts(): on Android Chrome the Contact Picker lets the user
 *    choose contacts from the phone to add as CRM leads. iPhone has no picker.
 */

export interface PhoneContact {
  name: string;
  mobile: string;
  project?: string | null;
  note?: string | null;
  leadUrl?: string;
}

const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/[,;]/g, (m) => `\\${m}`);

/** 10-digit Indian mobile from whatever the phone or form gives us. */
export function tenDigits(m: string) {
  const d = m.replace(/\D/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}

export function buildVCard(c: PhoneContact) {
  const name = c.name.trim() || "Lead";
  const display = c.project ? `${name} (${c.project})` : name;
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${esc(display)}`,
    `N:${esc(display)};;;;`,
    `TEL;TYPE=CELL:+91${tenDigits(c.mobile)}`,
    "ORG:Vrindavan Property Hub — Lead",
  ];
  const note = [c.note, c.leadUrl && `CRM: ${c.leadUrl}`].filter(Boolean).join("\n");
  if (note) lines.push(`NOTE:${esc(note)}`);
  if (c.leadUrl) lines.push(`URL:${c.leadUrl}`);
  lines.push("END:VCARD");
  return lines.join("\r\n");
}

const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Must be called straight from a tap (phones only allow it then). */
export async function saveToPhone(c: PhoneContact): Promise<"shared" | "downloaded" | "cancelled"> {
  const text = buildVCard(c);
  const fileName = `${(c.name.trim() || "lead").replace(/[^\w\s-]/g, "").slice(0, 40) || "lead"}.vcf`;
  const file = new File([text], fileName, { type: "text/vcard" });

  // iPhone (and installed apps): the share sheet shows the contact card with "Add to Contacts".
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (isIOS() && nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: c.name });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  // Android and computers: opening the .vcf opens the Contacts app's import screen.
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "downloaded";
}

type ContactsApi = {
  select: (props: string[], opts: { multiple: boolean }) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
};

export const canPickContacts = () =>
  typeof navigator !== "undefined" && "contacts" in navigator && "ContactsManager" in window;

/** Android Chrome only. Returns the chosen contacts that have a valid Indian mobile. */
export async function pickPhoneContacts(): Promise<Array<{ name: string; mobile: string }>> {
  const api = (navigator as Navigator & { contacts?: ContactsApi }).contacts;
  if (!api) return [];
  const picked = await api.select(["name", "tel"], { multiple: true });
  const out: Array<{ name: string; mobile: string }> = [];
  for (const p of picked) {
    const mobile = (p.tel ?? []).map(tenDigits).find((t) => /^[6-9]\d{9}$/.test(t));
    if (mobile) out.push({ name: (p.name?.[0] ?? "").trim(), mobile });
  }
  return out;
}
