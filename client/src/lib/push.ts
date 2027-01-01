import { api, type ApiResponse } from "./api";

export type PushState =
  | "unsupported" // browser has no Web Push
  | "ios-install" // iPhone/iPad Safari: must be added to Home Screen first
  | "disabled" // server has no VAPID keys
  | "denied" // user blocked notifications for this site
  | "off" // allowed-able, not subscribed on this device
  | "on"; // this device receives push

const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
export const isIOS = /iphone|ipad|ipod/i.test(ua) || (ua.includes("Mac") && "ontouchend" in document);
export const isStandalone =
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

const supported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

let configCache: { enabled: boolean; publicKey: string | null; devices: number } | null = null;
async function config(force = false) {
  if (!configCache || force) {
    configCache = (await api.get<ApiResponse<typeof configCache>>("/push/config")).data.data;
  }
  return configCache!;
}

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ?? (await navigator.serviceWorker.ready);
}

export async function getPushState(): Promise<PushState> {
  if (isIOS && !isStandalone) return "ios-install";
  if (!supported()) return "unsupported";
  const cfg = await config().catch(() => null);
  if (!cfg?.enabled || !cfg.publicKey) return "disabled";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? "on" : "off";
}

async function save(sub: PushSubscription) {
  const json = sub.toJSON();
  await api.post("/push/subscribe", { endpoint: json.endpoint, keys: json.keys });
}

/** Must be called from a click/tap (browsers require a user gesture). */
export async function enablePush(): Promise<PushState> {
  if (isIOS && !isStandalone) return "ios-install";
  if (!supported()) return "unsupported";
  const cfg = await config(true);
  if (!cfg.enabled || !cfg.publicKey) return "disabled";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
    });
  }
  await save(sub);
  return "on";
}

export async function disablePush(): Promise<void> {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api.post("/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
}

export async function sendTestPush(): Promise<number> {
  return (await api.post<ApiResponse<{ sent: number }>>("/push/test")).data.data.sent;
}

/**
 * After login: if this device already allowed notifications, re-register its
 * subscription for the signed-in user (keeps shared phones pointed at the right person).
 */
export async function syncPushSubscription(): Promise<void> {
  try {
    if (!supported() || Notification.permission !== "granted") return;
    const cfg = await config(true);
    if (!cfg.enabled || !cfg.publicKey) return;
    const reg = await registration();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }
    await save(sub);
  } catch {
    /* best effort */
  }
}
