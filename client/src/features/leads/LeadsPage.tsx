import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import {
  BookUser,
  Smartphone,
  Ban,
  CalendarClock,
  ChevronRight,
  MessageCircle,
  Phone,
  PhoneCall,
  Plus,
  RotateCcw,
  Search,
  Table2,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { api, ApiResponse, errorMessage, Paginated } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLeadStatuses } from "@/lib/lookups";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, EmptyState, Input, Skeleton } from "@/components/ui/primitives";
import { QuickAddLead } from "./QuickAddLead";
import { CALLED_EVENT, startTrackedCall } from "./CallTracker";
import { useRefreshLeads } from "./quick/LeadActionHost";
import { agoHi, callTime, isGenericName, openLeadAction, prettyMobile, type QuickLead } from "./quick/leadActions";
import { canPickContacts, pickPhoneContacts, saveToPhone } from "./quick/phoneContacts";
import type { Lead } from "@/lib/types";

export type Bucket = "fresh" | "called" | "interested" | "booked" | "not_interested" | "junk";

export type InboxLead = Lead & {
  bucket: Bucket;
  lastCalledAt: string | null;
  callCount: number;
  nextFollowUp: { id: string; dueAt: string; notes: string | null } | null;
};

export const BUCKET_META: Record<
  Bucket,
  { label: string; short: string; emoji: string; color: string; step?: string; help: string; sort: string }
> = {
  fresh: {
    label: "Call karni hai",
    short: "Nayi",
    emoji: "📞",
    color: "#2563EB",
    step: "Step 1",
    help: "In nayi leads ko call karein. Call dabate hi lead apne-aap “Call ho gayi” mein chali jayegi.",
    sort: "createdAt",
  },
  called: {
    label: "Call ho gayi",
    short: "Call ho gayi",
    emoji: "☎️",
    color: "#7C3AED",
    step: "Step 2",
    help: "Inhe call kar chuke hain. Har lead par result chunein: Interested, Not Interested ya Junk. Jinhone call nahi uthaya, woh yahin rehti hain.",
    sort: "lastCalledAt",
  },
  interested: {
    label: "Interested",
    short: "Interested",
    emoji: "💚",
    color: "#059669",
    step: "Step 3",
    help: "Yeh customer interested hain. Follow-up call aur site visit time par karein, aur details bharte rahein.",
    sort: "updatedAt",
  },
  booked: {
    label: "Booked",
    short: "Booked",
    emoji: "🏠",
    color: "#16A34A",
    help: "Jinhone booking kar li.",
    sort: "updatedAt",
  },
  not_interested: {
    label: "Not Interested",
    short: "Not Interested",
    emoji: "🙅",
    color: "#D97706",
    help: "Inhone mana kar diya. Reason card par dikhta hai. Galti se daali ho to “Wapas laayen” dabayein.",
    sort: "updatedAt",
  },
  junk: {
    label: "Junk",
    short: "Junk",
    emoji: "🗑️",
    color: "#64748B",
    help: "Galat number, spam ya fake leads. Galti se daali ho to “Wapas laayen” dabayein.",
    sort: "updatedAt",
  },
};
export const BUCKET_ORDER: Bucket[] = ["fresh", "called", "interested", "booked", "not_interested", "junk"];

export function useBucketCounts() {
  return useQuery({
    queryKey: ["lead-buckets"],
    queryFn: async () =>
      (await api.get<ApiResponse<Record<Bucket | "all", number>>>("/leads/buckets")).data.data,
    refetchInterval: 60_000,
  });
}

export const toQuickLead = (l: InboxLead | Lead): QuickLead => ({
  id: l.id,
  name: l.name,
  mobile: l.mobile,
  projectId: l.projectId,
  propertyType: l.propertyType,
  propertySize: l.propertySize,
  budget: l.budget,
  requirement: l.requirement,
  assignedToId: l.assignedToId,
});

