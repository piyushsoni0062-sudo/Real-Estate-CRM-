import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { requireAuth, requirePermission } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ApiError, asyncHandler } from "../../middleware/error";
import { buildOrderBy, paginated, paginationQuery, toSkipTake } from "../../utils/pagination";
import { logAudit } from "../../utils/audit";
import { canSeeMoney, hideBookingMoney, hideBookingsMoney } from "../../utils/money";

const router = Router();
router.use(requireAuth);

const bookingBody = z.object({
  leadId: z.string().min(1),
  propertyId: z.string().min(1),
  // Only admins (payments:manage) set money fields; for others the server uses the unit price.
  amount: z.coerce.number().positive().optional(),
  tokenAmount: z.coerce.number().nonnegative().optional().nullable(),
  paymentPlan: z.string().max(200).optional().nullable(),
  status: z.enum(["PENDING", "CONFIRMED", "CANCELLED", "COMPLETED"]).default("PENDING"),
  bookingDate: z.coerce.date().optional(),
  notes: z.string().max(2000).optional().nullable(),
});

const include = {
  lead: { select: { id: true, name: true, mobile: true } },
  customer: { select: { id: true, name: true } },
  property: { select: { id: true, title: true, code: true, price: true } },
  createdBy: { select: { id: true, name: true } },
  payments: { orderBy: { paidAt: "asc" as const } },
} satisfies Prisma.BookingInclude;

/** Moves the lead into the right status/stage for its booking lifecycle. */
async function syncLeadForBooking(
  tx: Prisma.TransactionClient,
  leadId: string,
  phase: "BOOKED" | "COMPLETED"
) {
  const [status, stage] = await Promise.all([
    tx.leadStatusOption.findFirst({ where: { name: { equals: "Booked" } } }),
    phase === "BOOKED"
      ? tx.pipelineStage
          .findFirst({ where: { name: { equals: "Booking" } } })
          .then(async (s) => s ?? tx.pipelineStage.findFirst({ where: { isWon: true } }))
      : tx.pipelineStage
          .findFirst({ where: { isWon: true } })
          .then(
            async (s) =>
              s ?? tx.pipelineStage.findFirst({ orderBy: { order: "desc" } })
          ),
  ]);
  await tx.lead.update({
    where: { id: leadId },
    data: {
      ...(status && { statusId: status.id }),
      ...(stage && { stageId: stage.id }),
    },
  });
}

// ---- GET /api/bookings ----
router.get(
  "/",
  requirePermission("bookings", "view"),
  validate({
    query: paginationQuery.extend({
      status: z.enum(["PENDING", "CONFIRMED", "CANCELLED", "COMPLETED"]).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof paginationQuery> & {
      status?: "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED";
      from?: Date;
      to?: Date;
    };
    const where: Prisma.BookingWhereInput = {
      ...(q.status && { status: q.status }),
      ...(q.from || q.to
        ? { bookingDate: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } }
        : {}),
      ...(q.search && {
        OR: [
          { lead: { name: { contains: q.search } } },
          { lead: { mobile: { contains: q.search } } },
          { property: { title: { contains: q.search } } },
          { property: { code: { contains: q.search } } },
        ],
      }),
    };
    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where, include,
        orderBy: buildOrderBy(q, ["bookingDate", "amount", "createdAt"], "bookingDate"),
        ...toSkipTake(q),
      }),
      prisma.booking.count({ where }),
    ]);
    res.json({ success: true, data: paginated(hideBookingsMoney(items, canSeeMoney(req.user)), total, q) });
  })
);

// ---- POST /api/bookings — books a unit, converts lead to customer ----
router.post(
  "/",
  requirePermission("bookings", "create"),
  validate({ body: bookingBody }),
  asyncHandler(async (req, res) => {
    const money = canSeeMoney(req.user);
    const input = req.body as z.infer<typeof bookingBody>;
    const [lead, property] = await Promise.all([
      prisma.lead.findFirst({ where: { id: input.leadId, deletedAt: null } }),
      prisma.property.findFirst({ where: { id: input.propertyId, deletedAt: null } }),
    ]);
    if (!lead) throw ApiError.notFound("Lead not found");
    if (!property) throw ApiError.notFound("Property not found");
    if (property.status === "SOLD" || property.status === "BOOKED") {
      throw ApiError.conflict(`Unit ${property.code} is already ${property.status.toLowerCase()}`);
    }
    // Non-admins cannot set the deal amount, token or payment plan: the booking
    // takes the unit's list price and an admin records payments later.
    const body = money
      ? input
      : { ...input, amount: undefined, tokenAmount: null, paymentPlan: null };
    const amount = body.amount ?? Number(property.price ?? 0);
    if (!(amount > 0)) throw ApiError.badRequest("Deal amount is required");

    const booking = await prisma.$transaction(async (tx) => {
      // Convert lead into a customer record (idempotent per lead).
      let customer = await tx.customer.findUnique({ where: { leadId: lead.id } });
      if (!customer) {
        customer = await tx.customer.create({
          data: {
            leadId: lead.id,
            name: lead.name,
            mobile: lead.mobile,
            email: lead.email,
            city: lead.city,
            address: lead.address,
            createdById: req.user!.id,
          },
        });
      }
      // Claim the unit atomically: if another booking got it first, this matches 0 rows.
      const claimed = await tx.property.updateMany({
        where: { id: property.id, status: { notIn: ["BOOKED", "SOLD"] } },
        data: { status: "BOOKED" },
      });
      if (!claimed.count) throw ApiError.conflict(`Unit ${property.code} was just booked by someone else`);
      // Move the lead to "Booked" status + "Booking" pipeline stage automatically.
      await syncLeadForBooking(tx, lead.id, "BOOKED");
      const created = await tx.booking.create({
        data: { ...body, amount, customerId: customer.id, createdById: req.user!.id },
        include,
      });
      // Record the token amount as the first payment, if given.
      if (body.tokenAmount && body.tokenAmount > 0) {
        await tx.payment.create({
          data: {
            bookingId: created.id,
            amount: body.tokenAmount,
            method: "TOKEN",
            notes: "Token amount at booking",
            createdById: req.user!.id,
          },
        });
      }
      return created;
    });

    await prisma.leadActivity.create({
      data: {
        leadId: lead.id,
        userId: req.user!.id,
        type: "BOOKING",
        title: `Booked ${property.title} (${property.code})`,
      },
    });
    logAudit(req, "CREATE", "Booking", booking.id, undefined, { ...body, amount });
    res.status(201).json({ success: true, data: hideBookingMoney(booking, money) });
  })
);

