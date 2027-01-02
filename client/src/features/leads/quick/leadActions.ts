import { useSyncExternalStore } from "react";

/**
 * One place that opens the quick lead sheets (call result, Interested,
 * Not Interested, Junk) from anywhere: a lead card, the lead page, or the
 * call tracker when the caller comes back from the dialer.
 */

export type LeadActionKind = "result" | "interested" | "not_interested" | "junk";

export interface QuickLead {
  id: string;
  name: string;
  mobile: string;
  projectId?: string | null;
  propertyType?: string | null;
  propertySize?: string | null;
  budget?: string | number | null;
  requirement?: string | null;
  assignedToId?: string | null;
}

export interface LeadAction {
  kind: LeadActionKind;
  lead: QuickLead;
  /** The timeline entry made when Call was tapped; the result is written onto it. */
  activityId?: string;
  /** Approximate call length, worked out from the time spent in the dialer. */
  durationSec?: number;
  /** Came from a call (shows "Call kaisi rahi?" wording). */
  afterCall?: boolean;
}

let current: LeadAction | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openLeadAction(action: LeadAction) {
  current = action;
  emit();
}
export function closeLeadAction() {
  current = null;
  emit();
}
export function useLeadAction() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current
  );
}

/** Lead names from ad forms are often blank or the same for everyone. */
export function isGenericName(name: string | null | undefined) {
  const n = (name ?? "").trim();
  if (n.length < 2) return true;
  if (/^[\d\s+()-]+$/.test(n)) return true;
  return /^(meta|fb|facebook|insta(gram)?|google|ads?|new|unknown|no name|customer|client)?\s*(ad\s*)?lead\s*[-#:]?\s*\d*$/i.test(n) || /^(unknown|no name|na|n\/a|test)$/i.test(n);
}

/** 9876543210 → 98765 43210 */
export function prettyMobile(m: string) {
  const d = m.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : m;
}

/** "Aaj 10:32 AM", "Kal 6:05 PM", "3 Jan, 11:00 AM" */
export function callTime(value: string | Date) {
  const d = new Date(value);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return `Aaj ${time}`;
  if (d.toDateString() === y.toDateString()) return `Kal ${time}`;
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${time}`;
}

/** "abhi", "12 min pehle", "3 ghante pehle", "2 din pehle" */
export function agoHi(value: string | Date) {
  const s = Math.floor((Date.now() - new Date(value).getTime()) / 1000);
  if (s < 60) return "abhi";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min pehle`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ghante pehle`;
  const days = Math.floor(h / 24);
  if (days < 30) return `${days} din pehle`;
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export type FuPreset = { key: string; label: string };
export const FOLLOW_UP_PRESETS: FuPreset[] = [
  { key: "2h", label: "2 ghante baad" },
  { key: "evening", label: "Aaj shaam 6" },
  { key: "tomorrow", label: "Kal 11 baje" },
  { key: "3d", label: "3 din baad" },
  { key: "week", label: "1 hafte baad" },
];

export function presetDate(key: string): Date | null {
  const d = new Date();
  if (key === "1h") return new Date(Date.now() + 3600_000);
  if (key === "2h") return new Date(Date.now() + 2 * 3600_000);
  if (key === "evening") {
    d.setHours(18, 0, 0, 0);
    return d.getTime() > Date.now() + 15 * 60_000 ? d : new Date(d.getTime() + 86400_000);
  }
  const days = key === "tomorrow" ? 1 : key === "3d" ? 3 : key === "week" ? 7 : 0;
  if (!days) return null;
  d.setDate(d.getDate() + days);
  d.setHours(11, 0, 0, 0);
  return d;
}

/** datetime-local value in the device's time zone */
export const toLocalInput = (d: Date) => {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
