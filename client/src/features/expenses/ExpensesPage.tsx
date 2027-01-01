import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { Camera, Download, FileText, ImagePlus, Plus, ReceiptIndianRupee, Trash2, X } from "lucide-react";
import * as XLSX from "xlsx";
import { api, ApiResponse, errorMessage, Paginated } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useUsersList } from "@/lib/lookups";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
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

// ---------------- Types ----------------

type Status = "PENDING" | "APPROVED" | "REJECTED" | "PAID";

interface Bill {
  id: string;
  url: string;
  mimeType: string;
  size: number;
}

interface Expense {
  id: string;
  date: string;
  amount: string | number;
  category: string;
  paymentMode: string;
  paidTo: string | null;
  description: string | null;
  status: Status;
  reviewNote: string | null;
  reviewedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  user: { id: string; name: string; avatarUrl: string | null };
  reviewedBy: { id: string; name: string } | null;
  bills: Bill[];
}

interface ListData extends Paginated<Expense> {
  summary: Record<Status, { amount: number; count: number }>;
}

interface Meta {
  categories: string[];
  paymentModes: string[];
  canManage: boolean;
}

const STATUS: Record<Status, { label: string; color: string }> = {
  PENDING: { label: "Pending", color: "#d97706" },
  APPROVED: { label: "Approved", color: "#2563eb" },
  PAID: { label: "Paid", color: "#15803d" },
  REJECTED: { label: "Rejected", color: "#dc2626" },
};

const rs = (n: number | string) =>
  `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const today = () => {
  const d = new Date();
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const thisMonth = () => today().slice(0, 7);
const monthRange = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(y, mo, 0).getDate();
  return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, "0")}` };
};

const MAX_BILLS = 5;

/**
 * Shrinks a photo before upload (max 1600px, JPEG): phone photos are 3-8 MB,
 * a readable bill is ~300 KB. PDFs and images the browser can't decode pass as-is.
 */
async function prepareBill(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob) return file;
    const base = file.name.replace(/\.[^.]+$/, "") || "bill";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
  } catch {
    if (["image/jpeg", "image/png", "image/webp"].includes(file.type)) return file;
    throw new Error("Yeh photo format support nahi hai. Camera se photo lein ya JPG/PNG chunein.");
  }
}

// ---------------- Page ----------------

