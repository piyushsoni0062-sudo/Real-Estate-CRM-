import { Router, Request } from "express";
import { z } from "zod";
import { Prisma, ExpenseStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { requireAuth, hasPermission } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ApiError, asyncHandler } from "../../middleware/error";
import { deleteStoredFile, storeFile, upload } from "../../lib/uploader";
import { paginated, paginationQuery, toSkipTake } from "../../utils/pagination";
import { logAudit, notify, notifyRoles } from "../../utils/audit";

/**
 * Office expenses. Every signed-in user records and sees their own; users with
 * expenses:manage (Super Admin, Admin, Accountant) see everyone's, approve or
 * reject them and mark them paid.
 */
const router = Router();
router.use(requireAuth);

const MAX_BILLS = 5;
const APPROVER_ROLES = ["Super Admin", "Admin", "Accountant"];

export const EXPENSE_CATEGORIES = [
  "Travel / Fuel",
  "Office Supplies",
  "Printing & Stationery",
  "Tea / Food",
  "Client Meeting",
  "Marketing / Ads",
  "Site Expense",
  "Electricity / Internet / Phone",
  "Repair & Maintenance",
  "Salary Advance",
  "Other",
] as const;
export const PAYMENT_MODES = ["Cash", "UPI", "Card", "Bank Transfer", "Company Account"] as const;

const canManage = (req: Request) => hasPermission(req.user!, "expenses", "manage");

const include = {
  user: { select: { id: true, name: true, avatarUrl: true } },
  reviewedBy: { select: { id: true, name: true } },
  bills: { orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.ExpenseInclude;

const rupees = (n: Prisma.Decimal | number) => `₹${Number(n).toLocaleString("en-IN")}`;

/** Only bill photos and PDFs are accepted for expenses. */
function billFiles(req: Request): Express.Multer.File[] {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  for (const f of files) {
    if (!f.mimetype.startsWith("image/") && f.mimetype !== "application/pdf") {
      throw ApiError.badRequest("Bill must be a photo (JPG/PNG/WEBP) or a PDF");
    }
  }
  return files;
}

async function saveBills(expenseId: string, files: Express.Multer.File[]) {
  for (const f of files) {
    const stored = await storeFile(f);
    await prisma.expenseBill.create({
      data: {
        expenseId,
        url: stored.url,
        publicId: stored.publicId,
        provider: stored.provider,
        mimeType: f.mimetype,
        size: f.size,
      },
    });
  }
}

async function loadForUser(req: Request, id: string) {
  const expense = await prisma.expense.findUnique({ where: { id }, include });
  // Someone else's expense reads as "not found" to a user without expenses:manage.
  if (!expense || (expense.userId !== req.user!.id && !canManage(req))) {
    throw ApiError.notFound("Expense not found");
  }
  return expense;
}

// Multipart fields arrive as strings; empty strings mean "not given".
const blankToUndef = (v: unknown) => (v === "" || v === "null" ? undefined : v);
const expenseFields = z.object({
  date: z.coerce.date(),
  amount: z.coerce.number().positive("Amount must be more than 0").max(10_000_000),
  category: z.enum(EXPENSE_CATEGORIES),
  paymentMode: z.enum(PAYMENT_MODES),
  paidTo: z.preprocess(blankToUndef, z.string().trim().max(160).optional()),
  description: z.preprocess(blankToUndef, z.string().trim().max(2000).optional()),
});

// ---- GET /api/expenses/meta — categories, payment modes, whether I can approve ----
router.get("/meta", (req, res) => {
  res.json({
    success: true,
    data: { categories: EXPENSE_CATEGORIES, paymentModes: PAYMENT_MODES, canManage: canManage(req) },
  });
});

// ---- GET /api/expenses — list + totals for the same filter ----
router.get(
  "/",
  validate({
    query: paginationQuery.extend({
      status: z.nativeEnum(ExpenseStatus).optional(),
      userId: z.string().optional(),
      category: z.string().optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as z.infer<typeof paginationQuery> & {
      status?: ExpenseStatus;
      userId?: string;
      category?: string;
      from?: Date;
      to?: Date;
    };
    const where: Prisma.ExpenseWhereInput = {
      userId: canManage(req) ? q.userId || undefined : req.user!.id,
      status: q.status,
      category: q.category || undefined,
      date: q.from || q.to ? { gte: q.from, lte: q.to } : undefined,
    };
    if (q.search) {
      where.OR = [
        { paidTo: { contains: q.search } },
        { description: { contains: q.search } },
        { user: { name: { contains: q.search } } },
      ];
    }
    const [items, total, byStatus] = await Promise.all([
      prisma.expense.findMany({
        where,
        include,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        ...toSkipTake(q),
      }),
      prisma.expense.count({ where }),
      prisma.expense.groupBy({
        by: ["status"],
        where: { ...where, status: undefined },
        _sum: { amount: true },
        _count: true,
      }),
    ]);
    const summary = Object.fromEntries(
      Object.values(ExpenseStatus).map((s) => {
        const row = byStatus.find((b) => b.status === s);
        return [s, { amount: Number(row?._sum.amount ?? 0), count: row?._count ?? 0 }];
      })
    );
    res.json({ success: true, data: { ...paginated(items, total, q), summary } });
  })
);

// ---- GET /api/expenses/:id ----
router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await loadForUser(req, req.params.id) });
  })
);

