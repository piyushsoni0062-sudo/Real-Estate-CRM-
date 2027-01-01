import { Router, Request } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { hasPermission, requireAuth, requirePermission } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ApiError, asyncHandler } from "../../middleware/error";
import { paginated, paginationQuery, toSkipTake } from "../../utils/pagination";
import { logAudit, notify } from "../../utils/audit";
import { scopedLeadWhere } from "../../utils/leadScope";

/**
 * Brokers / channel partners. Access follows lead permissions: anyone who can
 * view leads can use brokers; roles that see every lead (leads:view_all, Super
 * Admin) see every broker, others only brokers they brought, handle or added.
 * Deleting needs leads:manage.
 */
const router = Router();
router.use(requireAuth);

export const BROKER_STATUSES = [
  { key: "NEW", label: "New", color: "#3B82F6" },
  { key: "CONTACTED", label: "Contacted", color: "#8B5CF6" },
  { key: "MEETING_DONE", label: "Meeting Done", color: "#0EA5E9" },
  { key: "INTERESTED", label: "Interested", color: "#F59E0B" },
  { key: "ACTIVE", label: "Active Partner", color: "#16A34A" },
  { key: "INACTIVE", label: "Inactive", color: "#6B7280" },
  { key: "NOT_INTERESTED", label: "Not Interested", color: "#DC2626" },
] as const;
export const BROKER_SOURCES = [
  { key: "DIRECT", label: "Direct (khud aaye)" },
  { key: "TEAM_MEMBER", label: "Team member laaye" },
  { key: "REFERRAL", label: "Referral (kisi broker/client ne bheja)" },
  { key: "SOCIAL_MEDIA", label: "Social media / Ads" },
  { key: "OTHER", label: "Other" },
] as const;
const STATUS_KEYS = BROKER_STATUSES.map((s) => s.key) as [string, ...string[]];
const SOURCE_KEYS = BROKER_SOURCES.map((s) => s.key) as [string, ...string[]];
const statusLabel = (k: string) => BROKER_STATUSES.find((s) => s.key === k)?.label ?? k;

const seeAll = (req: Request) => hasPermission(req.user!, "leads", "view_all");
function scope(req: Request): Prisma.BrokerWhereInput {
  if (seeAll(req)) return {};
  const me = req.user!.id;
  return { OR: [{ broughtById: me }, { assignedToId: me }, { createdById: me }] };
}

async function loadBroker(req: Request, id: string) {
  const broker = await prisma.broker.findFirst({ where: { AND: [{ id, deletedAt: null }, scope(req)] } });
  if (!broker) throw ApiError.notFound("Broker not found");
  return broker;
}

const mobile = z.string().trim().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number");
const opt = (max: number) =>
  z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(max).nullable().optional());
const brokerBody = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  mobile,
  altMobile: z.preprocess((v) => (v === "" ? null : v), mobile.nullable().optional()),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().trim().email("Invalid email").max(160).nullable().optional()),
  firmName: opt(160),
  city: opt(80),
  area: opt(160),
  reraNo: opt(60),
  commission: opt(100),
  dealsIn: opt(300),
  notes: opt(5000),
  source: z.enum(SOURCE_KEYS).default("DIRECT"),
  broughtById: opt(40),
  assignedToId: opt(40),
  status: z.enum(STATUS_KEYS).default("NEW"),
});

const listInclude = {
  broughtBy: { select: { id: true, name: true } },
  assignedTo: { select: { id: true, name: true } },
  _count: { select: { leads: { where: { deletedAt: null } } } },
} satisfies Prisma.BrokerInclude;

async function addActivity(brokerId: string, userId: string, type: string, title: string, body?: string | null) {
  await prisma.brokerActivity.create({ data: { brokerId, userId, type, title: title.slice(0, 300), body: body || null } });
}

