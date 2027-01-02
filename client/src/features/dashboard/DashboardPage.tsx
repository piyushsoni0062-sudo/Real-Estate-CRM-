import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  Banknote,
  CalendarCheck,
  CheckSquare,
  PhoneCall,
  Sparkles,
  UserCheck,
  UsersRound,
  Wallet,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, ApiResponse, errorMessage } from "@/lib/api";
import { formatINR, formatDateTime, timeAgo } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ErrorState,
  PageHeader,
  Skeleton,
  Badge,
  Dialog,
} from "@/components/ui/primitives";
import { useLeadStatuses } from "@/lib/lookups";
import { BUCKET_META, useBucketCounts, type Bucket } from "@/features/leads/LeadsPage";
import { useAuth } from "@/lib/auth";

interface DashboardData {
  cards: {
    todaysLeads: number;
    newLeads: number;
    openFollowUps: number;
    siteVisitsToday: number;
    bookings: number;
    revenue: number | null;
    pendingTasks: number;
    presentEmployees: number;
  };
  charts: {
    leadSources: Array<{ name: string; color: string; value: number }>;
    salesFunnel: Array<{ name: string; color: string; value: number }>;
    monthlyRevenue: Array<{ month: string; revenue: number }>;
    employeePerformance: Array<{ name: string; leads: number; revenue: number | null; target: number | null }>;
    propertyPerformance: Array<{ name: string; leads: number; total: number; sold: number }>;
  };
  lists: {
    recentBookings: Array<{
      id: string;
      amount: string;
      status: string;
      createdAt: string;
      lead: { name: string };
      property: { title: string; code: string };
    }>;
    upcomingFollowUps: Array<{
      id: string;
      dueAt: string;
      notes: string | null;
      lead: { id: string; name: string; mobile: string };
      assignedTo: { name: string };
    }>;
    todaysTasks: Array<{
      id: string;
      title: string;
      priority: string;
      dueAt: string | null;
      assignedTo: { name: string } | null;
    }>;
    latestActivities: Array<{
      id: string;
      title: string;
      createdAt: string;
      user: { name: string } | null;
      lead: { id: string; name: string } | null;
    }>;
  };
}

const CARD_DEFS = [
  { key: "todaysLeads", label: "Aaj aayi leads (sab team)", icon: Sparkles, color: "text-blue-600 bg-blue-600/10" },
  { key: "bookings", label: "Bookings (is mahine)", icon: Banknote, color: "text-emerald-600 bg-emerald-600/10" },
  { key: "revenue", label: "Revenue (is mahine)", icon: Wallet, color: "text-green-600 bg-green-600/10", money: true },
  { key: "presentEmployees", label: "Aaj office mein", icon: UserCheck, color: "text-cyan-600 bg-cyan-600/10" },
] as const;

