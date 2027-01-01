import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlarmClock,
  Building,
  CalendarPlus,
  Check,
  Handshake,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { api, ApiResponse, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useUsersList } from "@/lib/lookups";
import { formatDateTime, timeAgo } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  Label,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
} from "@/components/ui/primitives";

/* ---------------- types ---------------- */
type Opt = { key: string; label: string; color?: string };
type Meta = { statuses: Opt[]; sources: Opt[]; seeAll: boolean; canDelete: boolean };
type UserRef = { id: string; name: string } | null;
export type Broker = {
  id: string;
  name: string;
  mobile: string;
  altMobile: string | null;
  email: string | null;
  firmName: string | null;
  city: string | null;
  area: string | null;
  reraNo: string | null;
  commission: string | null;
  dealsIn: string | null;
  notes: string | null;
  source: string;
  status: string;
  broughtById: string | null;
  assignedToId: string | null;
  broughtBy: UserRef;
  assignedTo: UserRef;
  lastContactAt: string | null;
  nextFollowUpAt: string | null;
  createdAt: string;
  _count: { leads: number };
};
type Activity = { id: string; type: string; title: string; body: string | null; createdAt: string; user: UserRef };
type FollowUp = {
  id: string;
  dueAt: string;
  note: string | null;
  status: "PENDING" | "DONE" | "CANCELLED";
  outcome: string | null;
  assignedTo: UserRef;
};
type BrokerDetail = Broker & {
  createdBy: UserRef;
  activities: Activity[];
  followUps: FollowUp[];
  leads: Array<{
    id: string;
    name: string;
    mobile: string;
    createdAt: string;
    status: { name: string; color: string };
    assignedTo: UserRef;
  }>;
  leadTotal: number;
};
type ListData = {
  items: Broker[];
  meta: { total: number; totalPages: number };
  counts: Record<string, number>;
  dueToday: number;
  overdue: number;
};

function useBrokerMeta() {
  return useQuery({
    queryKey: ["broker-meta"],
    queryFn: async () => (await api.get<ApiResponse<Meta>>("/brokers/meta")).data.data,
    staleTime: 10 * 60_000,
  });
}

const statusOf = (meta: Meta | undefined, key: string) => meta?.statuses.find((s) => s.key === key);
const sourceLabel = (meta: Meta | undefined, key: string) =>
  meta?.sources.find((s) => s.key === key)?.label.replace(/ \(.*\)$/, "") ?? key;

function followUpTone(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  const now = new Date();
  if (d < now) return { text: "Overdue", cls: "text-destructive" };
  if (d.toDateString() === now.toDateString()) return { text: "Today", cls: "text-amber-600" };
  return { text: "", cls: "text-muted-foreground" };
}

