import { canSeeMoney, hideBookingsMoney } from "../../utils/money";
import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { hasPermission, requireAuth, requirePermission } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ApiError, asyncHandler } from "../../middleware/error";
import { buildOrderBy, paginated, paginationQuery, toSkipTake } from "../../utils/pagination";
import { leadIdParam, scopedLeadWhere } from "../../utils/leadScope";
import { logAudit, notify, notifyRoles, LEAD_ALERT_ROLES } from "../../utils/audit";
import { BUCKETS, bucketOf, bucketWhere, statusGroups, type Bucket } from "./buckets";

const router = Router();
router.use(requireAuth);
// Sales staff only reach leads assigned to / created by them (see utils/leadScope).
router.param("id", leadIdParam);

const mobileSchema = z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number");

/** Maps zod-parsed JSON fields onto Prisma's Json input type (null → DbNull). */
function jsonInput(
  value: Record<string, unknown> | null | undefined
): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  return value as Prisma.InputJsonValue;
}

const leadBody = z.object({
  name: z.string().min(2, "Name must be at least 2 characters").max(120),
  mobile: mobileSchema,
  email: z.string().email("Invalid email").optional().nullable(),
  altMobile: mobileSchema.optional().nullable(),
  city: z.string().max(80).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  budget: z.coerce.number().nonnegative().optional().nullable(),
  propertySize: z.string().max(60).optional().nullable(),
  requirement: z.string().max(2000).optional().nullable(),
  propertyType: z.enum(["PLOT", "VILLA", "APARTMENT", "COMMERCIAL", "FARMHOUSE"]).optional().nullable(),
  statusId: z.string().optional(),
  sourceId: z.string().optional(),
  stageId: z.string().optional().nullable(),
  assignedToId: z.string().optional().nullable(),
  projectId: z.string().optional().nullable(),
  brokerId: z.string().optional().nullable(),
  lostReason: z.string().max(500).optional().nullable(),
  customFields: z.record(z.unknown()).optional().nullable(),
});

const listQuery = paginationQuery.extend({
  bucket: z.enum(BUCKETS).optional(),
  statusId: z.string().optional(),
  sourceId: z.string().optional(),
  stageId: z.string().optional(),
  assignedToId: z.string().optional(),
  projectId: z.string().optional(),
  brokerId: z.string().optional(),
  city: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

/** Notes on the broker's timeline that a lead came through them. */
async function logBrokerLead(brokerId: string, userId: string, leadName: string) {
  await prisma.brokerActivity
    .create({ data: { brokerId, userId, type: "LEAD", title: `Lead aayi: ${leadName}` } })
    .catch(() => undefined);
}

const include = {
  status: true,
  source: true,
  stage: true,
  assignedTo: { select: { id: true, name: true, avatarUrl: true } },
  project: { select: { id: true, name: true } },
  broker: { select: { id: true, name: true, firmName: true, mobile: true } },
} satisfies Prisma.LeadInclude;

function listWhere(q: z.infer<typeof listQuery>): Prisma.LeadWhereInput {
  return {
    deletedAt: null,
    ...(q.statusId && { statusId: q.statusId }),
    ...(q.sourceId && { sourceId: q.sourceId }),
    ...(q.stageId && { stageId: q.stageId }),
    ...(q.assignedToId && { assignedToId: q.assignedToId }),
    ...(q.projectId && { projectId: q.projectId }),
    ...(q.brokerId && { brokerId: q.brokerId }),
    ...(q.city && { city: { contains: q.city } }),
    ...(q.from || q.to
      ? { createdAt: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } }
      : {}),
    ...(q.search && {
      OR: [
        { name: { contains: q.search } },
        { mobile: { contains: q.search } },
        { email: { contains: q.search } },
        { city: { contains: q.search } },
      ],
    }),
  };
}

async function addActivity(
  leadId: string,
  userId: string | null,
  type: string,
  title: string,
  description?: string,
  meta?: unknown
) {
  await prisma.leadActivity.create({
    data: {
      leadId,
      userId,
      type,
      title,
      description,
      meta: meta === undefined ? undefined : JSON.parse(JSON.stringify(meta)),
    },
  });
}

async function defaults() {
  const [status, source, stage] = await Promise.all([
    prisma.leadStatusOption.findFirst({ orderBy: { order: "asc" } }),
    prisma.leadSourceOption.findFirst({ where: { name: "Manual" } }).then(
      (s) => s ?? prisma.leadSourceOption.findFirstOrThrow()
    ),
    // New leads land in the first Kanban stage automatically, otherwise
    // they'd have no stageId and never show up on the Sales Pipeline board.
    prisma.pipelineStage.findFirst({ orderBy: { order: "asc" } }),
  ]);
  if (!status) throw ApiError.badRequest("No lead statuses configured — seed the database first");
  return { statusId: status.id, sourceId: source.id, stageId: stage?.id };
}

// ---- GET /api/leads ----
router.get(
  "/",
  requirePermission("leads", "view"),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof listQuery>;
    const groups = await statusGroups();
    const base = listWhere(q);
    const where = scopedLeadWhere(req.user!, q.bucket ? { AND: [base, bucketWhere(q.bucket, groups)] } : base);
    const [items, total] = await Promise.all([
      prisma.lead.findMany({
        where,
        include: {
          ...include,
          followUps: {
            where: { status: "PENDING" },
            orderBy: { dueAt: "asc" },
            take: 1,
            select: { id: true, dueAt: true, notes: true },
          },
        },
        orderBy: buildOrderBy(q, ["createdAt", "updatedAt", "name", "score", "lastCalledAt"]),
        ...toSkipTake(q),
      }),
      prisma.lead.count({ where }),
    ]);
    const withBucket = items.map(({ followUps, ...l }) => ({
      ...l,
      bucket: bucketOf(l.statusId, l.lastCalledAt, groups),
      nextFollowUp: followUps[0] ?? null,
    }));
    res.json({ success: true, data: paginated(withBucket, total, q) });
  })
);

