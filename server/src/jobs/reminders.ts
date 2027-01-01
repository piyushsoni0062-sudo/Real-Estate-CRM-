import { prisma } from "../lib/prisma";
import { notify } from "../utils/audit";

const MIN = 60 * 1000;
const fmt = (d: Date) =>
  d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", day: "numeric", month: "short" });

/**
 * Sends due reminders once each (in-app + push):
 *  - follow-ups / call-backs: 10 minutes before they are due
 *  - site visits: 60 minutes before
 *  - tasks: 10 minutes before the due time
 * Items more than a day overdue are skipped so old data never floods phones.
 * Each item is claimed with a conditional update, so two server processes
 * (or the in-process timer and the cron endpoint) never send it twice.
 */
export async function runReminders(now = new Date()) {
  const result = { followUps: 0, siteVisits: 0, tasks: 0, brokerFollowUps: 0 };
  const oldest = new Date(now.getTime() - 24 * 60 * MIN);

  const followUps = await prisma.followUp.findMany({
    where: { status: "PENDING", remindedAt: null, dueAt: { lte: new Date(now.getTime() + 10 * MIN), gte: oldest } },
    include: { lead: { select: { id: true, name: true, mobile: true, deletedAt: true } } },
    take: 200,
  });
  for (const f of followUps) {
    const claimed = await prisma.followUp.updateMany({ where: { id: f.id, remindedAt: null }, data: { remindedAt: now } });
    if (!claimed.count || f.lead.deletedAt) continue;
    const overdue = f.dueAt < now;
    notify(f.assignedToId, {
      title: overdue ? `Follow-up overdue: call ${f.lead.name}` : `Follow-up at ${fmt(f.dueAt)}: call ${f.lead.name}`,
      body: [f.lead.mobile, f.notes].filter(Boolean).join(" · "),
      type: "FOLLOWUP_DUE",
      link: `/leads/${f.lead.id}`,
      call: f.lead.mobile,
    });
    result.followUps++;
  }

  const visits = await prisma.siteVisit.findMany({
    where: { status: { in: ["SCHEDULED", "RESCHEDULED"] }, remindedAt: null, scheduledAt: { lte: new Date(now.getTime() + 60 * MIN), gte: new Date(now.getTime() - 30 * MIN) } },
    include: {
      lead: { select: { id: true, name: true, mobile: true } },
      project: { select: { name: true } },
      property: { select: { title: true } },
    },
    take: 100,
  });
  for (const v of visits) {
    const claimed = await prisma.siteVisit.updateMany({ where: { id: v.id, remindedAt: null }, data: { remindedAt: now } });
    if (!claimed.count) continue;
    const place = v.project?.name ?? v.property?.title;
    notify(v.assignedToId, {
      title: `Site visit at ${fmt(v.scheduledAt)} — ${v.lead.name}`,
      body: [place, v.lead.mobile].filter(Boolean).join(" · "),
      type: "SITE_VISIT",
      link: "/site-visits",
      call: v.lead.mobile,
    });
    result.siteVisits++;
  }

  const tasks = await prisma.task.findMany({
    where: {
      deletedAt: null,
      assignedToId: { not: null },
      status: { in: ["TODO", "IN_PROGRESS"] },
      remindedAt: null,
      dueAt: { lte: new Date(now.getTime() + 10 * MIN), gte: oldest },
    },
    include: { lead: { select: { mobile: true } } },
    take: 100,
  });
  for (const t of tasks) {
    const claimed = await prisma.task.updateMany({ where: { id: t.id, remindedAt: null }, data: { remindedAt: now } });
    if (!claimed.count) continue;
    notify(t.assignedToId!, {
      title: t.dueAt! < now ? `Task overdue: ${t.title}` : `Task due at ${fmt(t.dueAt!)}: ${t.title}`,
      body: t.description?.slice(0, 120) ?? undefined,
      type: "TASK",
      link: "/tasks",
      call: t.lead?.mobile,
    });
    result.tasks++;
  }
  const brokerFollowUps = await prisma.brokerFollowUp.findMany({
    where: { status: "PENDING", remindedAt: null, dueAt: { lte: new Date(now.getTime() + 10 * MIN), gte: oldest } },
    include: { broker: { select: { id: true, name: true, mobile: true, deletedAt: true } } },
    take: 100,
  });
  for (const f of brokerFollowUps) {
    const claimed = await prisma.brokerFollowUp.updateMany({ where: { id: f.id, remindedAt: null }, data: { remindedAt: now } });
    if (!claimed.count || f.broker.deletedAt) continue;
    notify(f.assignedToId, {
      title: f.dueAt < now ? `Broker follow-up overdue: ${f.broker.name}` : `Broker follow-up at ${fmt(f.dueAt)}: ${f.broker.name}`,
      body: [f.broker.mobile, f.note].filter(Boolean).join(" · "),
      type: "FOLLOWUP_DUE",
      link: `/brokers?open=${f.broker.id}`,
      call: f.broker.mobile,
    });
    result.brokerFollowUps++;
  }
  return result;
}

let timer: NodeJS.Timeout | null = null;
let running = false;

/** Checks every minute while the process is up (Hostinger keep-warm cron keeps it up). */
export function startReminderTimer() {
  if (timer || process.env.REMINDERS === "off") return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runReminders();
      if (r.followUps || r.siteVisits || r.tasks || r.brokerFollowUps) console.log("🔔 Reminders sent:", JSON.stringify(r));
    } catch (err) {
      console.error("Reminder run failed:", err instanceof Error ? err.message : err);
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, 60 * 1000);
  timer.unref();
  setTimeout(tick, 15 * 1000).unref();
}
