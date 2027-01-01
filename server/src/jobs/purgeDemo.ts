import { prisma } from "../lib/prisma";
import { hashPassword } from "../lib/password";

const MARKER = "demo_data_purged_at";

/**
 * One-time go-live cleanup, run at startup when PURGE_DEMO_DATA=true.
 * Removes every demo business record (leads, projects, units, bookings, tasks,
 * attendance, notifications…) and all users except the Super Admin, whose
 * login is reset from ADMIN_MOBILE / ADMIN_PASSWORD / ADMIN_NAME.
 * Keeps configuration: roles, permissions, departments, lead statuses,
 * sources, pipeline stages, templates, integrations and company settings.
 * Runs once: a marker setting blocks any repeat, even if the flag stays on.
 */
export async function purgeDemoDataIfRequested(): Promise<void> {
  if (process.env.PURGE_DEMO_DATA !== "true") return;
  if (await prisma.setting.findUnique({ where: { key: MARKER } })) {
    console.log("↩︎  Demo data already purged — remove PURGE_DEMO_DATA from env.");
    return;
  }
  const adminPassword = process.env.ADMIN_PASSWORD ?? "";
  const adminMobile = process.env.ADMIN_MOBILE?.trim();
  if (adminPassword.length < 8) {
    console.error("❌ Purge skipped: ADMIN_PASSWORD (min 8 chars) is required.");
    return;
  }
  if (adminMobile && !/^[6-9]\d{9}$/.test(adminMobile)) {
    console.error("❌ Purge skipped: ADMIN_MOBILE must be a 10-digit mobile.");
    return;
  }

  const admin = await prisma.user.findFirst({
    where: { deletedAt: null, role: { name: "Super Admin" } },
    orderBy: { createdAt: "asc" },
  });
  if (!admin) {
    console.error("❌ Purge skipped: no Super Admin account found.");
    return;
  }

  console.log("🧹 Purging demo data…");
  const passwordHash = await hashPassword(adminPassword);
  await prisma.$transaction(
    async (tx) => {
      await tx.payment.deleteMany({});
      await tx.booking.deleteMany({});
      await tx.siteVisit.deleteMany({});
      await tx.followUp.deleteMany({});
      await tx.leadActivity.deleteMany({});
      await tx.leadNote.deleteMany({});
      await tx.leadDocument.deleteMany({});
      await tx.taskComment.deleteMany({});
      await tx.task.deleteMany({});
      await tx.customer.updateMany({ data: { referredById: null } });
      await tx.customer.deleteMany({});
      await tx.lead.deleteMany({});
      await tx.priceHistory.deleteMany({});
      await tx.property.deleteMany({});
      await tx.project.deleteMany({});
      await tx.fileUpload.deleteMany({});
      await tx.attendance.deleteMany({});
      await tx.leave.deleteMany({});
      await tx.notification.deleteMany({});
      await tx.pushSubscription.deleteMany({});
      await tx.auditLog.deleteMany({});
      await tx.refreshToken.deleteMany({}); // everyone is signed out
      await tx.teamMember.deleteMany({});
      await tx.team.deleteMany({});
      await tx.user.deleteMany({ where: { id: { not: admin.id } } });
      await tx.user.update({
        where: { id: admin.id },
        data: {
          passwordHash,
          isActive: true,
          email: null,
          salesTarget: null,
          ...(adminMobile && { mobile: adminMobile }),
          ...(process.env.ADMIN_NAME?.trim() && { name: process.env.ADMIN_NAME.trim() }),
        },
      });
      await tx.setting.create({ data: { key: MARKER, value: new Date().toISOString() } });
    },
    { timeout: 120_000, maxWait: 20_000 }
  );
  console.log("✅ Demo data purged. Only the Super Admin account remains.");
}