// ---- GET /api/leads/buckets — how many of the viewer's leads sit in each bucket ----
router.get(
  "/buckets",
  requirePermission("leads", "view"),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof listQuery>;
    const groups = await statusGroups();
    const base = listWhere({ ...q, bucket: undefined });
    const counts = await Promise.all(
      BUCKETS.map((b) => prisma.lead.count({ where: scopedLeadWhere(req.user!, { AND: [base, bucketWhere(b, groups)] }) }))
    );
    const data = Object.fromEntries(BUCKETS.map((b, i) => [b, counts[i]])) as Record<Bucket, number>;
    res.json({ success: true, data: { ...data, all: counts.reduce((a, n) => a + n, 0) } });
  })
);

// ---- GET /api/leads/export — flat rows for Excel/CSV export ----
router.get(
  "/export",
  requirePermission("leads", "export"),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof listQuery>;
    const leads = await prisma.lead.findMany({
      where: scopedLeadWhere(req.user!, listWhere(q)),
      include,
      orderBy: { createdAt: "desc" },
      take: 5000,
    });
    logAudit(req, "EXPORT", "Lead", null, undefined, { count: leads.length });
    res.json({
      success: true,
      data: leads.map((l) => ({
        Name: l.name,
        Mobile: l.mobile,
        Email: l.email ?? "",
        City: l.city ?? "",
        Status: l.status.name,
        Source: l.source.name,
        Stage: l.stage?.name ?? "",
        AssignedTo: l.assignedTo?.name ?? "",
        Project: l.project?.name ?? "",
        Budget: l.budget?.toString() ?? "",
        PropertySize: l.propertySize ?? "",
        Requirement: l.requirement ?? "",
        CreatedAt: l.createdAt.toISOString(),
      })),
    });
  })
);

// ---- GET /api/leads/check-duplicate?mobile= ----
router.get(
  "/check-duplicate",
  requirePermission("leads", "view"),
  validate({ query: z.object({ mobile: z.string().min(4), excludeId: z.string().optional() }) }),
  asyncHandler(async (req, res) => {
    const { mobile, excludeId } = req.query as { mobile: string; excludeId?: string };
    const dup = await prisma.lead.findFirst({
      where: { mobile, deletedAt: null, ...(excludeId && { id: { not: excludeId } }) },
      select: { id: true, name: true, mobile: true, assignedTo: { select: { name: true } } },
    });
    res.json({ success: true, data: { duplicate: dup } });
  })
);