export default function LeadsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const refresh = useRefreshLeads();
  const [params, setParams] = useSearchParams();

  // Old links (dashboard, reports) filtered by status: they belong to the table view.
  useEffect(() => {
    if (params.get("status")) navigate(`/leads/table?status=${params.get("status")}`, { replace: true });
  }, [params, navigate]);

  const tab = (BUCKET_ORDER as string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Bucket) : "fresh";
  const createdToday = params.get("created") === "today";
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(params.get("new") === "1");
  const brokerParam = params.get("broker") ?? undefined;
  const { data: counts } = useBucketCounts();
  const activeTabRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [tab]);

  const setTab = (b: Bucket) => {
    const next = new URLSearchParams(params);
    next.set("tab", b);
    setParams(next, { replace: true });
    window.scrollTo({ top: 0 });
  };
  const clearToday = () => {
    const next = new URLSearchParams(params);
    next.delete("created");
    setParams(next, { replace: true });
  };

  // Debounced search
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const todayStart = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  }, []);

  const query = useInfiniteQuery({
    queryKey: ["lead-inbox", tab, search, createdToday],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      (
        await api.get<ApiResponse<Paginated<InboxLead>>>("/leads", {
          params: {
            // A search looks through every bucket.
            bucket: search ? undefined : tab,
            search: search || undefined,
            from: createdToday ? todayStart : undefined,
            page: pageParam,
            limit: 20,
            sortBy: search ? "updatedAt" : BUCKET_META[tab].sort,
            sortOrder: "desc",
          },
        })
      ).data.data,
    getNextPageParam: (last) => (last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
    placeholderData: keepPreviousData,
    // Other people's changes show up without a reload.
    refetchInterval: 60_000,
  });

  // A lead moves to "Call ho gayi" the moment the server marks it called.
  useEffect(() => {
    const onCalled = () => refresh();
    window.addEventListener(CALLED_EVENT, onCalled);
    return () => window.removeEventListener(CALLED_EVENT, onCalled);
  }, [refresh]);

  const leads = query.data?.pages.flatMap((p) => p.items) ?? [];
  const total = query.data?.pages[0]?.meta.total ?? 0;
  const meta = BUCKET_META[tab];

  return (
    <div className="animate-fade-in">
      {/* Header */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Leads</h1>
          <p className="text-sm text-muted-foreground">Call karein → result chunein → follow-up karein</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="icon" onClick={() => navigate("/leads/table")} aria-label="Table view" title="Table view: filter, export, import">
            <Table2 className="h-4 w-4" />
          </Button>
          {can("leads", "create") && canPickContacts() && <ImportFromPhone />}
          {can("leads", "create") && (
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" /> Lead
            </Button>
          )}
        </div>
      </div>

      {/* Search */}
      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Number ya naam se dhoondhein…"
          className="h-11 pl-9 pr-9"
          inputMode="search"
          aria-label="Lead dhoondhein"
        />
        {searchInput && (
          <button
            type="button"
            onClick={() => setSearchInput("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted-foreground hover:bg-muted"
            aria-label="Search saaf karein"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Bucket tabs */}
      {!search && (
        <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-10 -mx-4 mb-3 bg-background/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6">
          <div className="no-scrollbar flex gap-2 overflow-x-auto">
            {BUCKET_ORDER.map((b) => {
              const m = BUCKET_META[b];
              const active = b === tab;
              const n = counts?.[b];
              return (
                <button
                  key={b}
                  ref={active ? activeTabRef : undefined}
                  type="button"
                  onClick={() => setTab(b)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-semibold transition active:scale-95",
                    active ? "text-white shadow-md" : "bg-card text-foreground hover:bg-muted"
                  )}
                  style={active ? { background: m.color, borderColor: m.color } : undefined}
                >
                  <span aria-hidden>{m.emoji}</span>
                  {m.label}
                  {n !== undefined && (
                    <span
                      className={cn(
                        "min-w-[1.5rem] rounded-full px-1.5 text-center text-xs",
                        active ? "bg-white/25" : "bg-muted text-muted-foreground"
                      )}
                    >
                      {n}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* What to do here */}
      {!search ? (
        <div className="mb-3 flex gap-3 rounded-2xl border p-3 text-sm" style={{ borderColor: `${meta.color}40`, background: `${meta.color}0D` }}>
          <span className="text-xl" aria-hidden>
            {meta.emoji}
          </span>
          <p>
            {meta.step && <b style={{ color: meta.color }}>{meta.step}: </b>}
            {meta.help}
          </p>
        </div>
      ) : (
        <p className="mb-3 text-sm text-muted-foreground">
          “{search}” ke liye {total} lead{total === 1 ? "" : "s"} (sab dibbon mein)
        </p>
      )}
      {createdToday && (
        <button type="button" onClick={clearToday} className="mb-3 inline-flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
          Sirf aaj aayi leads <X className="h-3 w-3" />
        </button>
      )}

      {/* List */}
      {query.isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40 w-full rounded-2xl" />
          ))}
        </div>
      ) : leads.length === 0 ? (
        <EmptyState
          title={search ? "Koi lead nahi mili" : tab === "fresh" ? "Sab leads ko call ho gayi 🎉" : "Yahan abhi koi lead nahi"}
          description={search ? "Number ya naam dobara check karein" : tab === "fresh" ? "Nayi lead aate hi yahan dikhegi." : undefined}
        />
      ) : (
        <div className="space-y-3">
          {leads.map((l, i) => (
            <LeadCard key={l.id} lead={l} index={i} />
          ))}
          {query.hasNextPage && (
            <Button variant="outline" className="w-full" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
              Aur dikhayein ({total - leads.length} baaki)
            </Button>
          )}
        </div>
      )}

      <QuickAddLead
        open={addOpen}
        brokerId={brokerParam}
        onClose={() => {
          setAddOpen(false);
          if (params.get("new") || params.get("broker")) {
            const next = new URLSearchParams(params);
            next.delete("new");
            next.delete("broker");
            setParams(next, { replace: true });
          }
          refresh();
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */

const INTEREST_STEPS = ["interested", "follow-up", "site visit", "negotiation"];
const STEP_LABEL: Record<string, string> = {
  interested: "Interested",
  "follow-up": "Follow-up",
  "site visit": "Site visit",
  negotiation: "Negotiation",
};

export function LeadCard({ lead, index = 0 }: { lead: InboxLead; index?: number }) {
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshLeads();
  const { data: statuses } = useLeadStatuses();
  const generic = isGenericName(lead.name);
  const meta = BUCKET_META[lead.bucket];
  const quick = toQuickLead(lead);
  const waNumber = `91${lead.mobile.replace(/\D/g, "").slice(-10)}`;
  const statusByName = (n: string) => statuses?.find((s) => s.name.trim().toLowerCase() === n);

  const setStatus = useMutation({
    mutationFn: async (statusId: string) => api.patch(`/leads/${lead.id}`, { statusId }),
    onSuccess: () => refresh(lead.id),
    onError: (e) => toast.error("Status nahi badla", errorMessage(e)),
  });
  const restore = () => {
    const s = statusByName("new") ?? statusByName("contacted");
    if (s) setStatus.mutate(s.id, { onSuccess: () => toast.success("Wapas “Call ho gayi” mein aa gayi") });
  };

  const due = lead.nextFollowUp ? new Date(lead.nextFollowUp.dueAt) : null;
  const overdue = due ? due.getTime() < Date.now() : false;

  return (
    <div
      className="animate-pop-in overflow-hidden rounded-2xl border bg-card shadow-soft"
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms`, borderLeft: `4px solid ${meta.color}` }}
    >
      {/* Tap the top half to open the lead */}
      <Link to={`/leads/${lead.id}`} className="block p-4 pb-3 active:bg-muted/50">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-extrabold tracking-wide">{prettyMobile(lead.mobile)}</p>
            <p className={cn("truncate text-sm", generic ? "italic text-muted-foreground" : "font-semibold")}>
              {generic ? "Naam nahi pata" : lead.name}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Badge color={lead.source.color}>{lead.source.name}</Badge>
            <span className="text-[11px] text-muted-foreground">Aayi {agoHi(lead.createdAt)}</span>
          </div>
          <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          {lead.project && <span className="rounded-md bg-muted px-2 py-0.5 font-medium">🏘️ {lead.project.name}</span>}
          {lead.assignedTo && <span className="rounded-md bg-muted px-2 py-0.5">👤 {lead.assignedTo.name.split(" ")[0]}</span>}
          {lead.bucket === "interested" || lead.bucket === "booked" ? (
            <span className="rounded-md px-2 py-0.5 font-semibold" style={{ background: `${lead.status.color}1A`, color: lead.status.color }}>
              {lead.status.name}
            </span>
          ) : null}
        </div>

        {/* Like a phone's call log */}
        {lead.lastCalledAt && (
          <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <PhoneCall className="h-3.5 w-3.5" />
            Call kiya · {callTime(lead.lastCalledAt)}
            {lead.callCount > 1 && <span className="font-normal text-muted-foreground">({lead.callCount} baar)</span>}
          </p>
        )}
        {due && lead.bucket !== "not_interested" && lead.bucket !== "junk" && (
          <p className={cn("mt-1 flex items-center gap-1.5 text-xs font-semibold", overdue ? "text-red-600" : "text-amber-700 dark:text-amber-400")}>
            <CalendarClock className="h-3.5 w-3.5" />
            {overdue ? "Follow-up chhoot gaya · " : "Follow-up · "}
            {callTime(due)}
          </p>
        )}
        {(lead.bucket === "not_interested" || lead.bucket === "junk") && lead.lostReason && (
          <p className="mt-2 text-xs text-muted-foreground">
            Reason: <span className="font-medium text-foreground">{lead.lostReason}</span>
          </p>
        )}
      </Link>

      {/* Actions */}
      <div className="border-t bg-muted/30 p-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => startTrackedCall(lead)}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-base font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-[0.97]"
          >
            <Phone className="h-5 w-5" /> {lead.lastCalledAt ? "Dobara call" : "Call karein"}
          </button>
          <a
            href={`https://wa.me/${waNumber}`}
            target="_blank"
            rel="noreferrer"
            aria-label="WhatsApp"
            className="flex h-12 w-12 items-center justify-center rounded-xl border bg-card text-[#25D366] transition active:scale-95"
          >
            <MessageCircle className="h-5 w-5" />
          </a>
        </div>

        {(lead.bucket === "fresh" || lead.bucket === "called") && (
          <div className="mt-2 grid grid-cols-3 gap-2">
            <ResultBtn tone="green" icon={<ThumbsUp className="h-4 w-4" />} label="Interested" onClick={() => openLeadAction({ kind: "interested", lead: quick })} />
            <ResultBtn tone="amber" icon={<ThumbsDown className="h-4 w-4" />} label="Not Int." onClick={() => openLeadAction({ kind: "not_interested", lead: quick })} />
            <ResultBtn tone="slate" icon={<Ban className="h-4 w-4" />} label="Junk" onClick={() => openLeadAction({ kind: "junk", lead: quick })} />
          </div>
        )}

        {lead.bucket === "interested" && (
          <>
            <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto">
              {INTEREST_STEPS.map((n) => {
                const s = statusByName(n);
                if (!s) return null;
                const active = s.id === lead.statusId;
                return (
                  <button
                    key={n}
                    type="button"
                    disabled={active || setStatus.isPending}
                    onClick={() => setStatus.mutate(s.id)}
                    className={cn(
                      "shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition active:scale-95",
                      active ? "border-emerald-600 bg-emerald-600 text-white" : "bg-card hover:bg-muted"
                    )}
                  >
                    {STEP_LABEL[n]}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button variant="outline" size="sm" className="h-9" onClick={() => openLeadAction({ kind: "interested", lead: quick })}>
                ✏️ Details / Follow-up
              </Button>
              <Button variant="outline" size="sm" className="h-9" onClick={() => openLeadAction({ kind: "not_interested", lead: quick })}>
                👎 Mana kar diya
              </Button>
            </div>
            <SaveToPhoneButton lead={lead} />
          </>
        )}

        {(lead.bucket === "not_interested" || lead.bucket === "junk") && (
          <Button variant="outline" size="sm" className="mt-2 h-9 w-full" loading={setStatus.isPending} onClick={restore}>
            <RotateCcw className="h-4 w-4" /> Wapas laayen
          </Button>
        )}

        {lead.bucket === "booked" && (
          <>
            <Button variant="outline" size="sm" className="mt-2 h-9 w-full" onClick={() => navigate(`/leads/${lead.id}`)}>
              Booking details dekhein
            </Button>
            <SaveToPhoneButton lead={lead} />
          </>
        )}
      </div>
    </div>
  );
}

const RESULT_TONES = {
  green: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10",
  amber: "border-amber-500/40 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10",
  slate: "border-slate-400/50 text-slate-600 dark:text-slate-300 hover:bg-slate-500/10",
};

function ResultBtn({ tone, icon, label, onClick }: { tone: keyof typeof RESULT_TONES; icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("flex h-10 items-center justify-center gap-1.5 rounded-xl border-2 bg-card text-xs font-bold transition active:scale-95", RESULT_TONES[tone])}
    >
      {icon}
      {label}
    </button>
  );
}

/** Puts the lead in the phone's contacts (the phone shows its "New contact" screen). */
export function SaveToPhoneButton({ lead, className }: { lead: Lead; className?: string }) {
  const toast = useToast();
  const onClick = async () => {
    const r = await saveToPhone({
      name: isGenericName(lead.name) ? `Lead ${lead.mobile.slice(-4)}` : lead.name,
      mobile: lead.mobile,
      project: lead.project?.name,
      note: [lead.status?.name, lead.requirement].filter(Boolean).join(" · "),
      leadUrl: `${window.location.origin}/leads/${lead.id}`,
    });
    if (r !== "cancelled") toast.success("Contact khul gaya", "Phone par “Save / Add” dabayein");
  };
  return (
    <Button variant="outline" size="sm" className={cn("mt-2 h-9 w-full", className)} onClick={onClick}>
      <Smartphone className="h-4 w-4" /> Phone mein save karein
    </Button>
  );
}

/** Android Chrome: choose contacts from the phone and add them as leads. */
function ImportFromPhone() {
  const toast = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();
  const refresh = useRefreshLeads();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    let picked: Array<{ name: string; mobile: string }> = [];
    try {
      picked = await pickPhoneContacts();
    } catch {
      return; // closed the picker
    }
    if (!picked.length) return;
    setBusy(true);
    let added = 0;
    let lastId = "";
    const already: string[] = [];
    for (const c of picked) {
      try {
        const res = await api.post<ApiResponse<Lead>>("/leads", {
          name: c.name.length >= 2 ? c.name.slice(0, 120) : `Lead ${c.mobile.slice(-4)}`,
          mobile: c.mobile,
          assignedToId: user?.id,
        });
        added++;
        lastId = res.data.data.id;
      } catch {
        already.push(c.name || c.mobile);
      }
    }
    setBusy(false);
    refresh();
    if (added) toast.success(`${added} lead CRM mein add ho gayi`, already.length ? `${already.length} pehle se thi` : undefined);
    else toast.error("Koi nayi lead nahi", "Yeh number pehle se CRM mein hain");
    if (added === 1 && lastId) navigate(`/leads/${lastId}`);
  };
  return (
    <Button variant="outline" size="icon" loading={busy} onClick={run} aria-label="Phone contact se lead" title="Phone contacts se lead add karein">
      {!busy && <BookUser className="h-4 w-4" />}
    </Button>
  );
}