// ---- POST /api/expenses — multipart: fields + up to 5 "bills" files ----
router.post(
  "/",
  upload.array("bills", MAX_BILLS),
  validate({ body: expenseFields }),
  asyncHandler(async (req, res) => {
    const files = billFiles(req);
    const body = req.body as z.infer<typeof expenseFields>;
    const expense = await prisma.expense.create({
      data: { ...body, userId: req.user!.id },
    });
    await saveBills(expense.id, files);
    const full = await prisma.expense.findUniqueOrThrow({ where: { id: expense.id }, include });
    logAudit(req, "CREATE", "Expense", expense.id, undefined, body);
    void notifyRoles(
      APPROVER_ROLES,
      {
        title: `New expense: ${rupees(body.amount)}`,
        body: `${req.user!.name} · ${body.category}${body.paidTo ? ` · ${body.paidTo}` : ""}`,
        type: "EXPENSE",
        link: "/expenses",
      },
      [req.user!.id]
    );
    res.status(201).json({ success: true, data: full });
  })
);

// ---- PATCH /api/expenses/:id — owner edits while pending/rejected (re-submits) ----
router.patch(
  "/:id",
  upload.array("bills", MAX_BILLS),
  validate({
    body: expenseFields.partial().extend({
      removeBillIds: z.preprocess(
        (v) => (v === undefined || v === "" ? [] : Array.isArray(v) ? v : String(v).split(",")),
        z.array(z.string()).max(20)
      ),
    }),
  }),
  asyncHandler(async (req, res) => {
    const files = billFiles(req);
    const before = await loadForUser(req, req.params.id);
    const isOwner = before.userId === req.user!.id;
    if (!isOwner && !canManage(req)) throw ApiError.forbidden();
    if (before.status === "APPROVED" || before.status === "PAID") {
      throw ApiError.badRequest("An approved or paid expense cannot be edited");
    }
    const { removeBillIds, ...fields } = req.body as Partial<z.infer<typeof expenseFields>> & {
      removeBillIds: string[];
    };
    const removing = before.bills.filter((b) => removeBillIds.includes(b.id));
    if (before.bills.length - removing.length + files.length > MAX_BILLS) {
      throw ApiError.badRequest(`At most ${MAX_BILLS} bill photos per expense`);
    }
    await prisma.expense.update({
      where: { id: before.id },
      // Editing a rejected expense sends it back for approval.
      data: {
        ...fields,
        ...(before.status === "REJECTED" && isOwner
          ? { status: "PENDING", reviewedById: null, reviewedAt: null }
          : {}),
      },
    });
    if (removing.length) {
      await prisma.expenseBill.deleteMany({ where: { id: { in: removing.map((b) => b.id) } } });
      for (const b of removing) await deleteStoredFile(b);
    }
    await saveBills(before.id, files);
    const full = await prisma.expense.findUniqueOrThrow({ where: { id: before.id }, include });
    logAudit(req, "UPDATE", "Expense", before.id, { amount: before.amount, status: before.status }, fields);
    res.json({ success: true, data: full });
  })
);

// ---- POST /api/expenses/:id/review — approve / reject / mark paid ----
router.post(
  "/:id/review",
  validate({
    body: z.object({
      status: z.enum(["APPROVED", "REJECTED", "PAID"]),
      note: z.string().trim().max(1000).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    if (!canManage(req)) throw ApiError.forbidden();
    const before = await loadForUser(req, req.params.id);
    const { status, note } = req.body as { status: "APPROVED" | "REJECTED" | "PAID"; note?: string };
    if (status === "REJECTED" && !note) throw ApiError.badRequest("Please write why it is rejected");
    if (status === "PAID" && before.status === "REJECTED") {
      throw ApiError.badRequest("A rejected expense cannot be marked paid");
    }
    const updated = await prisma.expense.update({
      where: { id: before.id },
      data: {
        status,
        reviewNote: note ?? before.reviewNote,
        reviewedById: req.user!.id,
        reviewedAt: new Date(),
        paidAt: status === "PAID" ? new Date() : status === "REJECTED" ? null : before.paidAt,
      },
      include,
    });
    logAudit(req, "REVIEW", "Expense", before.id, { status: before.status }, { status, note });
    if (before.userId !== req.user!.id) {
      const word = status === "APPROVED" ? "approved ✅" : status === "PAID" ? "paid 💰" : "rejected ❌";
      notify(before.userId, {
        title: `Expense ${word}: ${rupees(before.amount)}`,
        body: `${before.category}${note ? ` — ${note}` : ""}`,
        type: "EXPENSE",
        link: "/expenses",
      });
    }
    res.json({ success: true, data: updated });
  })
);

// ---- DELETE /api/expenses/:id — owner while pending/rejected; approvers any ----
router.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const before = await loadForUser(req, req.params.id);
    const isOwner = before.userId === req.user!.id;
    if (!canManage(req) && !(isOwner && (before.status === "PENDING" || before.status === "REJECTED"))) {
      throw ApiError.badRequest("Only a pending or rejected expense can be deleted");
    }
    await prisma.expense.delete({ where: { id: before.id } });
    for (const b of before.bills) await deleteStoredFile(b);
    logAudit(req, "DELETE", "Expense", before.id, { amount: before.amount, category: before.category });
    res.json({ success: true, message: "Expense deleted" });
  })
);

export default router;