// ---- POST /api/leads ----
router.post(
  "/",
  requirePermission("leads", "create"),
  validate({ body: leadBody }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof leadBody>;
    const dup = await prisma.lead.findFirst({
      where: { mobile: body.mobile, deletedAt: null },
      select: { id: true, name: true },
    });
    if (dup) {
      throw ApiError.conflict(`A lead with this mobile already exists (${dup.name})`, {
        duplicateId: dup.id,
      });
    }
    const d = await defaults();
    const lead = await prisma.lead.create({
      data: {
        ...body,
        customFields: jsonInput(body.customFields),
        statusId: body.statusId ?? d.statusId,
        sourceId: body.sourceId ?? d.sourceId,
        stageId: body.stageId ?? d.stageId,
        createdById: req.user!.id,
      },
      include,
    });
    await addActivity(lead.id, req.user!.id, "CREATED", lead.broker ? `Lead created · via broker ${lead.broker.name}` : "Lead created");
    if (lead.brokerId) await logBrokerLead(lead.brokerId, req.user!.id, lead.name);
    if (lead.assignedToId && lead.assignedToId !== req.user!.id) {
      notify(lead.assignedToId, {
        title: "New lead assigned",
        body: `${lead.name} (${lead.mobile})`,
        type: "LEAD_ASSIGNED",
        link: `/leads/${lead.id}`,
        call: lead.mobile,
      });
    }
    void notifyRoles(
      LEAD_ALERT_ROLES,
      {
        title: "New lead added",
        body: `${lead.name} (${lead.mobile})${lead.source?.name ? ` · ${lead.source.name}` : ""}`,
        type: "NEW_LEAD",
        link: `/leads/${lead.id}`,
        call: lead.mobile,
      },
      [req.user!.id, lead.assignedToId]
    ).catch((err) => console.error("New-lead alert failed:", err));
    logAudit(req, "CREATE", "Lead", lead.id, undefined, body);
    res.status(201).json({ success: true, data: lead });
  })
);

// ---- POST /api/leads/import — bulk rows from Excel/CSV upload (parsed client-side) ----
router.post(
  "/import",
  requirePermission("leads", "import"),
  validate({
    body: z.object({
      rows: z
        .array(
          // Lenient per row: bad rows are skipped with a reason instead of failing the file.
          z.object({
            name: z.coerce.string().optional(),
            mobile: z.coerce.string().optional(),
            email: z.coerce.string().optional(),
            city: z.coerce.string().optional(),
            requirement: z.coerce.string().optional(),
            source: z.coerce.string().optional(),
          })
        )
        .min(1)
        .max(2000),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { rows } = req.body as { rows: Array<Record<string, string | undefined>> };
    const d = await defaults();
    const sources = await prisma.leadSourceOption.findMany();
    const sourceByName = new Map(sources.map((s) => [s.name.toLowerCase(), s.id]));

    let created = 0;
    const skipped: Array<{ row: number; reason: string }> = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const mobile = (r.mobile ?? "").replace(/\D/g, "").slice(-10);
      if (!r.name?.trim()) {
        skipped.push({ row: i + 1, reason: "Missing name" });
        continue;
      }
      if (!/^[6-9]\d{9}$/.test(mobile)) {
        skipped.push({ row: i + 1, reason: "Invalid mobile" });
        continue;
      }
      const dup = await prisma.lead.findFirst({ where: { mobile, deletedAt: null }, select: { id: true } });
      if (dup) {
        skipped.push({ row: i + 1, reason: "Duplicate mobile" });
        continue;
      }
      const lead = await prisma.lead.create({
        data: {
          name: r.name!.trim().slice(0, 120),
          mobile,
          email: /^\S+@\S+\.\S+$/.test(r.email?.trim() ?? "") ? r.email!.trim() : null,
          city: r.city?.trim().slice(0, 100) || null,
          requirement: r.requirement?.trim() || null,
          statusId: d.statusId,
          sourceId: sourceByName.get((r.source ?? "").toLowerCase()) ?? d.sourceId,
          stageId: d.stageId,
          createdById: req.user!.id,
        },
      });
      await addActivity(lead.id, req.user!.id, "IMPORT", "Lead imported from file");
      created++;
    }
    logAudit(req, "IMPORT", "Lead", null, undefined, { created, skipped: skipped.length });
    res.json({ success: true, data: { created, skipped } });
  })
);

// ---- POST /api/leads/bulk — bulk assign / status / stage / delete ----
router.post(
  "/bulk",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      ids: z.array(z.string()).min(1).max(500),
      action: z.enum(["assign", "status", "stage", "delete"]),
      assignedToId: z.string().optional(),
      statusId: z.string().optional(),
      stageId: z.string().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { action, assignedToId, statusId, stageId } = req.body;
    // Only leads this user may see are touched (others are silently ignored).
    const ids: string[] = (
      await prisma.lead.findMany({
        where: scopedLeadWhere(req.user!, { id: { in: req.body.ids }, deletedAt: null }),
        select: { id: true },
      })
    ).map((l) => l.id);
    if (!ids.length) throw ApiError.notFound("No matching leads");
    const where = { id: { in: ids }, deletedAt: null };
    if (action === "delete" && !hasPermission(req.user!, "leads", "delete")) {
      throw ApiError.forbidden("Requires permission leads:delete");
    }

    if (action === "assign") {
      if (!assignedToId) throw ApiError.badRequest("assignedToId is required");
      await prisma.lead.updateMany({ where, data: { assignedToId, updatedById: req.user!.id } });
      await prisma.leadActivity.createMany({
        data: ids.map((leadId: string) => ({
          leadId, userId: req.user!.id, type: "ASSIGNED", title: "Lead assigned (bulk)",
        })),
      });
      notify(assignedToId, {
        title: `${ids.length} leads assigned to you`,
        type: "LEAD_ASSIGNED",
        link: "/leads",
      });
    } else if (action === "status") {
      if (!statusId) throw ApiError.badRequest("statusId is required");
      await prisma.lead.updateMany({ where, data: { statusId, updatedById: req.user!.id } });
      await prisma.leadActivity.createMany({
        data: ids.map((leadId: string) => ({ leadId, userId: req.user!.id, type: "STATUS_CHANGE", title: "Status changed (bulk)" })),
      });
    } else if (action === "stage") {
      if (!stageId) throw ApiError.badRequest("stageId is required");
      await prisma.lead.updateMany({ where, data: { stageId, updatedById: req.user!.id } });
      await prisma.leadActivity.createMany({
        data: ids.map((leadId: string) => ({ leadId, userId: req.user!.id, type: "STAGE_CHANGE", title: "Stage changed (bulk)" })),
      });
    } else {
      await prisma.lead.updateMany({
        where,
        data: { deletedAt: new Date(), updatedById: req.user!.id },
      });
    }
    logAudit(req, `BULK_${action.toUpperCase()}`, "Lead", null, undefined, { ids });
    res.json({ success: true, message: `${ids.length} leads updated` });
  })
);