export default function ExpensesPage() {
  const { user } = useAuth();
  const toast = useToast();
  const { data: users } = useUsersList();
  const [month, setMonth] = useState(thisMonth());
  const [status, setStatus] = useState<"" | Status>("");
  const [userId, setUserId] = useState("");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);

  const { data: meta } = useQuery({
    queryKey: ["expenses-meta"],
    queryFn: async () => (await api.get<ApiResponse<Meta>>("/expenses/meta")).data.data,
    staleTime: 10 * 60 * 1000,
  });
  const canManage = !!meta?.canManage;

  const params = useMemo(() => {
    const p: Record<string, string | number> = { page, limit: 20 };
    if (month) Object.assign(p, monthRange(month));
    if (status) p.status = status;
    if (userId) p.userId = userId;
    return p;
  }, [month, status, userId, page]);

  useEffect(() => setPage(1), [month, status, userId]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["expenses", params],
    queryFn: async () => (await api.get<ApiResponse<ListData>>("/expenses", { params })).data.data,
    placeholderData: keepPreviousData,
  });

  const exportExcel = async () => {
    try {
      const rows: Expense[] = [];
      for (let p = 1; p <= 50; p++) {
        const res = (await api.get<ApiResponse<ListData>>("/expenses", { params: { ...params, page: p, limit: 100 } })).data.data;
        rows.push(...res.items);
        if (p >= res.meta.totalPages) break;
      }
      const origin = window.location.origin;
      const ws = XLSX.utils.json_to_sheet(
        rows.map((e) => ({
          Date: formatDate(e.date),
          "Spent by": e.user.name,
          Category: e.category,
          "Amount (₹)": Number(e.amount),
          "Payment mode": e.paymentMode,
          "Paid to": e.paidTo ?? "",
          Details: e.description ?? "",
          Status: STATUS[e.status].label,
          "Reviewed by": e.reviewedBy?.name ?? "",
          Note: e.reviewNote ?? "",
          Bills: e.bills.map((b) => (b.url.startsWith("http") ? b.url : origin + b.url)).join("\n"),
        }))
      );
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Expenses");
      XLSX.writeFile(wb, `expenses-${month || "all"}.xlsx`);
    } catch (err) {
      toast.error("Export failed", errorMessage(err));
    }
  };

  const s = data?.summary;
  const total = s ? s.PENDING.amount + s.APPROVED.amount + s.PAID.amount : 0;

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Expenses"
        description={canManage ? "Team ke office kharche — bill ke saath, approve aur pay karein" : "Aapke office kharche, bill ki photo ke saath"}
        actions={
          <>
            {canManage && (
              <Button variant="outline" onClick={exportExcel}>
                <Download className="h-4 w-4" /> Excel
              </Button>
            )}
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> Add Expense
            </Button>
          </>
        }
      />

      {/* Filters */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Input
          type="month"
          aria-label="Month"
          className="sm:w-44"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
        <Select aria-label="Status" className="sm:w-40" value={status} onChange={(e) => setStatus(e.target.value as "" | Status)}>
          <option value="">All status</option>
          {(Object.keys(STATUS) as Status[]).map((k) => (
            <option key={k} value={k}>{STATUS[k].label}</option>
          ))}
        </Select>
        {canManage && (
          <Select aria-label="Team member" className="col-span-2 sm:w-48" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Poori team</option>
            {users?.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </Select>
        )}
      </div>

      {/* Summary */}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Kul kharcha", value: total, sub: "Rejected chhod kar", color: "text-foreground" },
          { label: "Pending", value: s?.PENDING.amount ?? 0, sub: `${s?.PENDING.count ?? 0} bill`, color: "text-amber-600" },
          { label: "Approved (dena baaki)", value: s?.APPROVED.amount ?? 0, sub: `${s?.APPROVED.count ?? 0} bill`, color: "text-blue-600" },
          { label: "Paid", value: s?.PAID.amount ?? 0, sub: `${s?.PAID.count ?? 0} bill`, color: "text-green-700" },
        ].map((t) => (
          <Card key={t.label}>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{t.label}</p>
              <p className={cn("mt-1 text-lg font-bold sm:text-xl", t.color)}>{rs(t.value)}</p>
              <p className="text-xs text-muted-foreground">{t.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* List */}
      {isError ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}
        </div>
      ) : !data || data.items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ReceiptIndianRupee />}
            title="Is mahine koi expense nahi"
            description="Office ka koi kharcha kiya hai? Bill ki photo ke saath yahan add karein."
            action={
              <Button onClick={() => { setEditing(null); setFormOpen(true); }}>
                <Plus className="h-4 w-4" /> Add Expense
              </Button>
            }
          />
        </Card>
      ) : (
        <Card>
          <ul className="divide-y">
            {data.items.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => setViewId(e.id)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50"
                >
                  <BillThumb bill={e.bills[0]} count={e.bills.length} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {e.category}
                      {e.paidTo && <span className="text-muted-foreground"> · {e.paidTo}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatDate(e.date)} · {e.paymentMode}
                      {(canManage && e.user.id !== user?.id) && <> · <span className="font-medium text-foreground">{e.user.name}</span></>}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold">{rs(e.amount)}</p>
                    <Badge color={STATUS[e.status].color}>{STATUS[e.status].label}</Badge>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {data.meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
              <span className="text-muted-foreground">
                Page {data.meta.page} / {data.meta.totalPages} · {data.meta.total} expenses
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Pichhla</Button>
                <Button size="sm" variant="outline" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>Agla</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {meta && (
        <ExpenseForm
          open={formOpen}
          onClose={() => setFormOpen(false)}
          meta={meta}
          editing={editing}
        />
      )}
      <ExpenseDetail
        id={viewId}
        onClose={() => setViewId(null)}
        canManage={canManage}
        myId={user?.id}
        onEdit={(e) => {
          setViewId(null);
          setEditing(e);
          setFormOpen(true);
        }}
      />
    </div>
  );
}

function BillThumb({ bill, count }: { bill?: Bill; count: number }) {
  return (
    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted">
      {!bill ? (
        <ReceiptIndianRupee className="h-5 w-5 text-muted-foreground" />
      ) : bill.mimeType.startsWith("image/") ? (
        <img src={bill.url} alt="Bill" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <FileText className="h-5 w-5 text-muted-foreground" />
      )}
      {count > 1 && (
        <span className="absolute bottom-0 right-0 rounded-tl bg-black/60 px-1 text-[10px] text-white">+{count - 1}</span>
      )}
    </div>
  );
}

// ---------------- Add / edit form ----------------

interface NewBill {
  key: string;
  file: File;
  preview: string | null;
}

function ExpenseForm({
  open,
  onClose,
  meta,
  editing,
}: {
  open: boolean;
  onClose: () => void;
  meta: Meta;
  editing: Expense | null;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ amount: "", date: today(), category: "", paymentMode: "Cash", paidTo: "", description: "" });
  const [bills, setBills] = useState<NewBill[]>([]);
  const [keep, setKeep] = useState<Bill[]>([]);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setF({
        amount: String(Number(editing.amount)),
        date: editing.date.slice(0, 10),
        category: editing.category,
        paymentMode: editing.paymentMode,
        paidTo: editing.paidTo ?? "",
        description: editing.description ?? "",
      });
      setKeep(editing.bills);
    } else {
      setF({ amount: "", date: today(), category: "", paymentMode: "Cash", paidTo: "", description: "" });
      setKeep([]);
    }
    setBills([]);
  }, [open, editing]);

  // Free preview URLs
  useEffect(() => () => bills.forEach((b) => b.preview && URL.revokeObjectURL(b.preview)), [bills]);

  const room = MAX_BILLS - keep.length - bills.length;

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const picked = Array.from(list).slice(0, Math.max(0, room));
    if (list.length > picked.length) toast.error(`Ek expense mein zyada se zyada ${MAX_BILLS} bill`);
    setProcessing(true);
    try {
      const ready: NewBill[] = [];
      for (const file of picked) {
        if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
          toast.error("Sirf photo ya PDF", file.name);
          continue;
        }
        const prepared = await prepareBill(file);
        ready.push({
          key: `${Date.now()}-${Math.random()}`,
          file: prepared,
          preview: prepared.type.startsWith("image/") ? URL.createObjectURL(prepared) : null,
        });
      }
      setBills((b) => [...b, ...ready]);
    } catch (err) {
      toast.error("Photo add nahi hui", err instanceof Error ? err.message : undefined);
    } finally {
      setProcessing(false);
    }
  };

  const save = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("amount", f.amount);
      form.append("date", f.date);
      form.append("category", f.category);
      form.append("paymentMode", f.paymentMode);
      form.append("paidTo", f.paidTo.trim());
      form.append("description", f.description.trim());
      bills.forEach((b) => form.append("bills", b.file, b.file.name));
      const headers = { "Content-Type": "multipart/form-data" };
      if (editing) {
        const removed = editing.bills.filter((b) => !keep.some((k) => k.id === b.id)).map((b) => b.id);
        form.append("removeBillIds", removed.join(","));
        return (await api.patch(`/expenses/${editing.id}`, form, { headers, timeout: 120_000 })).data;
      }
      return (await api.post("/expenses", form, { headers, timeout: 120_000 })).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      queryClient.invalidateQueries({ queryKey: ["expense"] });
      toast.success(editing ? "Expense update ho gaya" : "Expense add ho gaya", editing ? undefined : "Approval ke liye bhej diya gaya");
      onClose();
    },
    onError: (err) => toast.error("Save nahi hua", errorMessage(err)),
  });

  const valid = Number(f.amount) > 0 && f.category && f.date && f.paymentMode;

  return (
    <Dialog open={open} onClose={onClose} title={editing ? "Expense edit karein" : "Naya Expense"} description="Kharche ki details aur bill ki photo">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="ex-amount">Amount (₹) *</Label>
            <Input
              id="ex-amount"
              inputMode="decimal"
              placeholder="500"
              value={f.amount}
              onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9.]/g, "") })}
            />
          </div>
          <div>
            <Label htmlFor="ex-date">Date *</Label>
            <Input id="ex-date" type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
        </div>

        <div>
          <Label htmlFor="ex-cat">Kis cheez ka kharcha? *</Label>
          <Select id="ex-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            <option value="">Chunein…</option>
            {meta.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>

        <div>
          <Label>Payment kaise kiya? *</Label>
          <div className="mt-1 flex flex-wrap gap-2">
            {meta.paymentModes.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setF({ ...f, paymentMode: m })}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-sm transition-colors",
                  f.paymentMode === m ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-muted"
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div>
          <Label htmlFor="ex-to">Kisko diya / dukaan ka naam</Label>
          <Input id="ex-to" placeholder="e.g. Sharma Printers, Indian Oil petrol pump" value={f.paidTo} onChange={(e) => setF({ ...f, paidTo: e.target.value })} />
        </div>

        <div>
          <Label htmlFor="ex-desc">Details</Label>
          <Textarea
            id="ex-desc"
            rows={2}
            placeholder="e.g. Aakruti Village ke 500 brochure print karwaye"
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </div>

        <div>
          <Label>Bill / receipt ki photo</Label>
          <div className="mt-1 grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" disabled={room <= 0 || processing} onClick={() => cameraRef.current?.click()}>
              <Camera className="h-4 w-4" /> Camera se photo
            </Button>
            <Button type="button" variant="outline" disabled={room <= 0 || processing} onClick={() => galleryRef.current?.click()}>
              <ImagePlus className="h-4 w-4" /> Gallery se chunein
            </Button>
          </div>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }}
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }}
          />
          {processing && <p className="mt-2 text-xs text-muted-foreground">Photo taiyaar ho rahi hai…</p>}
          {(keep.length > 0 || bills.length > 0) && (
            <div className="mt-2 flex flex-wrap gap-2">
              {keep.map((b) => (
                <Thumb key={b.id} src={b.mimeType.startsWith("image/") ? b.url : null} onRemove={() => setKeep(keep.filter((k) => k.id !== b.id))} />
              ))}
              {bills.map((b) => (
                <Thumb key={b.key} src={b.preview} onRemove={() => setBills(bills.filter((x) => x.key !== b.key))} />
              ))}
            </div>
          )}
          <p className="mt-1 text-xs text-muted-foreground">Zyada se zyada {MAX_BILLS} photo ya PDF. Bill saaf dikhna chahiye.</p>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || processing} loading={save.isPending} onClick={() => save.mutate()}>
            {editing ? "Save" : "Submit"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function Thumb({ src, onRemove }: { src: string | null; onRemove: () => void }) {
  return (
    <div className="relative h-20 w-20 overflow-hidden rounded-lg border bg-muted">
      {src ? (
        <img src={src} alt="Bill" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center text-xs text-muted-foreground">
          <FileText className="h-6 w-6" /> PDF
        </div>
      )}
      <button
        type="button"
        aria-label="Remove bill"
        onClick={onRemove}
        className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ---------------- Detail + approval ----------------

function ExpenseDetail({
  id,
  onClose,
  canManage,
  myId,
  onEdit,
}: {
  id: string | null;
  onClose: () => void;
  canManage: boolean;
  myId?: string;
  onEdit: (e: Expense) => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data: e, isLoading } = useQuery({
    queryKey: ["expense", id],
    queryFn: async () => (await api.get<ApiResponse<Expense>>(`/expenses/${id}`)).data.data,
    enabled: !!id,
  });

  useEffect(() => {
    setNote("");
    setRejecting(false);
  }, [id]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["expenses"] });
    queryClient.invalidateQueries({ queryKey: ["expense", id] });
  };

  const review = useMutation({
    mutationFn: async (status: "APPROVED" | "REJECTED" | "PAID") =>
      (await api.post(`/expenses/${id}/review`, { status, note: note.trim() || undefined })).data,
    onSuccess: (_d, status) => {
      refresh();
      setRejecting(false);
      toast.success(status === "APPROVED" ? "Approved" : status === "PAID" ? "Paid mark ho gaya" : "Rejected");
    },
    onError: (err) => toast.error("Nahi hua", errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: async () => (await api.delete(`/expenses/${id}`)).data,
    onSuccess: () => {
      refresh();
      setConfirmDelete(false);
      onClose();
      toast.success("Expense delete ho gaya");
    },
    onError: (err) => toast.error("Delete nahi hua", errorMessage(err)),
  });

  const mine = e?.user.id === myId;
  const editable = e && (e.status === "PENDING" || e.status === "REJECTED") && (mine || canManage);

  return (
    <>
      <Dialog open={!!id} onClose={onClose} title={e ? `${rs(e.amount)} · ${e.category}` : "Expense"}>
        {isLoading || !e ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Avatar name={e.user.name} src={e.user.avatarUrl} size={32} />
                <div>
                  <p className="text-sm font-medium">{e.user.name}</p>
                  <p className="text-xs text-muted-foreground">Add kiya {formatDateTime(e.createdAt)}</p>
                </div>
              </div>
              <Badge color={STATUS[e.status].color}>{STATUS[e.status].label}</Badge>
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border p-3 text-sm">
              <dt className="text-muted-foreground">Date</dt><dd className="font-medium">{formatDate(e.date)}</dd>
              <dt className="text-muted-foreground">Amount</dt><dd className="font-medium">{rs(e.amount)}</dd>
              <dt className="text-muted-foreground">Payment</dt><dd className="font-medium">{e.paymentMode}</dd>
              {e.paidTo && (<><dt className="text-muted-foreground">Paid to</dt><dd className="font-medium">{e.paidTo}</dd></>)}
              {e.description && (<><dt className="col-span-2 text-muted-foreground">Details</dt><dd className="col-span-2 whitespace-pre-wrap">{e.description}</dd></>)}
            </dl>

            <div>
              <p className="mb-1 text-sm font-medium">Bill ({e.bills.length})</p>
              {e.bills.length === 0 ? (
                <p className="text-sm text-muted-foreground">Koi bill nahi lagaya gaya.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {e.bills.map((b) => (
                    <a key={b.id} href={b.url} target="_blank" rel="noopener" className="block overflow-hidden rounded-lg border bg-muted">
                      {b.mimeType.startsWith("image/") ? (
                        <img src={b.url} alt="Bill" className="h-32 w-full object-cover" />
                      ) : (
                        <div className="flex h-32 flex-col items-center justify-center text-sm text-muted-foreground">
                          <FileText className="h-8 w-8" /> PDF kholen
                        </div>
                      )}
                    </a>
                  ))}
                </div>
              )}
              {e.bills.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Photo par tap karke poori dekhein.</p>}
            </div>

            {(e.reviewedBy || e.reviewNote) && (
              <div className={cn("rounded-lg border p-3 text-sm", e.status === "REJECTED" && "border-destructive/40 bg-destructive/5")}>
                {e.reviewedBy && (
                  <p className="text-xs text-muted-foreground">
                    {STATUS[e.status].label} by {e.reviewedBy.name} · {formatDateTime(e.reviewedAt)}
                  </p>
                )}
                {e.reviewNote && <p className="mt-1">{e.reviewNote}</p>}
              </div>
            )}

            {canManage && e.status !== "PAID" && (
              <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
                <Label htmlFor="ex-note">Note {rejecting ? "(reject ka kaaran) *" : "(optional)"}</Label>
                <Textarea id="ex-note" rows={2} value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={rejecting ? "e.g. Bill saaf nahi hai, dobara photo lagayein" : "e.g. Cash se de diya"} />
                <div className="flex flex-wrap justify-end gap-2">
                  {e.status !== "REJECTED" && (
                    rejecting ? (
                      <Button size="sm" variant="destructive" disabled={!note.trim()} loading={review.isPending} onClick={() => review.mutate("REJECTED")}>
                        Reject karein
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>Reject</Button>
                    )
                  )}
                  {e.status === "PENDING" && (
                    <Button size="sm" loading={review.isPending && !rejecting} onClick={() => review.mutate("APPROVED")}>Approve</Button>
                  )}
                  {e.status !== "REJECTED" && (
                    <Button size="sm" variant="success" loading={review.isPending && !rejecting} onClick={() => review.mutate("PAID")}>
                      Paid mark karein
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="flex justify-between gap-2">
              {editable || canManage ? (
                <Button variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-4 w-4" /> Delete
                </Button>
              ) : <span />}
              <div className="flex gap-2">
                {editable && mine && (
                  <Button variant="outline" onClick={() => onEdit(e)}>
                    {e.status === "REJECTED" ? "Theek karke dobara bhejein" : "Edit"}
                  </Button>
                )}
                <Button variant="outline" onClick={onClose}>Close</Button>
              </div>
            </div>
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => remove.mutate()}
        loading={remove.isPending}
        title="Expense delete karein?"
        description="Bill ki photos bhi hat jayengi."
      />
    </>
  );
}