/** Keeps broker.nextFollowUpAt equal to its earliest pending follow-up. */
async function syncNextFollowUp(brokerId: string) {
  const next = await prisma.brokerFollowUp.findFirst({
    where: { brokerId, status: "PENDING" },
    orderBy: { dueAt: "asc" },
    select: { dueAt: true },
  });
  await prisma.broker.update({ where: { id: brokerId }, data: { nextFollowUpAt: next?.dueAt ?? null } });
}

function notifyAssignee(req: Request, userId: string | null | undefined, title: string, broker: { id: string; name: string; mobile: string }) {
  if (!userId || userId === req.user!.id) return;
  notify(userId, { title, body: `${broker.name} (${broker.mobile})`, type: "BROKER", link: `/brokers?open=${broker.id}`, call: broker.mobile });
}

// ---- GET /api/brokers/meta ----
router.get("/meta", requirePermission("leads", "view"), (req, res) => {
  res.json({
    success: true,
    data: { statuses: BROKER_STATUSES, sources: BROKER_SOURCES, seeAll: seeAll(req), canDelete: hasPermission(req.user!, "leads", "manage") },
  });
});

// ---- GET /api/brokers/lookup — id, name, firm for pickers (lead form) ----
router.get(
  "/lookup",
  requirePermission("leads", "view"),
  asyncHandler(async (req, res) => {
    const items = await prisma.broker.findMany({
      where: { AND: [{ deletedAt: null }, seeAll(req) ? {} : { status: { not: "NOT_INTERESTED" } }] },
      select: { id: true, name: true, firmName: true, mobile: true },
      orderBy: { name: "asc" },
      take: 1000,
    });
    res.json({ success: true, data: items });
  })
);