// ---- GET /api/leads/:id — full detail with timeline ----
router.get(
  "/:id",
  requirePermission("leads", "view"),
  asyncHandler(async (req, res) => {
    const lead = await prisma.lead.findFirst({
      where: { id: req.params.id, deletedAt: null },
      include: {
        ...include,
        createdBy: { select: { id: true, name: true } },
        activities: {
          orderBy: { createdAt: "desc" },
          take: 100,
          include: { user: { select: { id: true, name: true } } },
        },
        notes: {
          orderBy: { createdAt: "desc" },
          include: { user: { select: { id: true, name: true } } },
        },
        documents: { include: { file: true }, orderBy: { createdAt: "desc" } },
        followUps: {
          orderBy: { dueAt: "asc" },
          include: { assignedTo: { select: { id: true, name: true } } },
        },
        siteVisits: {
          orderBy: { scheduledAt: "desc" },
          include: {
            assignedTo: { select: { id: true, name: true } },
            property: { select: { id: true, title: true } },
          },
        },
        tasks: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
        bookings: { include: { property: { select: { id: true, title: true } } } },
      },
    });
    if (!lead) throw ApiError.notFound("Lead not found");
    res.json({ success: true, data: { ...lead, bookings: hideBookingsMoney(lead.bookings, canSeeMoney(req.user)) } });
  })
);

