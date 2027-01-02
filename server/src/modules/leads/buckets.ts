import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";

/**
 * The simple lead view sorts every lead into exactly one "bucket", the way a
 * sales caller thinks about them:
 *
 *   fresh           never called yet (status New / Assigned, no call logged)
 *   called          called, no result yet (New / Assigned with a call, Contacted,
 *                   and any custom status that fits nowhere else)
 *   interested      Interested, Follow-up, Site Visit, Negotiation
 *   booked          Booked
 *   not_interested  Lost
 *   junk            Junk
 *
 * Buckets are worked out from the existing statuses, so no lead data changes.
 */
export const BUCKETS = ["fresh", "called", "interested", "booked", "not_interested", "junk"] as const;
export type Bucket = (typeof BUCKETS)[number];

const NAMES: Record<Exclude<Bucket, "called">, string[]> = {
  fresh: ["new", "assigned"],
  interested: ["interested", "follow-up", "follow up", "followup", "site visit", "negotiation"],
  booked: ["booked"],
  not_interested: ["lost", "not interested"],
  junk: ["junk", "spam"],
};

/** Status ids per group, read fresh each time (admins can add statuses in Settings). */
export async function statusGroups() {
  const all = await prisma.leadStatusOption.findMany({ select: { id: true, name: true, order: true } });
  const ids = (names: string[]) => all.filter((s) => names.includes(s.name.trim().toLowerCase())).map((s) => s.id);
  const groups = {
    fresh: ids(NAMES.fresh),
    interested: ids(NAMES.interested),
    booked: ids(NAMES.booked),
    not_interested: ids(NAMES.not_interested),
    junk: ids(NAMES.junk),
  };
  const known = new Set(Object.values(groups).flat());
  const other = all.filter((s) => !known.has(s.id)).map((s) => s.id);
  const byName = (name: string) => all.find((s) => s.name.trim().toLowerCase() === name)?.id;
  return { ...groups, other, all, byName };
}

type Groups = Awaited<ReturnType<typeof statusGroups>>;

export function bucketWhere(bucket: Bucket, g: Groups): Prisma.LeadWhereInput {
  switch (bucket) {
    case "fresh":
      return { statusId: { in: g.fresh }, lastCalledAt: null };
    case "called":
      return {
        OR: [
          { statusId: { in: g.fresh }, lastCalledAt: { not: null } },
          { statusId: { in: g.other } },
        ],
      };
    default:
      return { statusId: { in: g[bucket] } };
  }
}

export function bucketOf(statusId: string, lastCalledAt: Date | null, g: Groups): Bucket {
  if (g.fresh.includes(statusId)) return lastCalledAt ? "called" : "fresh";
  for (const b of ["interested", "booked", "not_interested", "junk"] as const) {
    if (g[b].includes(statusId)) return b;
  }
  return "called";
}
