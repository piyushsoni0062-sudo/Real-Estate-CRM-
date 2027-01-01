import { Prisma } from "@prisma/client";
import type { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma";
import { hasPermission } from "../middleware/auth";
import { ApiError } from "../middleware/error";

type ScopeUser = NonNullable<Request["user"]>;

/**
 * Lead visibility: roles with `leads:view_all` (or `leads:manage`, or Super Admin)
 * see every lead; everyone else sees only leads assigned to them or created by them.
 */
export function canViewAllLeads(user: ScopeUser): boolean {
  return hasPermission(user, "leads", "view_all");
}

export function leadScope(user: ScopeUser): Prisma.LeadWhereInput {
  if (canViewAllLeads(user)) return {};
  return { OR: [{ assignedToId: user.id }, { createdById: user.id }] };
}

/** Combine a lead filter with the user's scope (keeps any OR the filter already has). */
export function scopedLeadWhere(user: ScopeUser, where: Prisma.LeadWhereInput): Prisma.LeadWhereInput {
  const scope = leadScope(user);
  return Object.keys(scope).length ? { AND: [where, scope] } : where;
}

/** Throws 404 unless the user may see this lead. */
export async function assertLeadAccess(user: ScopeUser, leadId: string): Promise<void> {
  if (canViewAllLeads(user)) return;
  const ok = await prisma.lead.count({ where: scopedLeadWhere(user, { id: leadId, deletedAt: null }) });
  if (!ok) throw ApiError.notFound("Lead not found");
}

/** router.param handler: guards every /:id route of the leads router. */
export async function leadIdParam(req: Request, _res: Response, next: NextFunction, id: string) {
  try {
    if (req.user) await assertLeadAccess(req.user, id);
    next();
  } catch (err) {
    next(err);
  }
}