export default function DashboardPage() {
  const { user, can } = useAuth();
  // Revenue and deal amounts are admin-only.
  const money = can("payments", "manage");
  const cardDefs = CARD_DEFS.filter((d) => money || !("money" in d && d.money));
  // Charts and business totals are for people who see every lead (admins, managers).
  const overview = can("leads", "view_all");
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["dashboard"],
    queryFn: async () => (await api.get<ApiResponse<DashboardData>>("/dashboard")).data.data,
  });
  const navigate = useNavigate();
  const { data: statuses } = useLeadStatuses();
  const [followUpsOpen, setFollowUpsOpen] = useState(false);
  // Where each stat card leads when tapped.
  const newStatusId = statuses?.length
    ? [...statuses].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0].id
    : "";
  const cardTarget: Record<string, string | (() => void)> = {
    todaysLeads: "/leads?created=today",
    newLeads: newStatusId ? `/leads?status=${newStatusId}` : "/leads",
    openFollowUps: () => setFollowUpsOpen(true),
    siteVisitsToday: "/site-visits?day=today",
    bookings: "/customers",
    revenue: "/customers",
    pendingTasks: "/tasks",
    presentEmployees: "/attendance",
  };
  const openCard = (key: string) => {
    const t = cardTarget[key];
    if (typeof t === "function") t();
    else if (t) navigate(t);
  };

  if (isError) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      </>
    );
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title={`Namaste, ${user?.name.split(" ")[0]} 👋`}
        description="Aaj ka kaam neeche step by step hai — upar se shuru karein."
      />

      <TodaySteps openFollowUps={data?.cards.openFollowUps} siteVisitsToday={data?.cards.siteVisitsToday} pendingTasks={data?.cards.pendingTasks} onFollowUps={() => setFollowUpsOpen(true)} />

      <LeadHealth />

      <FollowUpsDialog open={followUpsOpen} onClose={() => setFollowUpsOpen(false)} />

      {/* Lists */}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>📞 Aane wale follow-ups</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {isLoading ? (
              <ListSkeleton />
            ) : data!.lists.upcomingFollowUps.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No pending follow-ups.</p>
            ) : (
              data!.lists.upcomingFollowUps.map((f) => (
                <Link
                  key={f.id}
                  to={`/leads/${f.lead.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{f.lead.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {f.notes ?? f.lead.mobile} · {f.assignedTo.name}
                    </p>
                  </div>
                  <Badge color="#F59E0B">{formatDateTime(f.dueAt)}</Badge>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>✅ Aaj ke tasks</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {isLoading ? (
              <ListSkeleton />
            ) : data!.lists.todaysTasks.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No tasks due today.</p>
            ) : (
              data!.lists.todaysTasks.map((t) => (
                <Link
                  key={t.id}
                  to="/tasks"
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{t.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t.assignedTo?.name ?? "Unassigned"}
                    </p>
                  </div>
                  <Badge
                    color={
                      t.priority === "URGENT"
                        ? "#EF4444"
                        : t.priority === "HIGH"
                          ? "#F97316"
                          : "#64748B"
                    }
                  >
                    {t.priority}
                  </Badge>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>🕒 Haal ki activity</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {isLoading ? (
              <ListSkeleton />
            ) : (
              data!.lists.latestActivities.map((a) => (
                <div key={a.id} className="rounded-lg px-2 py-2">
                  <p className="truncate text-sm">
                    <span className="font-medium">{a.user?.name ?? "System"}</span>{" "}
                    <span className="text-muted-foreground">— {a.title}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {a.lead && (
                      <Link to={`/leads/${a.lead.id}`} className="text-primary hover:underline">
                        {a.lead.name}
                      </Link>
                    )}{" "}
                    · {timeAgo(a.createdAt)}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>


      {overview && (
        <>
          <h2 className="mb-3 mt-8 flex items-center gap-2 text-lg font-bold">📊 Business overview <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Sirf admin</span></h2>
      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {cardDefs.map((def) => (
          <Card
            key={def.key}
            role="button"
            tabIndex={0}
            onClick={() => openCard(def.key)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && openCard(def.key)}
            className="cursor-pointer p-4 transition hover:border-primary/40 hover:shadow-md active:scale-[0.98]"
          >
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-9 w-9 rounded-xl" />
                <Skeleton className="h-6 w-16" />
                <Skeleton className="h-3 w-24" />
              </div>
            ) : (
              <>
                <span className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${def.color}`}>
                  <def.icon className="h-[18px] w-[18px]" />
                </span>
                <p className="mt-2.5 text-2xl font-bold tracking-tight">
                  {"money" in def && def.money
                    ? formatINR(data!.cards[def.key])
                    : (data!.cards[def.key] ?? 0).toLocaleString("en-IN")}
                </p>
                <p className="text-xs font-medium text-muted-foreground">{def.label}</p>
              </>
            )}
          </Card>
        ))}
      </div>

      {/* Charts row 1 */}
      <div className={`mt-6 grid gap-4 ${money ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        {money && (
        <Card>
          <CardHeader>
            <CardTitle>Monthly Revenue</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data!.charts.monthlyRevenue}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis
                    tickFormatter={(v: number) => formatINR(v)}
                    tick={{ fontSize: 11 }}
                    stroke="hsl(var(--muted-foreground))"
                    width={70}
                  />
                  <Tooltip
                    formatter={(v) => [formatINR(Number(v)), "Revenue"]}
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid hsl(var(--border))",
                      background: "hsl(var(--card))",
                      color: "hsl(var(--card-foreground))",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="revenue"
                    stroke="hsl(var(--primary))"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Lead Sources</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data!.charts.leadSources.filter((s) => s.value > 0)}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={45}
                    outerRadius={75}
                    paddingAngle={2}
                  >
                    {data!.charts.leadSources
                      .filter((s) => s.value > 0)
                      .map((s) => (
                        <Cell key={s.name} fill={s.color} />
                      ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid hsl(var(--border))",
                      background: "hsl(var(--card))",
                      color: "hsl(var(--card-foreground))",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sales Funnel</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data!.charts.salesFunnel} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={82}
                    tick={{ fontSize: 11 }}
                    stroke="hsl(var(--muted-foreground))"
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid hsl(var(--border))",
                      background: "hsl(var(--card))",
                      color: "hsl(var(--card-foreground))",
                    }}
                  />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]}>
                    {data!.charts.salesFunnel.map((s) => (
                      <Cell key={s.name} fill={s.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Charts row 2 */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Employee Performance (this month)</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data!.charts.employeePerformance.slice(0, 6)}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tickFormatter={(v: number) => (money ? formatINR(v) : String(v))} tick={{ fontSize: 11 }} width={money ? 70 : 40} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
                  <Tooltip
                    formatter={(v, name) =>
                      money
                        ? [formatINR(Number(v)), name === "Achieved" ? "Achieved" : "Target"]
                        : [Number(v), "Leads"]
                    }
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid hsl(var(--border))",
                      background: "hsl(var(--card))",
                      color: "hsl(var(--card-foreground))",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  {money ? (
                    <>
                      <Bar dataKey="revenue" name="Achieved" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="target" name="Target" fill="hsl(var(--border))" radius={[6, 6, 0, 0]} />
                    </>
                  ) : (
                    <Bar dataKey="leads" name="Leads" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Project Performance</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data!.charts.propertyPerformance}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: "1px solid hsl(var(--border))",
                      background: "hsl(var(--card))",
                      color: "hsl(var(--card-foreground))",
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="leads" name="Leads" fill="#8B5CF6" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="sold" name="Sold/Booked" fill="#10B981" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent bookings */}
      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Recent Bookings</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <ListSkeleton />
          ) : data!.lists.recentBookings.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No bookings yet.</p>
          ) : (
            <div className="divide-y">
              {data!.lists.recentBookings.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="text-sm font-medium">{b.lead.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {b.property.title} ({b.property.code})
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {money && <p className="text-sm font-semibold">{formatINR(b.amount)}</p>}
                    <Badge
                      color={
                        b.status === "CONFIRMED" || b.status === "COMPLETED" ? "#10B981" : "#F59E0B"
                      }
                    >
                      {b.status}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
        </>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2 py-1">
      {Array.from({ length: 4 }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

type PendingFollowUp = {
  id: string;
  dueAt: string;
  notes: string | null;
  lead: { id: string; name: string; mobile: string };
  assignedTo: { name: string } | null;
};

/** The pending follow-ups counted on the "Open Follow-ups" card, overdue first. */
function FollowUpsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard-followups"],
    queryFn: async () =>
      (await api.get<ApiResponse<PendingFollowUp[]>>("/dashboard/followups")).data.data,
    enabled: open,
  });
  const now = Date.now();
  return (
    <Dialog open={open} onClose={onClose} title="Open Follow-ups" description="Pending follow-ups, sabse pehle wale upar">
      {isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !data?.length ? (
        <p className="text-sm text-muted-foreground">Koi pending follow-up nahi.</p>
      ) : (
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
          {data.map((f) => {
            const overdue = new Date(f.dueAt).getTime() < now;
            return (
              <li key={f.id}>
                <Link
                  to={`/leads/${f.lead.id}`}
                  onClick={onClose}
                  className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm hover:bg-muted"
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{f.lead.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {f.lead.mobile}
                      {f.assignedTo && ` · ${f.assignedTo.name}`}
                    </span>
                    {f.notes && <span className="mt-0.5 block truncate text-xs">{f.notes}</span>}
                  </span>
                  <span className={`shrink-0 text-right text-xs font-medium ${overdue ? "text-destructive" : "text-muted-foreground"}`}>
                    {overdue && <span className="block">Overdue</span>}
                    {formatDateTime(f.dueAt)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Today's work, one step after another                                */
/* ------------------------------------------------------------------ */

function TodaySteps({
  openFollowUps,
  siteVisitsToday,
  pendingTasks,
  onFollowUps,
}: {
  openFollowUps?: number;
  siteVisitsToday?: number;
  pendingTasks?: number;
  onFollowUps: () => void;
}) {
  const navigate = useNavigate();
  const { data: counts } = useBucketCounts();
  const steps = [
    {
      n: 1,
      title: "Nayi leads ko call karein",
      hint: "Jinko abhi tak call nahi hui",
      count: counts?.fresh,
      color: "#2563EB",
      icon: "📞",
      go: () => navigate("/leads?tab=fresh"),
    },
    {
      n: 2,
      title: "Call ka result daalein",
      hint: "Call ho gayi — Interested / Not Interested / Junk chunein",
      count: counts?.called,
      color: "#7C3AED",
      icon: "☎️",
      go: () => navigate("/leads?tab=called"),
    },
    {
      n: 3,
      title: "Follow-up calls karein",
      hint: "Jinko dobara call karna hai",
      count: openFollowUps,
      color: "#D97706",
      icon: "🔁",
      go: onFollowUps,
    },
    {
      n: 4,
      title: "Aaj ki site visits",
      hint: "Customer ko site dikhani hai",
      count: siteVisitsToday,
      color: "#EA580C",
      icon: "📍",
      go: () => navigate("/site-visits?day=today"),
    },
    {
      n: 5,
      title: "Baaki tasks",
      hint: "Team ke diye hue kaam",
      count: pendingTasks,
      color: "#E11D48",
      icon: "✅",
      go: () => navigate("/tasks"),
    },
  ];
  return (
    <section className="mb-6">
      <h2 className="mb-3 text-lg font-bold">Aaj ka kaam</h2>
      <ol className="space-y-2.5">
        {steps.map((s, i) => {
          const done = s.count === 0;
          return (
            <li key={s.n} className="animate-pop-in" style={{ animationDelay: `${i * 50}ms` }}>
              <button
                type="button"
                onClick={s.go}
                className="flex w-full items-center gap-3 rounded-2xl border bg-card p-3.5 text-left shadow-soft transition hover:shadow-md active:scale-[0.99]"
              >
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl"
                  style={{ background: `${s.color}1A` }}
                  aria-hidden
                >
                  {done ? "✔️" : s.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-bold uppercase tracking-wide" style={{ color: s.color }}>
                    Step {s.n}
                  </span>
                  <span className="block font-semibold leading-tight">{s.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{done ? "Sab ho gaya 👍" : s.hint}</span>
                </span>
                <span
                  className="min-w-[2.75rem] rounded-xl px-2 py-1.5 text-center text-xl font-extrabold"
                  style={done ? undefined : { background: s.color, color: "white" }}
                >
                  {s.count ?? "–"}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Where all of the viewer's leads stand. */
function LeadHealth() {
  const navigate = useNavigate();
  const { data: counts } = useBucketCounts();
  const tiles: Bucket[] = ["interested", "booked", "not_interested", "junk"];
  return (
    <section className="mb-6">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-lg font-bold">Meri leads ka haal</h2>
        <span className="text-sm text-muted-foreground">Kul {counts?.all ?? "–"}</span>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {tiles.map((b) => {
          const m = BUCKET_META[b];
          return (
            <button
              key={b}
              type="button"
              onClick={() => navigate(`/leads?tab=${b}`)}
              className="rounded-2xl border bg-card p-3 text-left shadow-soft transition hover:shadow-md active:scale-[0.98]"
              style={{ borderTop: `3px solid ${m.color}` }}
            >
              <span className="text-lg" aria-hidden>
                {m.emoji}
              </span>
              <p className="mt-1 text-2xl font-extrabold" style={{ color: m.color }}>
                {counts?.[b] ?? "–"}
              </p>
              <p className="text-xs font-medium text-muted-foreground">{m.label}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
