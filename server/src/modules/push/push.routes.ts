import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { requireAuth } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { asyncHandler } from "../../middleware/error";
import { hashEndpoint, pushEnabled, sendPushToUser, vapidPublicKey } from "../../lib/push";
import { runReminders } from "../../jobs/reminders";

const router = Router();

// ---- GET /api/push/cron?key=… — reminder sweep for an external cron (no login) ----
router.get(
  "/cron",
  asyncHandler(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.query.key !== secret) {
      res.status(403).json({ success: false, message: "Forbidden" });
      return;
    }
    const result = await runReminders();
    res.json({ success: true, data: result });
  })
);

router.use(requireAuth);

// ---- GET /api/push/config — public key + this user's device count ----
router.get(
  "/config",
  asyncHandler(async (req, res) => {
    const devices = await prisma.pushSubscription.count({ where: { userId: req.user!.id } });
    res.json({ success: true, data: { enabled: pushEnabled, publicKey: vapidPublicKey(), devices } });
  })
);

const subBody = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(10).max(500), auth: z.string().min(4).max(200) }),
});

// ---- POST /api/push/subscribe — register this browser/device ----
router.post(
  "/subscribe",
  validate({ body: subBody }),
  asyncHandler(async (req, res) => {
    const { endpoint, keys } = req.body as z.infer<typeof subBody>;
    const endpointHash = hashEndpoint(endpoint);
    const data = {
      userId: req.user!.id,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: req.get("user-agent")?.slice(0, 500),
      lastUsedAt: new Date(),
    };
    // A device re-subscribing (or a different user on a shared phone) takes over the row.
    await prisma.pushSubscription.upsert({
      where: { endpointHash },
      create: { endpointHash, ...data },
      update: data,
    });
    res.status(201).json({ success: true });
  })
);

// ---- POST /api/push/unsubscribe ----
router.post(
  "/unsubscribe",
  validate({ body: z.object({ endpoint: z.string().max(2000) }) }),
  asyncHandler(async (req, res) => {
    await prisma.pushSubscription.deleteMany({
      where: { endpointHash: hashEndpoint(req.body.endpoint), userId: req.user!.id },
    });
    res.json({ success: true });
  })
);

// ---- POST /api/push/test — send a test notification to all my devices ----
router.post(
  "/test",
  asyncHandler(async (req, res) => {
    const sent = await sendPushToUser(req.user!.id, {
      title: "Notifications are on ✅",
      body: "You will get alerts for new leads, follow-ups, calls, site visits and tasks.",
      link: "/",
      tag: "test",
    });
    res.json({ success: true, data: { sent } });
  })
);

export default router;
