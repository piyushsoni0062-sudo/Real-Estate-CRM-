import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, CalendarClock, CheckCircle2, MapPin, Smartphone, Mic, MicOff, PhoneOff, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useLeadStatuses, useProjectsList } from "@/lib/lookups";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { Button, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { formatDuration, useDictation } from "../CallTracker";
import { saveToPhone } from "./phoneContacts";
import {
  closeLeadAction,
  FOLLOW_UP_PRESETS,
  isGenericName,
  openLeadAction,
  presetDate,
  prettyMobile,
  toLocalInput,
  useLeadAction,
  type LeadAction,
} from "./leadActions";

type Outcome = "INTERESTED" | "NOT_INTERESTED" | "JUNK" | "NO_ANSWER";

/** Refreshes every list that shows leads after a change. */
export function useRefreshLeads() {
  const qc = useQueryClient();
  return useCallback(
    (leadId?: string) => {
      qc.invalidateQueries({ queryKey: ["leads"] });
      qc.invalidateQueries({ queryKey: ["lead-buckets"] });
      qc.invalidateQueries({ queryKey: ["lead-inbox"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      if (leadId) qc.invalidateQueries({ queryKey: ["lead", leadId] });
    },
    [qc]
  );
}

/** Posts a one-tap result. */
export function useOutcome() {
  const refresh = useRefreshLeads();
  return useMutation({
    mutationFn: async (vars: {
      leadId: string;
      outcome: Outcome;
      reason?: string;
      note?: string;
      durationSec?: number;
      followUpAt?: string;
      activityId?: string;
    }) => {
      const { leadId, ...body } = vars;
      return (await api.post(`/leads/${leadId}/outcome`, body)).data;
    },
    onSuccess: (_d, v) => refresh(v.leadId),
  });
}

/* ------------------------------------------------------------------ */
/* Shared bits                                                          */
/* ------------------------------------------------------------------ */

/** Bottom sheet on phones, centred card on bigger screens; swings in with a 3D tilt. */
function Sheet({
  title,
  subtitle,
  onClose,
  children,
  accent,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  accent?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-fade-in" onClick={onClose} aria-hidden />
      <div
        className="relative flex max-h-[92dvh] w-full max-w-lg origin-bottom animate-sheet-in flex-col overflow-hidden rounded-t-3xl border bg-card shadow-2xl sm:rounded-3xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {accent && <div className="h-1.5 w-full" style={{ background: accent }} />}
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-muted sm:hidden" aria-hidden />
        <div className="flex items-start gap-3 px-5 pb-2 pt-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold leading-tight">{title}</h2>
            {subtitle && <div className="mt-0.5 text-sm text-muted-foreground">{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Band karein"
            className="-mr-1 rounded-full p-2 text-muted-foreground hover:bg-muted"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-5">{children}</div>
      </div>
    </div>
  );
}

function Chip({ active, onClick, children }: { active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-3.5 py-2 text-sm font-medium transition active:scale-95",
        active ? "border-primary bg-primary text-primary-foreground shadow-sm" : "border-input bg-card hover:bg-muted"
      )}
    >
      {children}
    </button>
  );
}

function LeadTitle({ a }: { a: LeadAction }) {
  const generic = isGenericName(a.lead.name);
  return (
    <span className="flex flex-col">
      <span className="text-xl font-extrabold tracking-wide">{prettyMobile(a.lead.mobile)}</span>
      {!generic && <span className="text-sm font-medium text-muted-foreground">{a.lead.name}</span>}
    </span>
  );
}

/** Notes box with a mic button (free voice typing in Hindi or English). */
function NoteBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const append = useCallback(
    (t: string) => t && onChange(value ? `${value.replace(/\s+$/, "")} ${t}` : t),
    [value, onChange]
  );
  const dictation = useDictation(append);
  return (
    <div className="relative">
      <Textarea
        rows={2}
        value={dictation.interim ? `${value} ${dictation.interim}` : value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="pr-12"
      />
      {dictation.supported && (
        <button
          type="button"
          onClick={() => (dictation.listening ? dictation.stop() : dictation.start("hi-IN"))}
          aria-label={dictation.listening ? "Bolna band karein" : "Bol kar likhein"}
          className={cn(
            "absolute right-2 top-2 rounded-full p-2",
            dictation.listening ? "animate-pulse bg-red-500 text-white" : "bg-muted text-muted-foreground"
          )}
        >
          {dictation.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}

function WhenPicker({
  value,
  onChange,
  custom,
  onCustom,
  allowNone = true,
}: {
  value: string;
  onChange: (k: string) => void;
  custom: string;
  onCustom: (v: string) => void;
  allowNone?: boolean;
}) {
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {FOLLOW_UP_PRESETS.map((p) => (
          <Chip key={p.key} active={value === p.key} onClick={() => onChange(p.key)}>
            {p.label}
          </Chip>
        ))}
        <Chip active={value === "custom"} onClick={() => onChange("custom")}>
          📅 Date chunein
        </Chip>
        {allowNone && (
          <Chip active={value === "none"} onClick={() => onChange("none")}>
            Abhi nahi
          </Chip>
        )}
      </div>
      {value === "custom" && (
        <Input
          type="datetime-local"
          className="mt-2"
          aria-label="Date aur time"
          value={custom}
          min={toLocalInput(new Date())}
          onChange={(e) => onCustom(e.target.value)}
        />
      )}
    </>
  );
}

const whenToDate = (key: string, custom: string) => (key === "custom" ? (custom ? new Date(custom) : null) : presetDate(key));

/* ------------------------------------------------------------------ */
/* 1. "Call kaisi rahi?" — right after a call                           */
/* ------------------------------------------------------------------ */

function ResultSheet({ a }: { a: LeadAction }) {
  const toast = useToast();
  const outcome = useOutcome();
  const [noAnswer, setNoAnswer] = useState(false);

  const go = (kind: LeadAction["kind"]) => openLeadAction({ ...a, kind });

  const saveNoAnswer = (key: string) => {
    const when = presetDate(key);
    outcome.mutate(
      {
        leadId: a.lead.id,
        outcome: "NO_ANSWER",
        activityId: a.activityId,
        durationSec: a.durationSec,
        followUpAt: when?.toISOString(),
      },
      {
        onSuccess: () => {
          toast.success("Theek hai", when ? "Dobara call ka reminder lag gaya" : "Lead 'Call ho gayi' mein hai");
          closeLeadAction();
        },
        onError: (e) => toast.error("Save nahi hua", errorMessage(e)),
      }
    );
  };

  return (
    <Sheet
      title={a.afterCall ? "Call kaisi rahi?" : "Result chunein"}
      subtitle={
        <>
          <LeadTitle a={a} />
          {!!a.durationSec && <span className="text-xs">Call ≈ {formatDuration(a.durationSec)}</span>}
        </>
      }
      onClose={closeLeadAction}
    >
      <div className="grid gap-3 pt-2">
        <BigChoice
          icon={<ThumbsUp className="h-6 w-6" />}
          label="Interested"
          hint="Details bharein, follow-up / site visit fix karein"
          tone="green"
          onClick={() => go("interested")}
          delay={0}
        />
        <BigChoice
          icon={<ThumbsDown className="h-6 w-6" />}
          label="Not Interested"
          hint="Reason likhein"
          tone="amber"
          onClick={() => go("not_interested")}
          delay={60}
        />
        <BigChoice
          icon={<Ban className="h-6 w-6" />}
          label="Junk / Fake"
          hint="Galat number, spam, broker…"
          tone="slate"
          onClick={() => go("junk")}
          delay={120}
        />
      </div>

      <div className="mt-4 rounded-2xl border border-dashed p-3">
        {!noAnswer ? (
          <button
            type="button"
            onClick={() => setNoAnswer(true)}
            className="flex w-full items-center justify-center gap-2 text-sm font-semibold text-muted-foreground"
          >
            <PhoneOff className="h-4 w-4" /> Call nahi utha / Busy / Switch off
          </button>
        ) : (
          <div className="animate-fade-in">
            <p className="mb-2 text-sm font-semibold">Dobara call kab karein?</p>
            <div className="flex flex-wrap gap-2">
              {[
                { key: "1h", label: "1 ghante baad" },
                { key: "evening", label: "Aaj shaam 6" },
                { key: "tomorrow", label: "Kal 11 baje" },
                { key: "none", label: "Reminder nahi" },
              ].map((p) => (
                <Chip key={p.key} onClick={() => saveNoAnswer(p.key)}>
                  {p.label}
                </Chip>
              ))}
            </div>
          </div>
        )}
      </div>
      <button type="button" onClick={closeLeadAction} className="mt-3 w-full py-2 text-center text-xs text-muted-foreground underline">
        Baad mein bataunga (lead "Call ho gayi" mein rahegi)
      </button>
    </Sheet>
  );
}

const TONES = {
  green: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400 hover:bg-amber-500/15",
  slate: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300 hover:bg-slate-500/15",
};

function BigChoice({
  icon,
  label,
  hint,
  tone,
  onClick,
  delay,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  tone: keyof typeof TONES;
  onClick: () => void;
  delay: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ animationDelay: `${delay}ms` }}
      className={cn(
        "flex animate-pop-in items-center gap-4 rounded-2xl border-2 p-4 text-left transition active:scale-[0.98]",
        TONES[tone]
      )}
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/70 shadow-sm dark:bg-black/20">{icon}</span>
      <span className="min-w-0">
        <span className="block text-lg font-bold">{label}</span>
        <span className="block text-xs opacity-80">{hint}</span>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Interested — everything to fill opens straight away               */
/* ------------------------------------------------------------------ */

const PROPERTY_TYPES = [
  { v: "PLOT", l: "Plot" },
  { v: "VILLA", l: "Villa" },
  { v: "APARTMENT", l: "Flat" },
  { v: "FARMHOUSE", l: "Farmhouse" },
  { v: "COMMERCIAL", l: "Commercial" },
];

function InterestedSheet({ a }: { a: LeadAction }) {
  const toast = useToast();
  const { user } = useAuth();
  const refresh = useRefreshLeads();
  const { data: projects } = useProjectsList();
  const { data: statuses } = useLeadStatuses();
  const [name, setName] = useState(isGenericName(a.lead.name) ? "" : a.lead.name);
  const [projectId, setProjectId] = useState(a.lead.projectId ?? "");
  const [type, setType] = useState(a.lead.propertyType ?? "");
  const [size, setSize] = useState(a.lead.propertySize ?? "");
  const [budgetLakh, setBudgetLakh] = useState(
    a.lead.budget ? String(Math.round((Number(a.lead.budget) / 100000) * 100) / 100) : ""
  );
  const [note, setNote] = useState("");
  const [next, setNext] = useState<"followup" | "visit">("followup");
  const [when, setWhen] = useState("tomorrow");
  const [custom, setCustom] = useState("");
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const at = whenToDate(when, custom);
      if (next === "visit" && !at) throw new Error("Site visit ki date chunein");
      const patch: Record<string, unknown> = {
        projectId: projectId || null,
        propertyType: type || null,
        propertySize: size.trim() || null,
      };
      if (name.trim().length >= 2) patch.name = name.trim();
      const lakh = parseFloat(budgetLakh);
      if (!Number.isNaN(lakh) && lakh > 0) patch.budget = Math.round(lakh * 100000);
      if (note.trim()) patch.requirement = [a.lead.requirement, note.trim()].filter(Boolean).join("\n");
      await api.patch(`/leads/${a.lead.id}`, patch);
      await api.post(`/leads/${a.lead.id}/outcome`, {
        outcome: "INTERESTED",
        note: note.trim() || undefined,
        durationSec: a.durationSec,
        activityId: a.activityId,
        followUpAt: next === "followup" && at ? at.toISOString() : undefined,
      });
      if (next === "visit" && at) {
        await api.post("/site-visits", {
          leadId: a.lead.id,
          projectId: projectId || null,
          assignedToId: a.lead.assignedToId || user!.id,
          scheduledAt: at.toISOString(),
          remarks: note.trim() || null,
        });
        const sv = statuses?.find((s) => s.name.trim().toLowerCase() === "site visit");
        if (sv) await api.patch(`/leads/${a.lead.id}`, { statusId: sv.id });
      }
    },
    onSuccess: () => {
      refresh(a.lead.id);
      // Next: one tap to put the same contact in the phone too.
      setSaved(true);
    },
    onError: (e) => toast.error("Save nahi hua", errorMessage(e)),
  });

  if (saved) {
    const projectName = projects?.find((p) => p.id === projectId)?.name ?? null;
    return (
      <SavedToPhoneStep
        a={a}
        name={name.trim() || a.lead.name}
        projectName={projectName}
        note={[budgetLakh && `Budget ₹${budgetLakh} L`, size, note.trim()].filter(Boolean).join(" · ")}
        message={next === "visit" ? "Site visit fix ho gayi" : "Follow-up reminder lag gaya"}
      />
    );
  }

  return (
    <Sheet title="👍 Interested" subtitle={<LeadTitle a={a} />} onClose={closeLeadAction} accent="#10B981">
      <div className="space-y-4 pt-1">
        <div className="animate-pop-in">
          <Label>Naam</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer ka naam" className="mt-1" />
        </div>
        <div className="animate-pop-in" style={{ animationDelay: "50ms" }}>
          <Label>Kaunsa project?</Label>
          <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="mt-1">
            <option value="">— Chunein —</option>
            {projects?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="animate-pop-in" style={{ animationDelay: "100ms" }}>
          <Label>Kya chahiye?</Label>
          <div className="mt-1 flex flex-wrap gap-2">
            {PROPERTY_TYPES.map((t) => (
              <Chip key={t.v} active={type === t.v} onClick={() => setType(type === t.v ? "" : t.v)}>
                {t.l}
              </Chip>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 animate-pop-in" style={{ animationDelay: "150ms" }}>
          <div>
            <Label>Size</Label>
            <Input value={size} onChange={(e) => setSize(e.target.value)} placeholder="100 gaj / 2BHK" className="mt-1" />
          </div>
          <div>
            <Label>Budget (₹ Lakh)</Label>
            <Input
              inputMode="decimal"
              value={budgetLakh}
              onChange={(e) => setBudgetLakh(e.target.value.replace(/[^0-9.]/g, ""))}
              placeholder="25"
              className="mt-1"
            />
          </div>
        </div>
        <div className="animate-pop-in" style={{ animationDelay: "200ms" }}>
          <Label>Kya baat hui? (bol kar bhi likh sakte hain)</Label>
          <div className="mt-1">
            <NoteBox value={note} onChange={setNote} placeholder="Jaise: weekend par family ke saath aayenge…" />
          </div>
        </div>
        <div className="rounded-2xl bg-muted/60 p-3 animate-pop-in" style={{ animationDelay: "250ms" }}>
          <Label>Agla step</Label>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setNext("followup")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl border-2 p-3 text-sm font-semibold",
                next === "followup" ? "border-primary bg-card text-primary" : "border-transparent bg-card/60"
              )}
            >
              <CalendarClock className="h-4 w-4" /> Follow-up call
            </button>
            <button
              type="button"
              onClick={() => setNext("visit")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl border-2 p-3 text-sm font-semibold",
                next === "visit" ? "border-primary bg-card text-primary" : "border-transparent bg-card/60"
              )}
            >
              <MapPin className="h-4 w-4" /> Site visit
            </button>
          </div>
          <p className="mb-2 mt-3 text-xs font-medium text-muted-foreground">
            {next === "visit" ? "Visit kab hai?" : "Dobara call kab karein?"}
          </p>
          <WhenPicker value={when} onChange={setWhen} custom={custom} onCustom={setCustom} allowNone={next === "followup"} />
        </div>
        <Button className="h-12 w-full text-base" variant="success" loading={save.isPending} onClick={() => save.mutate()}>
          Save karein
        </Button>
      </div>
    </Sheet>
  );
}

/** After saving an interested lead: CRM is done, now the phone's address book. */
function SavedToPhoneStep({
  a,
  name,
  projectName,
  note,
  message,
}: {
  a: LeadAction;
  name: string;
  projectName: string | null;
  note: string;
  message: string;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await saveToPhone({
        name,
        mobile: a.lead.mobile,
        project: projectName,
        note,
        leadUrl: `${window.location.origin}/leads/${a.lead.id}`,
      });
      if (r !== "cancelled") {
        toast.success("Phone mein save karein", "Contact screen par “Save / Add” dabayein");
        closeLeadAction();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Save ho gaya 🎉" onClose={closeLeadAction} accent="#10B981">
      <div className="flex flex-col items-center pt-2 text-center">
        <CheckCircle2 className="h-14 w-14 animate-pop-in text-emerald-600" />
        <p className="mt-2 text-base font-bold">CRM mein save ho gaya — sab ko live dikh raha hai</p>
        <p className="text-sm text-muted-foreground">{message}</p>
        <div className="mt-5 w-full rounded-2xl border bg-muted/40 p-3 text-left text-sm">
          <p className="font-semibold">{projectName ? `${name} (${projectName})` : name}</p>
          <p className="text-muted-foreground">{prettyMobile(a.lead.mobile)}</p>
        </div>
        <Button className="mt-4 h-12 w-full text-base" variant="success" loading={busy} onClick={save}>
          <Smartphone className="h-5 w-5" /> Phone contacts mein bhi save karein
        </Button>
        <button type="button" onClick={closeLeadAction} className="mt-3 py-2 text-sm text-muted-foreground underline">
          Nahi, bas itna hi
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Not Interested — pick a reason                                   */
/* ------------------------------------------------------------------ */

const NI_REASONS = [
  "Budget match nahi",
  "Location pasand nahi",
  "Pehle se le liya",
  "Abhi plan nahi",
  "Sirf jaankari chahiye thi",
  "Family ne mana kiya",
];

function NotInterestedSheet({ a }: { a: LeadAction }) {
  const toast = useToast();
  const outcome = useOutcome();
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const finalReason = [reason, other.trim()].filter(Boolean).join(" — ");

  const save = () =>
    outcome.mutate(
      { leadId: a.lead.id, outcome: "NOT_INTERESTED", reason: finalReason, activityId: a.activityId, durationSec: a.durationSec },
      {
        onSuccess: () => {
          toast.success("Not Interested mein daal di", finalReason);
          closeLeadAction();
        },
        onError: (e) => toast.error("Save nahi hua", errorMessage(e)),
      }
    );

  return (
    <Sheet title="👎 Not Interested" subtitle={<LeadTitle a={a} />} onClose={closeLeadAction} accent="#F59E0B">
      <p className="mb-2 pt-1 text-sm font-semibold">Kyun interested nahi hain?</p>
      <div className="flex flex-wrap gap-2">
        {NI_REASONS.map((r) => (
          <Chip key={r} active={reason === r} onClick={() => setReason(reason === r ? "" : r)}>
            {r}
          </Chip>
        ))}
      </div>
      <div className="mt-3">
        <NoteBox value={other} onChange={setOther} placeholder="Aur kuch? (optional)" />
      </div>
      <Button
        className="mt-4 h-12 w-full text-base"
        disabled={!finalReason}
        loading={outcome.isPending}
        onClick={save}
      >
        Not Interested mein daalein
      </Button>
      {!finalReason && <p className="mt-2 text-center text-xs text-muted-foreground">Ek reason chunein ya likhein</p>}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Junk — one tap                                                    */
/* ------------------------------------------------------------------ */

const JUNK_REASONS = ["Galat number", "Spam / fake", "Broker hai", "Duplicate lead", "Galti se form bhara", "Bahar ka / area nahi"];

function JunkSheet({ a }: { a: LeadAction }) {
  const toast = useToast();
  const outcome = useOutcome();
  const save = (reason?: string) =>
    outcome.mutate(
      { leadId: a.lead.id, outcome: "JUNK", reason, activityId: a.activityId, durationSec: a.durationSec },
      {
        onSuccess: () => {
          toast.success("Junk mein daal di", reason);
          closeLeadAction();
        },
        onError: (e) => toast.error("Save nahi hua", errorMessage(e)),
      }
    );
  return (
    <Sheet title="🚫 Junk lead" subtitle={<LeadTitle a={a} />} onClose={closeLeadAction} accent="#64748B">
      <p className="mb-2 pt-1 text-sm font-semibold">Kya problem hai? (ek tap se save)</p>
      <div className="grid grid-cols-2 gap-2">
        {JUNK_REASONS.map((r) => (
          <button
            key={r}
            type="button"
            disabled={outcome.isPending}
            onClick={() => save(r)}
            className="rounded-xl border bg-card p-3 text-sm font-medium transition hover:bg-muted active:scale-95"
          >
            {r}
          </button>
        ))}
      </div>
      <Button variant="outline" className="mt-3 h-11 w-full" loading={outcome.isPending} onClick={() => save()}>
        Bina reason Junk karein
      </Button>
    </Sheet>
  );
}

/** Mounted once in AppLayout. */
export function LeadActionHost() {
  const a = useLeadAction();
  if (!a) return null;
  // key: a fresh form each time the sheet changes
  const key = `${a.kind}:${a.lead.id}`;
  if (a.kind === "result") return <ResultSheet key={key} a={a} />;
  if (a.kind === "interested") return <InterestedSheet key={key} a={a} />;
  if (a.kind === "not_interested") return <NotInterestedSheet key={key} a={a} />;
  return <JunkSheet key={key} a={a} />;
}
