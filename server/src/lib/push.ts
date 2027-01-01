import crypto from "crypto";
import webpush from "web-push";
import { prisma } from "./prisma";

/**
 * Web Push (browser / installed PWA notifications on Android, iPhone 16.4+ home-screen
 * app, Windows, macOS). Needs VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY in the environment;
 * without them push is silently disabled and only in-app notifications are kept.
 */
const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || "";
const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || "";
const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:admin@example.com";

export const pushEnabled = !!publicKey && !!privateKey;
if (pushEnabled) webpush.setVapidDetails(subject, publicKey, privateKey);

export function vapidPublicKey() {
  return pushEnabled ? publicKey : null;
}

export function hashEndpoint(endpoint: string) {
  return crypto.createHash("sha256").update(endpoint).digest("hex");
}

export interface PushPayload {
  title: string;
  body?: string;
  link?: string;
  tag?: string;
  /** Extra action button, e.g. a tel: link for call reminders. */
  call?: string;
}

/** Sends to every registered device of the user; prunes dead subscriptions. */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<number> {
  if (!pushEnabled) return 0;
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 60 * 60 * 12, urgency: "high", topic: payload.tag?.slice(0, 32).replace(/[^A-Za-z0-9_-]/g, "") || undefined }
        );
        sent++;
        await prisma.pushSubscription
          .update({ where: { id: s.id }, data: { lastUsedAt: new Date() } })
          .catch(() => {});
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
        } else {
          console.error("Push send failed:", code, (err as Error).message);
        }
      }
    })
  );
  return sent;
}