/* ---------------- page ---------------- */
export default function BrokersPage() {
  const { can } = useAuth();
  const { data: meta } = useBrokerMeta();
  const { data: users } = useUsersList();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [userId, setUserId] = useState("");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Broker | null>(null);
  const openId = params.get("open");

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["brokers", { q, status, source, followUp, userId, page }],
    queryFn: async () =>
      (
        await api.get<ApiResponse<ListData>>("/brokers", {
          params: {
            search: q || undefined,
            status: status || undefined,
            source: source || undefined,
            followUp: followUp || undefined,
            userId: userId || undefined,
            page,
            limit: 30,
          },
        })
      ).data.data,
    placeholderData: keepPreviousData,
  });

  const totalAll = useMemo(
    () => Object.values(data?.counts ?? {}).reduce((a, b) => a + b, 0),
    [data?.counts]
  );
  const pages = data?.meta.totalPages ?? 1;
  const open = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set("open", id);
    else p.delete("open");
    setParams(p, { replace: true });
  };

  return (
    <div>
      <PageHeader
        title="Brokers"
        description="Channel partners — team ke laaye hue aur direct aane wale brokers, unka status aur follow-up."
        actions={
          can("leads", "create") && (
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> Add Broker
            </Button>
          )
        }
      />

      {/* follow-up alerts */}
      <div className="mb-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setFollowUp(followUp === "today" ? "" : "today");
            setPage(1);
          }}
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${followUp === "today" ? "border-amber-500 bg-amber-500/10 text-amber-700" : "hover:bg-muted"}`}
        >
          <AlarmClock className="h-4 w-4" /> Aaj follow-up: <b>{data?.dueToday ?? 0}</b>
        </button>
        <button
          type="button"
          onClick={() => {
            setFollowUp(followUp === "overdue" ? "" : "overdue");
            setPage(1);
          }}
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${followUp === "overdue" ? "border-destructive bg-destructive/10 text-destructive" : "hover:bg-muted"}`}
        >
          <AlarmClock className="h-4 w-4" /> Overdue: <b>{data?.overdue ?? 0}</b>
        </button>
      </div>

      {/* status chips */}
      <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => {
            setStatus("");
            setPage(1);
          }}
          className={`shrink-0 rounded-full border px-3 py-1 text-sm ${!status ? "border-primary bg-primary/10 font-semibold text-primary" : "hover:bg-muted"}`}
        >
          All ({totalAll})
        </button>
        {meta?.statuses.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => {
              setStatus(status === s.key ? "" : s.key);
              setPage(1);
            }}
            style={status === s.key ? { borderColor: s.color, color: s.color, backgroundColor: `${s.color}1A` } : undefined}
            className={`shrink-0 rounded-full border px-3 py-1 text-sm ${status === s.key ? "font-semibold" : "hover:bg-muted"}`}
          >
            {s.label} ({data?.counts?.[s.key] ?? 0})
          </button>
        ))}
      </div>

      {/* filters */}
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Naam, mobile, firm, area..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search brokers"
          />
        </div>
        <Select
          className="w-auto"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setPage(1);
          }}
          aria-label="Source"
        >
          <option value="">All sources</option>
          {meta?.sources.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </Select>
        {meta?.seeAll && (
          <Select
            className="w-auto"
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              setPage(1);
            }}
            aria-label="Team member"
          >
            <option value="">All team members</option>
            {users?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        )}
        <Select
          className="w-auto"
          value={followUp}
          onChange={(e) => {
            setFollowUp(e.target.value);
            setPage(1);
          }}
          aria-label="Follow-up"
        >
          <option value="">Any follow-up</option>
          <option value="today">Due today</option>
          <option value="overdue">Overdue</option>
          <option value="upcoming">Upcoming</option>
          <option value="none">No follow-up set</option>
        </Select>
      </Card>

      {isError ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : !data?.items.length ? (
        <EmptyState
          icon={<Handshake className="h-8 w-8" />}
          title="Koi broker nahi mila"
          description="Naya broker jodne ke liye 'Add Broker' dabayein."
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.items.map((b) => {
            const st = statusOf(meta, b.status);
            const tone = followUpTone(b.nextFollowUpAt);
            return (
              <Card
                key={b.id}
                role="button"
                tabIndex={0}
                onClick={() => open(b.id)}
                onKeyDown={(e) => e.key === "Enter" && open(b.id)}
                className="cursor-pointer p-4 transition hover:border-primary/50 hover:shadow-md"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{b.name}</p>
                    {b.firmName && <p className="truncate text-sm text-muted-foreground">{b.firmName}</p>}
                  </div>
                  <Badge color={st?.color}>{st?.label ?? b.status}</Badge>
                </div>
                <div className="mt-2 space-y-1 text-sm text-muted-foreground">
                  <p className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5" /> {b.mobile}
                    {(b.area || b.city) && (
                      <span className="flex min-w-0 items-center gap-1 truncate">
                        · <MapPin className="h-3.5 w-3.5 shrink-0" />
                        {[b.area, b.city].filter(Boolean).join(", ")}
                      </span>
                    )}
                  </p>
                  <p className="truncate">
                    {sourceLabel(meta, b.source)}
                    {b.broughtBy && ` · laaye: ${b.broughtBy.name}`}
                    {b.assignedTo && ` · handle: ${b.assignedTo.name}`}
                  </p>
                </div>
                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className={tone?.cls ?? "text-muted-foreground"}>
                    {b.nextFollowUpAt ? (
                      <>
                        <AlarmClock className="mr-1 inline h-3.5 w-3.5" />
                        {tone?.text && <b>{tone.text} · </b>}
                        {formatDateTime(b.nextFollowUpAt)}
                      </>
                    ) : (
                      "Follow-up set nahi"
                    )}
                  </span>
                  <span className="font-medium text-foreground">{b._count.leads} leads</span>
                </div>
                <div className="mt-3 flex gap-2" onClick={(e) => e.stopPropagation()}>
                  <a
                    href={`tel:${b.mobile}`}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-1.5 text-sm hover:bg-muted"
                  >
                    <Phone className="h-4 w-4" /> Call
                  </a>
                  <a
                    href={`https://wa.me/91${b.mobile}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border py-1.5 text-sm text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                  >
                    <MessageCircle className="h-4 w-4" /> WhatsApp
                  </a>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>
            Page {page} / {pages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}

      <BrokerFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        editing={editing}
        meta={meta}
        onSaved={(b) => {
          setFormOpen(false);
          if (!editing) open(b.id);
        }}
      />
      {openId && (
        <BrokerDetailDialog
          id={openId}
          meta={meta}
          onClose={() => open(null)}
          onEdit={(b) => {
            setEditing(b);
            setFormOpen(true);
          }}
        />
      )}
    </div>
  );
}

/* ---------------- add / edit ---------------- */
const EMPTY = {
  name: "",
  mobile: "",
  altMobile: "",
  email: "",
  firmName: "",
  city: "",
  area: "",
  reraNo: "",
  commission: "",
  dealsIn: "",
  notes: "",
  source: "DIRECT",
  broughtById: "",
  assignedToId: "",
  status: "NEW",
};

function BrokerFormDialog({
  open,
  onClose,
  editing,
  meta,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  editing: Broker | null;
  meta: Meta | undefined;
  onSaved: (b: Broker) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const { data: users } = useUsersList();
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setF(
      editing
        ? {
            name: editing.name,
            mobile: editing.mobile,
            altMobile: editing.altMobile ?? "",
            email: editing.email ?? "",
            firmName: editing.firmName ?? "",
            city: editing.city ?? "",
            area: editing.area ?? "",
            reraNo: editing.reraNo ?? "",
            commission: editing.commission ?? "",
            dealsIn: editing.dealsIn ?? "",
            notes: editing.notes ?? "",
            source: editing.source,
            broughtById: editing.broughtById ?? "",
            assignedToId: editing.assignedToId ?? "",
            status: editing.status,
          }
        : { ...EMPTY, assignedToId: me?.id ?? "" }
    );
  }, [open, editing, me?.id]);

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setF((s) => ({ ...s, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        ...f,
        broughtById: f.source === "TEAM_MEMBER" ? f.broughtById || me?.id || null : f.broughtById || null,
        assignedToId: f.assignedToId || null,
      };
      return editing
        ? (await api.patch<ApiResponse<Broker>>(`/brokers/${editing.id}`, body)).data.data
        : (await api.post<ApiResponse<Broker>>("/brokers", body)).data.data;
    },
    onSuccess: (b) => {
      qc.invalidateQueries({ queryKey: ["brokers"] });
      qc.invalidateQueries({ queryKey: ["broker"] });
      qc.invalidateQueries({ queryKey: ["broker-lookup"] });
      toast.success(editing ? "Broker updated" : "Broker added");
      onSaved(b);
    },
    onError: (err) => toast.error("Save nahi hua", errorMessage(err)),
  });

  const submit = () => {
    const e: Record<string, string> = {};
    if (f.name.trim().length < 2) e.name = "Naam likhein";
    if (!/^[6-9]\d{9}$/.test(f.mobile.trim())) e.mobile = "10 digit mobile number likhein";
    if (f.altMobile && !/^[6-9]\d{9}$/.test(f.altMobile.trim())) e.altMobile = "Sahi number likhein";
    setErrors(e);
    if (!Object.keys(e).length) save.mutate();
  };

  return (
    <Dialog open={open} onClose={onClose} title={editing ? "Edit Broker" : "Add Broker"} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="br-name">Naam *</Label>
          <Input id="br-name" value={f.name} onChange={set("name")} />
          {errors.name && <p className="mt-1 text-xs text-destructive">{errors.name}</p>}
        </div>
        <div>
          <Label htmlFor="br-mobile">Mobile *</Label>
          <Input id="br-mobile" inputMode="numeric" maxLength={10} value={f.mobile} onChange={set("mobile")} />
          {errors.mobile && <p className="mt-1 text-xs text-destructive">{errors.mobile}</p>}
        </div>
        <div>
          <Label htmlFor="br-firm">Firm / Company</Label>
          <Input id="br-firm" value={f.firmName} onChange={set("firmName")} />
        </div>
        <div>
          <Label htmlFor="br-alt">Alternate mobile</Label>
          <Input id="br-alt" inputMode="numeric" maxLength={10} value={f.altMobile} onChange={set("altMobile")} />
          {errors.altMobile && <p className="mt-1 text-xs text-destructive">{errors.altMobile}</p>}
        </div>
        <div>
          <Label htmlFor="br-city">City</Label>
          <Input id="br-city" value={f.city} onChange={set("city")} placeholder="Vrindavan, Mathura..." />
        </div>
        <div>
          <Label htmlFor="br-area">Area / Office location</Label>
          <Input id="br-area" value={f.area} onChange={set("area")} />
        </div>
        <div>
          <Label htmlFor="br-source">Kaise aaye? *</Label>
          <Select id="br-source" value={f.source} onChange={set("source")}>
            {meta?.sources.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
        {(f.source === "TEAM_MEMBER" || f.source === "REFERRAL") && (
          <div>
            <Label htmlFor="br-brought">{f.source === "TEAM_MEMBER" ? "Kaun laaya? (team member)" : "Kisne bheja? (team member, optional)"}</Label>
            <Select id="br-brought" value={f.broughtById} onChange={set("broughtById")}>
              <option value="">{f.source === "TEAM_MEMBER" ? "Main khud" : "—"}</option>
              {users?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div>
          <Label htmlFor="br-assign">Handle kaun karega?</Label>
          <Select id="br-assign" value={f.assignedToId} onChange={set("assignedToId")}>
            <option value="">Unassigned</option>
            {users?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="br-status">Status</Label>
          <Select id="br-status" value={f.status} onChange={set("status")}>
            {meta?.statuses.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="br-comm">Commission</Label>
          <Input id="br-comm" value={f.commission} onChange={set("commission")} placeholder="e.g. 2% ya ₹50,000 per plot" />
        </div>
        <div>
          <Label htmlFor="br-rera">RERA No.</Label>
          <Input id="br-rera" value={f.reraNo} onChange={set("reraNo")} />
        </div>
        <div>
          <Label htmlFor="br-email">Email</Label>
          <Input id="br-email" type="email" value={f.email} onChange={set("email")} />
        </div>
        <div>
          <Label htmlFor="br-deals">Kis cheez mein deal karte hain</Label>
          <Input id="br-deals" value={f.dealsIn} onChange={set("dealsIn")} placeholder="Plots, villas, flats, NH-19..." />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="br-notes">Notes</Label>
          <Textarea id="br-notes" rows={3} value={f.notes} onChange={set("notes")} />
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button loading={save.isPending} onClick={submit}>
          {editing ? "Save" : "Add Broker"}
        </Button>
      </div>
    </Dialog>
  );
}

/* ---------------- detail ---------------- */
function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function BrokerDetailDialog({
  id,
  meta,
  onClose,
  onEdit,
}: {
  id: string;
  meta: Meta | undefined;
  onClose: () => void;
  onEdit: (b: Broker) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { data: users } = useUsersList();
  const [tab, setTab] = useState<"timeline" | "followups" | "leads">("timeline");
  const [logType, setLogType] = useState<"CALL" | "MEETING" | "NOTE">("CALL");
  const [logText, setLogText] = useState("");
  const [fuOpen, setFuOpen] = useState(false);
  const [fu, setFu] = useState({ dueAt: "", note: "", assignedToId: "" });
  const [closing, setClosing] = useState<{ id: string; status: "DONE" | "CANCELLED" } | null>(null);
  const [outcome, setOutcome] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data: b, isLoading, isError, error } = useQuery({
    queryKey: ["broker", id],
    queryFn: async () => (await api.get<ApiResponse<BrokerDetail>>(`/brokers/${id}`)).data.data,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["broker", id] });
    qc.invalidateQueries({ queryKey: ["brokers"] });
  };

  const setStatus = useMutation({
    mutationFn: async (status: string) => (await api.patch(`/brokers/${id}`, { status })).data,
    onSuccess: () => {
      refresh();
      toast.success("Status updated");
    },
    onError: (err) => toast.error("Update nahi hua", errorMessage(err)),
  });
  const addLog = useMutation({
    mutationFn: async () => (await api.post(`/brokers/${id}/activities`, { type: logType, body: logText })).data,
    onSuccess: () => {
      setLogText("");
      refresh();
      toast.success("Saved");
    },
    onError: (err) => toast.error("Save nahi hua", errorMessage(err)),
  });
  const addFu = useMutation({
    mutationFn: async () =>
      (
        await api.post(`/brokers/${id}/followups`, {
          dueAt: new Date(fu.dueAt).toISOString(),
          note: fu.note,
          assignedToId: fu.assignedToId || null,
        })
      ).data,
    onSuccess: () => {
      setFuOpen(false);
      refresh();
      setTab("followups");
      toast.success("Follow-up set");
    },
    onError: (err) => toast.error("Follow-up set nahi hua", errorMessage(err)),
  });
  const closeFu = useMutation({
    mutationFn: async () =>
      (await api.patch(`/brokers/${id}/followups/${closing!.id}`, { status: closing!.status, outcome })).data,
    onSuccess: () => {
      setClosing(null);
      setOutcome("");
      refresh();
      toast.success("Follow-up updated");
    },
    onError: (err) => toast.error("Update nahi hua", errorMessage(err)),
  });
  const del = useMutation({
    mutationFn: async () => (await api.delete(`/brokers/${id}`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["brokers"] });
      toast.success("Broker deleted");
      onClose();
    },
    onError: (err) => toast.error("Delete nahi hua", errorMessage(err)),
  });

  const openFu = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(11, 0, 0, 0);
    setFu({ dueAt: toLocalInput(d), note: "", assignedToId: b?.assignedToId ?? "" });
    setFuOpen(true);
  };
  const pending = b?.followUps.filter((f) => f.status === "PENDING") ?? [];
  const canEdit = can("leads", "update");

  return (
    <Dialog open onClose={onClose} title={b?.name ?? "Broker"} description={b?.firmName ?? undefined} wide>
      {isError ? (
        <ErrorState message={errorMessage(error)} />
      ) : isLoading || !b ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <div>
          {/* header actions */}
          <div className="flex flex-wrap gap-2">
            <a href={`tel:${b.mobile}`} className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">
              <Phone className="h-4 w-4" /> {b.mobile}
            </a>
            <a
              href={`https://wa.me/91${b.mobile}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
            >
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
            {canEdit && (
              <>
                <Button size="sm" variant="outline" onClick={openFu}>
                  <CalendarPlus className="h-4 w-4" /> Follow-up
                </Button>
                <Button size="sm" variant="outline" onClick={() => onEdit(b)}>
                  <Pencil className="h-4 w-4" /> Edit
                </Button>
              </>
            )}
            {can("leads", "create") && (
              <Link
                to={`/leads?new=1&broker=${b.id}`}
                className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted"
              >
                <UserPlus className="h-4 w-4" /> Lead add karein
              </Link>
            )}
            {meta?.canDelete && (
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>

          {/* status */}
          <div className="mt-4">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Status</p>
            <div className="flex flex-wrap gap-1.5">
              {meta?.statuses.map((s) => {
                const active = b.status === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    disabled={!canEdit || active || setStatus.isPending}
                    onClick={() => setStatus.mutate(s.key)}
                    style={active ? { backgroundColor: s.color, borderColor: s.color, color: "#fff" } : { borderColor: `${s.color}66`, color: s.color }}
                    className="rounded-full border px-3 py-1 text-xs font-medium disabled:cursor-default"
                  >
                    {active && <Check className="mr-1 inline h-3 w-3" />}
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* info */}
          <div className="mt-4 grid gap-x-6 gap-y-2 rounded-xl bg-muted/40 p-3 text-sm sm:grid-cols-2">
            <Info label="Kaise aaye" value={sourceLabel(meta, b.source) + (b.broughtBy ? ` · ${b.broughtBy.name}` : "")} />
            <Info label="Handle kar rahe" value={b.assignedTo?.name} />
            <Info label="Location" value={[b.area, b.city].filter(Boolean).join(", ")} />
            <Info label="Commission" value={b.commission} />
            <Info label="Deals in" value={b.dealsIn} />
            <Info label="RERA" value={b.reraNo} />
            <Info label="Alt. mobile" value={b.altMobile} />
            <Info label="Email" value={b.email} />
            <Info label="Last contact" value={b.lastContactAt ? timeAgo(b.lastContactAt) : "—"} />
            <Info label="Next follow-up" value={b.nextFollowUpAt ? formatDateTime(b.nextFollowUpAt) : "—"} />
            {b.notes && (
              <div className="sm:col-span-2">
                <span className="text-muted-foreground">Notes: </span>
                <span className="whitespace-pre-wrap">{b.notes}</span>
              </div>
            )}
          </div>

          {/* quick log */}
          {canEdit && (
            <div className="mt-4 rounded-xl border p-3">
              <div className="mb-2 flex gap-1.5">
                {(["CALL", "MEETING", "NOTE"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setLogType(t)}
                    className={`rounded-full px-3 py-1 text-xs font-medium ${logType === t ? "bg-primary text-primary-foreground" : "bg-muted"}`}
                  >
                    {t === "CALL" ? "Call" : t === "MEETING" ? "Meeting" : "Note"}
                  </button>
                ))}
              </div>
              <Textarea
                rows={2}
                value={logText}
                onChange={(e) => setLogText(e.target.value)}
                placeholder={logType === "CALL" ? "Call par kya baat hui?" : logType === "MEETING" ? "Meeting mein kya hua?" : "Note likhein..."}
                aria-label="Activity"
              />
              <div className="mt-2 flex justify-end">
                <Button size="sm" disabled={!logText.trim()} loading={addLog.isPending} onClick={() => addLog.mutate()}>
                  Save
                </Button>
              </div>
            </div>
          )}

          {/* tabs */}
          <div className="mt-4 flex gap-4 border-b text-sm">
            {(
              [
                ["timeline", "Timeline"],
                ["followups", `Follow-ups (${pending.length})`],
                ["leads", `Leads (${b.leadTotal})`],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`-mb-px border-b-2 pb-2 ${tab === k ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground"}`}
              >
                {l}
              </button>
            ))}
          </div>

          <div className="mt-3 max-h-80 overflow-y-auto">
            {tab === "timeline" && (
              <ul className="space-y-3">
                {b.activities.map((a) => (
                  <li key={a.id} className="border-l-2 border-primary/30 pl-3 text-sm">
                    <p className="font-medium">{a.title}</p>
                    {a.body && <p className="whitespace-pre-wrap text-muted-foreground">{a.body}</p>}
                    <p className="text-xs text-muted-foreground">
                      {a.user?.name ?? "System"} · {formatDateTime(a.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {tab === "followups" && (
              <div className="space-y-2">
                {!b.followUps.length && <p className="text-sm text-muted-foreground">Koi follow-up nahi. Upar "Follow-up" dabayein.</p>}
                {b.followUps.map((f) => {
                  const tone = f.status === "PENDING" ? followUpTone(f.dueAt) : null;
                  return (
                    <div key={f.id} className={`rounded-lg border p-2.5 text-sm ${f.status !== "PENDING" ? "opacity-60" : ""}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className={`font-medium ${tone?.cls ?? ""}`}>
                          {tone?.text && `${tone.text} · `}
                          {formatDateTime(f.dueAt)}
                        </span>
                        {f.status === "PENDING" ? (
                          canEdit && (
                            <span className="flex gap-1">
                              <Button size="sm" variant="success" onClick={() => setClosing({ id: f.id, status: "DONE" })}>
                                <Check className="h-3.5 w-3.5" /> Done
                              </Button>
                              <Button size="sm" variant="ghost" aria-label="Cancel follow-up" onClick={() => setClosing({ id: f.id, status: "CANCELLED" })}>
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </span>
                          )
                        ) : (
                          <Badge color={f.status === "DONE" ? "#16A34A" : "#6B7280"}>{f.status === "DONE" ? "Done" : "Cancelled"}</Badge>
                        )}
                      </div>
                      {f.note && <p className="text-muted-foreground">{f.note}</p>}
                      {f.outcome && <p className="text-xs">Result: {f.outcome}</p>}
                      <p className="text-xs text-muted-foreground">{f.assignedTo?.name}</p>
                      {closing?.id === f.id && (
                        <div className="mt-2 flex gap-2">
                          <Input
                            autoFocus
                            value={outcome}
                            onChange={(e) => setOutcome(e.target.value)}
                            placeholder={closing.status === "DONE" ? "Kya result raha? (optional)" : "Kyun cancel? (optional)"}
                            aria-label="Outcome"
                          />
                          <Button size="sm" loading={closeFu.isPending} onClick={() => closeFu.mutate()}>
                            OK
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {tab === "leads" && (
              <div className="space-y-2">
                {!b.leads.length && <p className="text-sm text-muted-foreground">Is broker se abhi koi lead nahi.</p>}
                {b.leads.map((l) => (
                  <Link key={l.id} to={`/leads/${l.id}`} className="flex items-center justify-between rounded-lg border p-2.5 text-sm hover:bg-muted">
                    <span>
                      <span className="font-medium">{l.name}</span>
                      <span className="text-muted-foreground"> · {l.mobile}</span>
                      {l.assignedTo && <span className="block text-xs text-muted-foreground">{l.assignedTo.name}</span>}
                    </span>
                    <Badge color={l.status.color}>{l.status.name}</Badge>
                  </Link>
                ))}
                {b.leadTotal > b.leads.length && (
                  <p className="text-xs text-muted-foreground">Baaki {b.leadTotal - b.leads.length} leads dusre team members ki hain.</p>
                )}
              </div>
            )}
          </div>
          <p className="mt-3 flex items-center gap-1 text-xs text-muted-foreground">
            <Building className="h-3.5 w-3.5" /> Added {formatDateTime(b.createdAt)}
            {b.createdBy && ` by ${b.createdBy.name}`}
          </p>
        </div>
      )}

      <Dialog open={fuOpen} onClose={() => setFuOpen(false)} title="Follow-up set karein">
        <div className="space-y-3">
          <div>
            <Label htmlFor="fu-due">Kab?</Label>
            <Input id="fu-due" type="datetime-local" value={fu.dueAt} onChange={(e) => setFu((s) => ({ ...s, dueAt: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="fu-who">Kaun karega?</Label>
            <Select id="fu-who" value={fu.assignedToId} onChange={(e) => setFu((s) => ({ ...s, assignedToId: e.target.value }))}>
              <option value="">Main khud</option>
              {users?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="fu-note">Note</Label>
            <Textarea id="fu-note" rows={2} value={fu.note} onChange={(e) => setFu((s) => ({ ...s, note: e.target.value }))} placeholder="Kis baare mein baat karni hai?" />
          </div>
          <p className="text-xs text-muted-foreground">10 minute pehle phone par reminder aayega.</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setFuOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!fu.dueAt} loading={addFu.isPending} onClick={() => addFu.mutate()}>
              Set
            </Button>
          </div>
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => del.mutate()}
        title="Broker delete karein?"
        description="Broker list se hat jayega. Unki leads waise hi rahengi."
        confirmLabel="Delete"
        loading={del.isPending}
      />
    </Dialog>
  );
}

function Info({ label, value }: { label: string; value?: string | null }) {
  return (
    <p className="min-w-0 truncate">
      <span className="text-muted-foreground">{label}: </span>
      <span className="font-medium">{value || "—"}</span>
    </p>
  );
}