// ---- PATCH /api/leads/:id ----
router.patch(
  "/:id",
  requirePermission("leads", "update"),
  validate({ body: leadBody.partial() }),
  asyncHandler(async (req, res) => {
    const before = await prisma.lead.findFirst({
      where: { id: req.params.id, deletedAt: null },
      include: { status: true, stage: true },
    });
    if (!before) throw ApiError.notFound("Lead not found");
    const body = req.body as Partial<z.infer<typeof leadBody>>;

    if (body.mobile && body.mobile !== before.mobile) {
      const dup = await prisma.lead.findFirst({
        where: { mobile: body.mobile, deletedAt: null, id: { not: before.id } },
      });
      if (dup) throw ApiError.conflict("Another lead already uses this mobile number");
    }

    const lead = await prisma.lead.update({
      where: { id: before.id },
      data: { ...body, customFields: jsonInput(body.customFields), updatedById: req.user!.id },
      include,
    });

    if (body.brokerId && body.brokerId !== before.brokerId) await logBrokerLead(body.brokerId, req.user!.id, lead.name);
    if (body.statusId && body.statusId !== before.statusId) {
      await addActivity(
        lead.id, req.user!.id, "STATUS_CHANGE",
        `Status changed: ${before.status.name} → ${lead.status.name}`
      );
    }
    if (body.stageId !== undefined && body.stageId !== before.stageId) {
      await addActivity(
        lead.id, req.user!.id, "STAGE_CHANGE",
        `Pipeline stage changed: ${before.stage?.name ?? "None"} → ${lead.stage?.name ?? "None"}`
      );
    }
    if (body.assignedToId && body.assignedToId !== before.assignedToId) {
      await addActivity(lead.id, req.user!.id, "ASSIGNED", `Assigned to ${lead.assignedTo?.name}`);
      if (body.assignedToId !== req.user!.id) {
        notify(body.assignedToId, {
          title: "Lead assigned to you",
          body: `${lead.name} (${lead.mobile})`,
          type: "LEAD_ASSIGNED",
          link: `/leads/${lead.id}`,
        });
      }
    }
    logAudit(req, "UPDATE", "Lead", lead.id, before, body);
    res.json({ success: true, data: lead });
  })
);

// ---- DELETE /api/leads/:id — soft delete ----
router.delete(
  "/:id",
  requirePermission("leads", "delete"),
  asyncHandler(async (req, res) => {
    const lead = await prisma.lead.findFirst({ where: { id: req.params.id, deletedAt: null } });
    if (!lead) throw ApiError.notFound("Lead not found");
    await prisma.lead.update({
      where: { id: lead.id },
      data: { deletedAt: new Date(), updatedById: req.user!.id },
    });
    logAudit(req, "DELETE", "Lead", lead.id, lead);
    res.json({ success: true, message: "Lead deleted" });
  })
);

// ---- Notes ----
router.post(
  "/:id/notes",
  requirePermission("leads", "update"),
  validate({ body: z.object({ body: z.string().min(1).max(5000) }) }),
  asyncHandler(async (req, res) => {
    const note = await prisma.leadNote.create({
      data: { leadId: req.params.id, userId: req.user!.id, body: req.body.body },
      include: { user: { select: { id: true, name: true } } },
    });
    await addActivity(req.params.id, req.user!.id, "NOTE", "Note added", req.body.body.slice(0, 200));
    res.status(201).json({ success: true, data: note });
  })
);

router.delete(
  "/:id/notes/:noteId",
  requirePermission("leads", "update"),
  asyncHandler(async (req, res) => {
    const note = await prisma.leadNote.findFirst({
      where: { id: req.params.noteId, leadId: req.params.id },
    });
    if (!note) throw ApiError.notFound("Note not found");
    if (note.userId !== req.user!.id && req.user!.roleName !== "Super Admin") {
      throw ApiError.forbidden("You can only delete your own notes");
    }
    await prisma.leadNote.delete({ where: { id: note.id } });
    res.json({ success: true, message: "Note deleted" });
  })
);

// ---- Log an interaction (call / whatsapp / email) on the timeline ----
// ---- POST /api/leads/:id/call-started — the Call button was tapped ----
// Marks the lead as called at once (like a phone's call log), even if the
// caller never comes back to record the result.
router.post(
  "/:id/call-started",
  requirePermission("leads", "update"),
  asyncHandler(async (req, res) => {
    const lead = await prisma.lead.update({
      where: { id: req.params.id },
      data: { lastCalledAt: new Date(), callCount: { increment: 1 } },
      select: { id: true, lastCalledAt: true, callCount: true },
    });
    const activity = await prisma.leadActivity.create({
      data: { leadId: lead.id, userId: req.user!.id, type: "CALL", title: "📞 Call kiya", meta: { dialed: true } },
    });
    res.status(201).json({ success: true, data: { ...lead, activityId: activity.id } });
  })
);