// ---- PATCH /api/bookings/:id ----
router.patch(
  "/:id",
  requirePermission("bookings", "update"),
  validate({ body: bookingBody.partial().omit({ leadId: true, propertyId: true }) }),
  asyncHandler(async (req, res) => {
    const before = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!before) throw ApiError.notFound("Booking not found");
    const money = canSeeMoney(req.user);
    if (!money && ["amount", "tokenAmount", "paymentPlan"].some((k) => req.body[k] !== undefined)) {
      throw ApiError.forbidden("Only an admin can change the deal amount or payment plan");
    }

    const booking = await prisma.$transaction(async (tx) => {
      const updated = await tx.booking.update({
        where: { id: before.id },
        data: req.body,
        include,
      });
      // Keep unit availability and the lead's pipeline stage in sync.
      if (req.body.status && req.body.status !== before.status) {
        const otherActive = await tx.booking.count({
          where: { propertyId: before.propertyId, id: { not: before.id }, status: { not: "CANCELLED" } },
        });
        if (req.body.status === "CANCELLED") {
          // Free the unit only if no other live booking holds it.
          if (!otherActive) {
            await tx.property.update({ where: { id: before.propertyId }, data: { status: "AVAILABLE" } });
          }
        } else if (before.status === "CANCELLED") {
          // Re-activating a cancelled booking: the unit must still be free.
          if (otherActive) throw ApiError.conflict("This unit has another active booking");
          await tx.property.update({
            where: { id: before.propertyId },
            data: { status: req.body.status === "COMPLETED" ? "SOLD" : "BOOKED" },
          });
          await syncLeadForBooking(tx, before.leadId, req.body.status === "COMPLETED" ? "COMPLETED" : "BOOKED");
        } else if (req.body.status === "COMPLETED") {
          await tx.property.update({ where: { id: before.propertyId }, data: { status: "SOLD" } });
          await syncLeadForBooking(tx, before.leadId, "COMPLETED");
        }
      }
      return updated;
    });
    logAudit(req, "UPDATE", "Booking", booking.id, { status: before.status }, req.body);
    res.json({ success: true, data: hideBookingMoney(booking, money) });
  })
);

// ---- POST /api/bookings/:id/payments — record a payment received ----
router.post(
  "/:id/payments",
  requirePermission("payments", "manage"),
  validate({
    body: z.object({
      amount: z.coerce.number().positive("Amount must be greater than 0"),
      method: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CHEQUE", "TOKEN", "OTHER"]).default("CASH"),
      reference: z.string().max(100).optional().nullable(),
      notes: z.string().max(500).optional().nullable(),
      paidAt: z.coerce.date().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const booking = await prisma.booking.findUnique({
      where: { id: req.params.id },
      include: { payments: true },
    });
    if (!booking) throw ApiError.notFound("Booking not found");
    if (booking.status === "CANCELLED") throw ApiError.badRequest("Cannot add a payment to a cancelled booking");
    const paid = booking.payments.reduce((sum, p) => sum + Number(p.amount), 0);
    const due = Number(booking.amount) - paid;
    if (req.body.amount > due + 0.5) {
      throw ApiError.badRequest(
        `Payment exceeds the balance due (₹${Math.max(due, 0).toLocaleString("en-IN")})`
      );
    }

    const payment = await prisma.payment.create({
      data: { ...req.body, bookingId: booking.id, createdById: req.user!.id },
    });
    await prisma.leadActivity.create({
      data: {
        leadId: booking.leadId,
        userId: req.user!.id,
        type: "BOOKING",
        title: `Payment received: ₹${req.body.amount.toLocaleString("en-IN")} (${req.body.method})`,
        description: req.body.reference ?? undefined,
      },
    });
    logAudit(req, "CREATE", "Payment", payment.id, undefined, req.body);
    res.status(201).json({ success: true, data: payment });
  })
);

// ---- DELETE /api/bookings/:id/payments/:paymentId — admin correction ----
router.delete(
  "/:id/payments/:paymentId",
  requirePermission("payments", "manage"),
  asyncHandler(async (req, res) => {
    const payment = await prisma.payment.findFirst({
      where: { id: req.params.paymentId, bookingId: req.params.id },
    });
    if (!payment) throw ApiError.notFound("Payment not found");
    await prisma.payment.delete({ where: { id: payment.id } });
    logAudit(req, "DELETE", "Payment", payment.id, payment);
    res.json({ success: true, message: "Payment removed" });
  })
);

export default router;
