import { Request } from "express";
import { prisma } from "../lib/prisma";
import { sendPushToUser } from "../lib/push";

/** Fire-and-forget audit log entry — never blocks or fails the request. */
export function logAudit(
  req: Request,
  action: string,
  entity: string,
  entityId?: string | null,
  before?: unknown,
  after?: unknown
): void {
  prisma.auditLog
    .create({
      data: {
        userId: req.user?.id ?? null,
        action,
        entity,
        entityId: entityId ?? null,
        before: before === undefined ? undefined : JSON.parse(JSON.stringify(before)),
        after: after === undefined ? undefined : JSON.parse(JSON.stringify(after)),
        ip: req.ip,
      },
    })
    .catch((err) => console.error("Audit log failed:", err));
}

export interface NotifyData {
  title: string;
  body?: string;
  type?: string;
  link?: string;
  /** Phone number: adds a "Call" button to the push notification. */
  call?: string;
}

/** Create an in-app notification for a user and push it to their devices — fire-and-forget. */
export function notify(userId: string, data: NotifyData): void {
  const { call, ...row } = data;
  prisma.notification
    .create({ data: { userId, ...row } })
    .then((n) =>
      sendPushToUser(userId, {
        title: row.title,
        body: row.body,
        link: row.link,
        tag: `${row.type ?? "GENERAL"}-${n.id}`,
        call,
      })
    )
    .catch((err) => console.error("Notification failed:", err));
}

/** Notify every active user holding one of these roles (e.g. new-lead alerts to admins). */
export async function notifyRoles(
  roles: string[],
  data: NotifyData,
  exceptUserIds: (string | null | undefined)[] = []
): Promise<void> {
  const users = await prisma.user.findMany({
    where: { deletedAt: null, isActive: true, role: { name: { in: roles } } },
    select: { id: true },
  });
  for (const u of users) if (!exceptUserIds.includes(u.id)) notify(u.id, data);
}

/** Roles that get an alert for every new lead. */
export const LEAD_ALERT_ROLES = ["Super Admin", "Admin", "Manager"];