const OUTCOMES = ["INTERESTED", "NOT_INTERESTED", "JUNK", "NO_ANSWER"] as const;
const OUTCOME_TEXT: Record<(typeof OUTCOMES)[number], string> = {
  INTERESTED: "Interested",
  NOT_INTERESTED: "Not Interested",
  JUNK: "Junk",
  NO_ANSWER: "Call nahi utha",
};

// ---- POST /api/leads/:id/outcome — one-tap result: Interested / Not Interested / Junk / No answer ----
router.post(
  "/:id/outcome",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      outcome: z.enum(OUTCOMES),
      reason: z.string().max(500).optional(),
      note: z.string().max(2000).optional(),
      durationSec: z.coerce.number().int().min(0).max(6 * 3600).optional(),
      followUpAt: z.coerce.date().optional(),
      activityId: z.string().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { outcome, reason, note, durationSec, followUpAt, activityId } = req.body as {
      outcome: (typeof OUTCOMES)[number];
      reason?: string;
      note?: string;
      durationSec?: number;
      followUpAt?: Date;
      activityId?: string;
    };
    const before = await prisma.lead.findFirst({
      where: { id: req.params.id, deletedAt: null },
      include: { status: true },
    });
    if (!before) throw ApiError.notFound("Lead not found");
    const groups = await statusGroups();

    // Status to move to. Interested keeps a lead already further along (Site Visit, Negotiation…).
    let statusId: string | undefined;
    if (outcome === "INTERESTED" && !groups.interested.includes(before.statusId)) statusId = groups.byName("interested");
    if (outcome === "NOT_INTERESTED") statusId = groups.not_interested[0];
    if (outcome === "JUNK") statusId = groups.junk[0];
    if (outcome === "NO_ANSWER" && groups.fresh.includes(before.statusId)) statusId = undefined;
    if ((outcome === "NOT_INTERESTED" || outcome === "JUNK") && !statusId) {
      throw ApiError.badRequest(`"${OUTCOME_TEXT[outcome]}" status is missing — add it in Settings`);
    }

    const lead = await prisma.lead.update({
      where: { id: before.id },
      data: {
        ...(statusId && { statusId }),
        ...((outcome === "NOT_INTERESTED" || outcome === "JUNK") && { lostReason: reason || null }),
        ...(outcome === "INTERESTED" && { lostReason: null }),
        updatedById: req.user!.id,
      },
      include,
    });

    // Put the result on the call that was just made, or log a new entry.
    const fromCall = !!activityId || durationSec !== undefined || outcome === "NO_ANSWER";
    const title = `${fromCall ? "Call" : "Result"} · ${OUTCOME_TEXT[outcome]}${durationSec ? ` · ${Math.floor(durationSec / 60)}m ${durationSec % 60}s` : ""}`;
    const description = [reason && `Reason: ${reason}`, note].filter(Boolean).join("\n") || undefined;
    const recent = activityId
      ? await prisma.leadActivity.findFirst({ where: { id: activityId, leadId: lead.id, type: "CALL" } })
      : null;
    if (recent) {
      await prisma.leadActivity.update({
        where: { id: recent.id },
        data: { title, description, meta: { dialed: true, outcome, durationSec, tracked: durationSec !== undefined } },
      });
    } else {
      await addActivity(lead.id, req.user!.id, outcome === "NO_ANSWER" ? "CALL" : "NOTE", title, description, { outcome, durationSec });
    }
    if (statusId && statusId !== before.statusId) {
      await addActivity(lead.id, req.user!.id, "STATUS_CHANGE", `Status changed: ${before.status.name} → ${lead.status.name}`);
    }
    // A closed lead needs no more reminders.
    if (outcome === "NOT_INTERESTED" || outcome === "JUNK") {
      await prisma.followUp.updateMany({ where: { leadId: lead.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    }
    if (followUpAt && followUpAt.getTime() > Date.now() - 60_000) {
      await prisma.followUp.create({
        data: {
          leadId: lead.id,
          assignedToId: lead.assignedToId ?? req.user!.id,
          dueAt: followUpAt,
          notes: (note || (outcome === "NO_ANSWER" ? "Dobara call karein" : "Follow-up call")).slice(0, 1000),
          createdById: req.user!.id,
        },
      });
      await addActivity(lead.id, req.user!.id, "FOLLOWUP", "Follow-up scheduled", note);
    }
    logAudit(req, "UPDATE", "Lead", lead.id, { statusId: before.statusId }, { outcome, reason });
    res.json({ success: true, data: { ...lead, bucket: bucketOf(lead.statusId, lead.lastCalledAt, groups) } });
  })
);

router.post(
  "/:id/interactions",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      type: z.enum(["CALL", "WHATSAPP", "EMAIL"]),
      title: z.string().min(1).max(200),
      description: z.string().max(5000).optional(),
      // Tracked calls (from the CRM's Call button)
      durationSec: z.coerce.number().int().min(0).max(6 * 3600).optional(),
      outcome: z
        .enum(["CONNECTED", "NOT_ANSWERED", "BUSY", "SWITCHED_OFF", "WRONG_NUMBER", "CALL_BACK"])
        .optional(),
      ai: z.record(z.unknown()).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { type, title, description, durationSec, outcome, ai } = req.body;
    const meta =
      durationSec !== undefined || outcome || ai
        ? { durationSec, outcome, ai, tracked: durationSec !== undefined }
        : undefined;
    await addActivity(req.params.id, req.user!.id, type, title, description, meta);
    // Touch updatedAt so the lead shows as recently worked on; a logged call also marks it called.
    await prisma.lead
      .update({ where: { id: req.params.id }, data: type === "CALL" ? { lastCalledAt: new Date() } : {} })
      .catch(() => undefined);
    res.status(201).json({ success: true, message: "Interaction logged" });
  })
);