// ---- GET /api/brokers ----
router.get(
  "/",
  requirePermission("leads", "view"),
  validate({
    query: paginationQuery.extend({
      status: z.string().optional(),
      source: z.string().optional(),
      userId: z.string().optional(),
      followUp: z.enum(["today", "overdue", "upcoming", "none"]).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof paginationQuery> & {
      status?: string;
      source?: string;
      userId?: string;
      followUp?: "today" | "overdue" | "upcoming" | "none";
    };
    const now = new Date();
    const IST = 330 * 60 * 1000;
    const d = new Date(now.getTime() + IST);
    d.setUTCHours(0, 0, 0, 0);
    const dayStart = new Date(d.getTime() - IST);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

    const and: Prisma.BrokerWhereInput[] = [{ deletedAt: null }, scope(req)];
    if (q.source) and.push({ source: q.source });
    if (q.userId) and.push({ OR: [{ broughtById: q.userId }, { assignedToId: q.userId }] });
    if (q.search) {
      and.push({
        OR: [
          { name: { contains: q.search } },
          { mobile: { contains: q.search } },
          { firmName: { contains: q.search } },
          { city: { contains: q.search } },
          { area: { contains: q.search } },
        ],
      });
    }
    if (q.followUp === "today") and.push({ nextFollowUpAt: { gte: dayStart, lt: dayEnd } });
    if (q.followUp === "overdue") and.push({ nextFollowUpAt: { lt: now } });
    if (q.followUp === "upcoming") and.push({ nextFollowUpAt: { gte: now } });
    if (q.followUp === "none") and.push({ nextFollowUpAt: null });
    const base: Prisma.BrokerWhereInput = { AND: and };
    const where: Prisma.BrokerWhereInput = q.status ? { AND: [base, { status: q.status }] } : base;

    const [items, total, byStatus, dueToday, overdue] = await Promise.all([
      prisma.broker.findMany({
        where,
        include: listInclude,
        orderBy: [{ nextFollowUpAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
        ...toSkipTake(q),
      }),
      prisma.broker.count({ where }),
      prisma.broker.groupBy({ by: ["status"], where: base, _count: true }),
      prisma.broker.count({ where: { AND: [{ deletedAt: null }, scope(req), { nextFollowUpAt: { gte: dayStart, lt: dayEnd } }] } }),
      prisma.broker.count({ where: { AND: [{ deletedAt: null }, scope(req), { nextFollowUpAt: { lt: now } }] } }),
    ]);
    const counts = Object.fromEntries(BROKER_STATUSES.map((s) => [s.key, byStatus.find((b) => b.status === s.key)?._count ?? 0]));
    res.json({ success: true, data: { ...paginated(items, total, q), counts, dueToday, overdue } });
  })
);

// ---- GET /api/brokers/:id — profile, timeline, follow-ups, leads ----
router.get(
  "/:id",
  requirePermission("leads", "view"),
  asyncHandler(async (req, res) => {
    const b = await loadBroker(req, req.params.id);
    const [broker, leads, leadTotal] = await Promise.all([
      prisma.broker.findUniqueOrThrow({
        where: { id: b.id },
        include: {
          ...listInclude,
          createdBy: { select: { id: true, name: true } },
          activities: { orderBy: { createdAt: "desc" }, take: 100, include: { user: { select: { id: true, name: true } } } },
          followUps: { orderBy: [{ status: "asc" }, { dueAt: "asc" }], include: { assignedTo: { select: { id: true, name: true } } } },
        },
      }),
      // Only the broker's leads this user may see.
      prisma.lead.findMany({
        where: scopedLeadWhere(req.user!, { brokerId: b.id, deletedAt: null }),
        select: {
          id: true, name: true, mobile: true, createdAt: true,
          status: { select: { name: true, color: true } },
          assignedTo: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.lead.count({ where: { brokerId: b.id, deletedAt: null } }),
    ]);
    res.json({ success: true, data: { ...broker, leads, leadTotal } });
  })
);

// ---- POST /api/brokers ----
router.post(
  "/",
  requirePermission("leads", "create"),
  validate({ body: brokerBody }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof brokerBody>;
    const dup = await prisma.broker.findFirst({ where: { mobile: body.mobile, deletedAt: null }, select: { id: true, name: true } });
    if (dup) throw ApiError.conflict(`Ye broker pehle se hai (${dup.name})`, { duplicateId: dup.id });
    const me = req.user!.id;
    const broker = await prisma.broker.create({
      data: {
        ...body,
        broughtById: body.source === "TEAM_MEMBER" ? body.broughtById || me : body.broughtById || null,
        // Whoever adds the broker handles them unless someone else is chosen.
        assignedToId: body.assignedToId || me,
        createdById: me,
      },
      include: listInclude,
    });
    await addActivity(broker.id, me, "CREATED", `Broker added${body.source === "TEAM_MEMBER" && broker.broughtBy ? ` · laaye: ${broker.broughtBy.name}` : ""}`);
    notifyAssignee(req, broker.assignedToId, "New broker assigned to you", broker);
    logAudit(req, "CREATE", "Broker", broker.id, undefined, body);
    res.status(201).json({ success: true, data: broker });
  })
);

// ---- PATCH /api/brokers/:id ----
router.patch(
  "/:id",
  requirePermission("leads", "update"),
  validate({ body: brokerBody.partial() }),
  asyncHandler(async (req, res) => {
    const before = await loadBroker(req, req.params.id);
    const body = req.body as Partial<z.infer<typeof brokerBody>>;
    if (body.mobile && body.mobile !== before.mobile) {
      const dup = await prisma.broker.findFirst({ where: { mobile: body.mobile, deletedAt: null, id: { not: before.id } }, select: { name: true } });
      if (dup) throw ApiError.conflict(`Is number se broker pehle se hai (${dup.name})`);
    }
    const broker = await prisma.broker.update({ where: { id: before.id }, data: body, include: listInclude });
    const me = req.user!.id;
    if (body.status && body.status !== before.status) {
      await addActivity(before.id, me, "STATUS", `Status: ${statusLabel(before.status)} → ${statusLabel(body.status)}`);
    }
    if (body.assignedToId !== undefined && body.assignedToId !== before.assignedToId) {
      await addActivity(before.id, me, "ASSIGNED", broker.assignedTo ? `Assigned to ${broker.assignedTo.name}` : "Unassigned");
      notifyAssignee(req, broker.assignedToId, "Broker assigned to you", broker);
    }
    logAudit(req, "UPDATE", "Broker", before.id, before, body);
    res.json({ success: true, data: broker });
  })
);

// ---- DELETE /api/brokers/:id (soft) ----
router.delete(
  "/:id",
  requirePermission("leads", "manage"),
  asyncHandler(async (req, res) => {
    const b = await loadBroker(req, req.params.id);
    await prisma.broker.update({ where: { id: b.id }, data: { deletedAt: new Date() } });
    await prisma.brokerFollowUp.updateMany({ where: { brokerId: b.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    logAudit(req, "DELETE", "Broker", b.id, b);
    res.json({ success: true, message: "Broker deleted" });
  })
);

// ---- POST /api/brokers/:id/activities — note / call / meeting log ----
router.post(
  "/:id/activities",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      type: z.enum(["NOTE", "CALL", "MEETING"]),
      body: z.string().trim().min(1, "Kuch likhein").max(5000),
    }),
  }),
  asyncHandler(async (req, res) => {
    const b = await loadBroker(req, req.params.id);
    const { type, body } = req.body as { type: "NOTE" | "CALL" | "MEETING"; body: string };
    const title = type === "CALL" ? "Call kiya" : type === "MEETING" ? "Meeting hui" : "Note";
    await addActivity(b.id, req.user!.id, type, title, body);
    if (type !== "NOTE") {
      await prisma.broker.update({
        where: { id: b.id },
        data: { lastContactAt: new Date(), ...(b.status === "NEW" && { status: type === "MEETING" ? "MEETING_DONE" : "CONTACTED" }) },
      });
      if (b.status === "NEW") {
        await addActivity(b.id, req.user!.id, "STATUS", `Status: New → ${type === "MEETING" ? "Meeting Done" : "Contacted"}`);
      }
    }
    res.status(201).json({ success: true });
  })
);

// ---- POST /api/brokers/:id/followups ----
router.post(
  "/:id/followups",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      dueAt: z.coerce.date(),
      note: z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(2000).nullable().optional()),
      assignedToId: z.string().optional().nullable(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const b = await loadBroker(req, req.params.id);
    const { dueAt, note, assignedToId } = req.body as { dueAt: Date; note?: string | null; assignedToId?: string | null };
    const assignee = assignedToId || b.assignedToId || req.user!.id;
    const f = await prisma.brokerFollowUp.create({
      data: { brokerId: b.id, assignedToId: assignee, dueAt, note: note ?? null, createdById: req.user!.id },
    });
    const when = dueAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    await addActivity(b.id, req.user!.id, "FOLLOWUP", `Follow-up set: ${when}`, note);
    await syncNextFollowUp(b.id);
    notifyAssignee(req, assignee, `Broker follow-up ${when}`, b);
    res.status(201).json({ success: true, data: f });
  })
);

// ---- PATCH /api/brokers/:id/followups/:fid — done / cancel ----
router.patch(
  "/:id/followups/:fid",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      status: z.enum(["DONE", "CANCELLED"]),
      outcome: z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(2000).nullable().optional()),
    }),
  }),
  asyncHandler(async (req, res) => {
    const b = await loadBroker(req, req.params.id);
    const f = await prisma.brokerFollowUp.findFirst({ where: { id: req.params.fid, brokerId: b.id } });
    if (!f) throw ApiError.notFound("Follow-up not found");
    const { status, outcome } = req.body as { status: "DONE" | "CANCELLED"; outcome?: string | null };
    await prisma.brokerFollowUp.update({
      where: { id: f.id },
      data: { status, outcome: outcome ?? null, doneAt: status === "DONE" ? new Date() : null },
    });
    await addActivity(b.id, req.user!.id, "FOLLOWUP", status === "DONE" ? "Follow-up done" : "Follow-up cancelled", outcome);
    if (status === "DONE") await prisma.broker.update({ where: { id: b.id }, data: { lastContactAt: new Date() } });
    await syncNextFollowUp(b.id);
    res.json({ success: true });
  })
);

export default router;