// ---- Follow-ups ----
router.post(
  "/:id/followups",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      dueAt: z.coerce.date(),
      assignedToId: z.string().optional(),
      repeat: z.enum(["NONE", "DAILY", "WEEKLY", "MONTHLY"]).default("NONE"),
      notes: z.string().max(1000).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const followUp = await prisma.followUp.create({
      data: {
        leadId: req.params.id,
        assignedToId: req.body.assignedToId ?? req.user!.id,
        dueAt: req.body.dueAt,
        repeat: req.body.repeat,
        notes: req.body.notes,
        createdById: req.user!.id,
      },
      include: { assignedTo: { select: { id: true, name: true } } },
    });
    await addActivity(req.params.id, req.user!.id, "FOLLOWUP", "Follow-up scheduled", req.body.notes);
    if (followUp.assignedToId !== req.user!.id) {
      const lead = await prisma.lead.findUnique({
        where: { id: req.params.id },
        select: { name: true, mobile: true },
      });
      if (lead) {
        notify(followUp.assignedToId, {
          title: "Follow-up assigned to you",
          body: `${lead.name} · ${followUp.dueAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}`,
          type: "FOLLOWUP",
          link: `/leads/${req.params.id}`,
          call: lead.mobile,
        });
      }
    }
    res.status(201).json({ success: true, data: followUp });
  })
);

router.patch(
  "/:id/followups/:followUpId",
  requirePermission("leads", "update"),
  validate({
    body: z.object({
      status: z.enum(["PENDING", "DONE", "CANCELLED"]).optional(),
      dueAt: z.coerce.date().optional(),
      notes: z.string().max(1000).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const existing = await prisma.followUp.findFirst({
      where: { id: req.params.followUpId, leadId: req.params.id },
    });
    if (!existing) throw ApiError.notFound("Follow-up not found");

    const followUp = await prisma.followUp.update({
      where: { id: existing.id },
      data: {
        ...req.body,
        completedAt: req.body.status === "DONE" ? new Date() : existing.completedAt,
      },
      include: { assignedTo: { select: { id: true, name: true } } },
    });

    // Recurring follow-ups roll forward automatically when completed.
    if (req.body.status === "DONE" && existing.repeat !== "NONE") {
      const next = new Date(existing.dueAt);
      if (existing.repeat === "DAILY") next.setDate(next.getDate() + 1);
      if (existing.repeat === "WEEKLY") next.setDate(next.getDate() + 7);
      if (existing.repeat === "MONTHLY") next.setMonth(next.getMonth() + 1);
      await prisma.followUp.create({
        data: {
          leadId: existing.leadId,
          assignedToId: existing.assignedToId,
          dueAt: next,
          repeat: existing.repeat,
          notes: existing.notes,
          createdById: req.user!.id,
        },
      });
    }
    res.json({ success: true, data: followUp });
  })
);

export default router;
