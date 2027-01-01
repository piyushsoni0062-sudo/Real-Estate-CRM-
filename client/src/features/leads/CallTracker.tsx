import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mic, MicOff, Sparkles } from "lucide-react";
import { api, ApiResponse, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { Button, Dialog, Input, Label, Textarea } from "@/components/ui/primitives";

/**
 * Tracked calls.
 *
 * A web app cannot read the phone's call log, so we time the call ourselves:
 * when the user taps Call we note the time and open the dialer. When they come
 * back to the app, the time they were away is the approximate call length, and
 * a popup asks for the outcome, notes (typed or dictated) and the next follow-up.
 */

const KEY = "vph_pending_call";
const MAX_AGE_MS = 3 * 60 * 60 * 1000; // forget calls older than 3 hours
const EVENT = "vph:call-pending";

interface PendingCall {
  leadId: string;
  leadName: string;
  mobile: string;
  projectName?: string | null;
  startedAt: number;
  hiddenAt?: number; // page went to background (dialer opened)
  returnedAt?: number;
}

function readPending(): PendingCall | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingCall;
    if (!p.leadId || Date.now() - p.startedAt > MAX_AGE_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    return p;
  } catch {
    return null;
  }
}
const writePending = (p: PendingCall | null) =>
  p ? localStorage.setItem(KEY, JSON.stringify(p)) : localStorage.removeItem(KEY);

/** Call this from a click handler: remembers the call and opens the dialer. */
export function startTrackedCall(lead: {
  id: string;
  name: string;
  mobile: string;
  project?: { name: string } | null;
}) {
  const digits = lead.mobile.replace(/[^0-9]/g, "");
  const number = digits.length === 10 ? `+91${digits}` : `+${digits}`;
  writePending({
    leadId: lead.id,
    leadName: lead.name,
    mobile: lead.mobile,
    projectName: lead.project?.name ?? null,
    startedAt: Date.now(),
  });
  window.dispatchEvent(new Event(EVENT));
  window.location.href = `tel:${number}`;
}

// ---------------- Voice dictation (Web Speech API) ----------------

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

function getRecognitionCtor(): (new () => Recognition) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as (new () => Recognition) | null;
}

function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const recRef = useRef<Recognition | null>(null);
  const wantRef = useRef(false);
  const supported = typeof window !== "undefined" && !!getRecognitionCtor();

  const stop = useCallback(() => {
    wantRef.current = false;
    recRef.current?.stop();
    setListening(false);
    setInterim("");
  }, []);

  const start = useCallback(
    (lang: string) => {
      const Ctor = getRecognitionCtor();
      if (!Ctor) return;
      const rec = new Ctor();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        let live = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) onText(r[0].transcript.trim());
          else live += r[0].transcript;
        }
        setInterim(live);
      };
      rec.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") wantRef.current = false;
      };
      // Mobile browsers end a session after a pause; restart while the user wants it on.
      rec.onend = () => {
        setInterim("");
        if (wantRef.current) {
          try {
            rec.start();
            return;
          } catch {
            /* fall through */
          }
        }
        setListening(false);
      };
      recRef.current = rec;
      wantRef.current = true;
      try {
        rec.start();
        setListening(true);
      } catch {
        setListening(false);
      }
    },
    [onText]
  );

  useEffect(() => () => stop(), [stop]);
  return { supported, listening, interim, start, stop };
}

// ---------------- Call outcome dialog (mounted once in AppLayout) ----------------

const OUTCOMES = [
  { key: "CONNECTED", label: "✅ Baat hui" },
  { key: "NOT_ANSWERED", label: "📵 Nahi uthaya" },
  { key: "BUSY", label: "⛔ Busy" },
  { key: "SWITCHED_OFF", label: "🔌 Switch off" },
  { key: "CALL_BACK", label: "🔁 Baad me call" },
  { key: "WRONG_NUMBER", label: "❌ Galat number" },
] as const;
type Outcome = (typeof OUTCOMES)[number]["key"];
const OUTCOME_LABEL: Record<string, string> = {
  CONNECTED: "Connected",
  NOT_ANSWERED: "Not answered",
  BUSY: "Busy",
  SWITCHED_OFF: "Switched off",
  CALL_BACK: "Call back later",
  WRONG_NUMBER: "Wrong number",
};

interface AiSummary {
  summary: string;
  interestLevel: string;
  budget: string;
  project: string;
  propertyType: string;
  size: string;
  location: string;
  siteVisit: string;
  nextFollowUp: string;
  nextFollowUpISO: string;
  keyPoints: string[];
}

export const formatDuration = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
};

/** datetime-local value in the device's time zone */
const toLocalInput = (d: Date) => {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const FU_PRESETS = [
  { key: "none", label: "Nahi" },
  { key: "1h", label: "1 ghante baad" },
  { key: "evening", label: "Aaj shaam 6" },
  { key: "tomorrow", label: "Kal 11 baje" },
  { key: "3d", label: "3 din baad" },
  { key: "custom", label: "Date chunein" },
] as const;

function presetDate(key: string): Date | null {
  const d = new Date();
  if (key === "1h") return new Date(d.getTime() + 60 * 60 * 1000);
  if (key === "evening") {
    d.setHours(18, 0, 0, 0);
    return d.getTime() > Date.now() ? d : new Date(d.getTime() + 24 * 3600 * 1000);
  }
  if (key === "tomorrow") {
    d.setDate(d.getDate() + 1);
    d.setHours(11, 0, 0, 0);
    return d;
  }
  if (key === "3d") {
    d.setDate(d.getDate() + 3);
    d.setHours(11, 0, 0, 0);
    return d;
  }
  return null;
}

export function CallOutcomeDialog() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingCall | null>(null);
  const [open, setOpen] = useState(false);
  const [min, setMin] = useState("0");
  const [sec, setSec] = useState("0");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [notes, setNotes] = useState("");
  const [lang, setLang] = useState<"hi-IN" | "en-IN">("hi-IN");
  const [fuKey, setFuKey] = useState<string>("none");
  const [fuCustom, setFuCustom] = useState("");
  const [ai, setAi] = useState<AiSummary | null>(null);

  const { data: aiStatus } = useQuery({
    queryKey: ["ai-status"],
    queryFn: async () => (await api.get<ApiResponse<{ enabled: boolean }>>("/ai/status")).data.data,
    staleTime: 10 * 60 * 1000,
  });

  const appendText = useCallback((t: string) => {
    if (!t) return;
    setNotes((prev) => (prev ? `${prev.replace(/\s+$/, "")} ${t}` : t));
  }, []);
  const dictation = useDictation(appendText);

  const openedKey = useRef("");
  const openFor = useCallback((p: PendingCall) => {
    // Don't wipe what the user already typed if they switch apps and come back.
    const key = `${p.startedAt}:${p.hiddenAt ? 1 : 0}`;
    if (openedKey.current === key) return;
    openedKey.current = key;
    const end = p.returnedAt ?? Date.now();
    const wasAway = !!p.hiddenAt;
    const total = wasAway ? Math.max(0, Math.round((end - p.startedAt) / 1000)) : 0;
    setPending(p);
    setMin(String(Math.floor(total / 60)));
    setSec(String(total % 60));
    setOutcome(total >= 20 ? "CONNECTED" : null);
    setNotes("");
    setAi(null);
    setFuKey("none");
    setFuCustom("");
    setOpen(true);
  }, []);

  // Watch the page going to the background (dialer) and coming back.
  useEffect(() => {
    let desktopTimer: number | undefined;

    const check = () => {
      const p = readPending();
      if (!p) return;
      if (document.visibilityState === "hidden") {
        if (!p.hiddenAt) writePending({ ...p, hiddenAt: Date.now() });
        return;
      }
      if (p.hiddenAt) {
        const withReturn = { ...p, returnedAt: p.returnedAt ?? Date.now() };
        writePending(withReturn);
        openFor(withReturn);
      }
    };

    const onStart = () => {
      // No dialer on this device (desktop)? The page never goes hidden — ask anyway.
      window.clearTimeout(desktopTimer);
      desktopTimer = window.setTimeout(() => {
        const p = readPending();
        if (p && !p.hiddenAt && document.visibilityState === "visible") openFor(p);
      }, 2500);
    };

    // App reopened after the OS killed it during the call
    const initial = readPending();
    if (initial) {
      const withReturn = { ...initial, hiddenAt: initial.hiddenAt ?? initial.startedAt, returnedAt: initial.returnedAt ?? Date.now() };
      writePending(withReturn);
      openFor(withReturn);
    }

    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    window.addEventListener(EVENT, onStart);
    return () => {
      window.clearTimeout(desktopTimer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener(EVENT, onStart);
    };
  }, [openFor]);

  const close = () => {
    dictation.stop();
    writePending(null);
    openedKey.current = "";
    setOpen(false);
  };

  const summarize = useMutation({
    mutationFn: async () =>
      (
        await api.post<ApiResponse<AiSummary>>("/ai/call-summary", {
          notes,
          leadName: pending?.leadName,
          projectHint: pending?.projectName || undefined,
        })
      ).data.data,
    onSuccess: (data) => {
      setAi(data);
      if (data.nextFollowUpISO) {
        const d = new Date(data.nextFollowUpISO);
        if (!Number.isNaN(d.getTime()) && d.getTime() > Date.now()) {
          setFuKey("custom");
          setFuCustom(toLocalInput(d));
        }
      }
    },
    onError: (err) => toast.error("AI summary nahi ban paya", errorMessage(err)),
  });

  const durationSec = Math.max(0, (parseInt(min, 10) || 0) * 60 + (parseInt(sec, 10) || 0));
  const fuDate =
    fuKey === "custom" ? (fuCustom ? new Date(fuCustom) : null) : presetDate(fuKey);

  const save = useMutation({
    mutationFn: async () => {
      if (!pending || !outcome) return;
      const parts = ["Call", OUTCOME_LABEL[outcome]];
      if (durationSec > 0) parts.push(formatDuration(durationSec));
      const lines: string[] = [];
      if (notes.trim()) lines.push(notes.trim());
      if (ai) {
        const facts = [
          ai.summary && `🤖 ${ai.summary}`,
          ai.interestLevel && ai.interestLevel !== "UNKNOWN" && `Interest: ${ai.interestLevel}`,
          ai.budget && `Budget: ${ai.budget}`,
          ai.project && `Project: ${ai.project}`,
          ai.propertyType && `Type: ${ai.propertyType}`,
          ai.size && `Size: ${ai.size}`,
          ai.location && `Location: ${ai.location}`,
          ai.siteVisit && `Site visit: ${ai.siteVisit}`,
          ai.nextFollowUp && `Next: ${ai.nextFollowUp}`,
          ...ai.keyPoints.map((k) => `• ${k}`),
        ].filter(Boolean) as string[];
        if (facts.length) lines.push(facts.join("\n"));
      }
      await api.post(`/leads/${pending.leadId}/interactions`, {
        type: "CALL",
        title: parts.join(" · "),
        description: lines.join("\n\n").slice(0, 5000) || undefined,
        durationSec,
        outcome,
        ai: ai ?? undefined,
      });
      if (fuDate && !Number.isNaN(fuDate.getTime())) {
        await api.post(`/leads/${pending.leadId}/followups`, {
          dueAt: fuDate.toISOString(),
          repeat: "NONE",
          notes: (ai?.nextFollowUp || notes.trim() || `Call back (${OUTCOME_LABEL[outcome]})`).slice(0, 1000),
        });
      }
    },
    onSuccess: () => {
      const leadId = pending?.leadId;
      close();
      queryClient.invalidateQueries({ queryKey: ["lead", leadId] });
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success("Call saved", fuDate ? "Follow-up bhi set ho gaya" : undefined);
    },
    onError: (err) => toast.error("Call save nahi hua", errorMessage(err)),
  });

  if (!pending) return null;

  return (
    <Dialog
      open={open}
      onClose={close}
      title={`Call: ${pending.leadName}`}
      description="Call ka result yahan save karein — lead timeline par dikhega"
    >
      <div className="space-y-4">
        <div>
          <Label>Kitni der baat hui? {pending.hiddenAt ? "(andaazan, badal sakte hain)" : ""}</Label>
          <div className="mt-1 flex items-center gap-2">
            <Input
              aria-label="Minutes"
              inputMode="numeric"
              className="w-20"
              value={min}
              onChange={(e) => setMin(e.target.value.replace(/\D/g, "").slice(0, 3))}
            />
            <span className="text-sm text-muted-foreground">min</span>
            <Input
              aria-label="Seconds"
              inputMode="numeric"
              className="w-20"
              value={sec}
              onChange={(e) => setSec(e.target.value.replace(/\D/g, "").slice(0, 2))}
            />
            <span className="text-sm text-muted-foreground">sec</span>
          </div>
        </div>

        <div>
          <Label>Result *</Label>
          <div className="mt-1 flex flex-wrap gap-2">
            {OUTCOMES.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => setOutcome(o.key)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-sm transition-colors",
                  outcome === o.key
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-card hover:bg-muted"
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="call-notes">Kya baat hui? (notes / feedback)</Label>
            {dictation.supported && (
              <div className="flex items-center gap-1">
                <select
                  aria-label="Dictation language"
                  className="h-8 rounded-md border border-input bg-card px-2 text-xs"
                  value={lang}
                  disabled={dictation.listening}
                  onChange={(e) => setLang(e.target.value as "hi-IN" | "en-IN")}
                >
                  <option value="hi-IN">हिंदी</option>
                  <option value="en-IN">English</option>
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant={dictation.listening ? "destructive" : "outline"}
                  onClick={() => (dictation.listening ? dictation.stop() : dictation.start(lang))}
                >
                  {dictation.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  {dictation.listening ? "Stop" : "Bol kar likhein"}
                </Button>
              </div>
            )}
          </div>
          <Textarea
            id="call-notes"
            className="mt-1"
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. 100 gaj plot chahiye, budget 35-40 lakh, Sunday ko site visit, wife ke saath aayenge"
          />
          {dictation.listening && (
            <p className="mt-1 text-xs text-primary">
              🎤 Sun raha hoon… {dictation.interim && <span className="italic text-muted-foreground">{dictation.interim}</span>}
            </p>
          )}
          {aiStatus?.enabled && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="mt-2"
              disabled={notes.trim().length < 5}
              loading={summarize.isPending}
              onClick={() => summarize.mutate()}
            >
              <Sparkles className="h-4 w-4" /> AI se main points nikalein
            </Button>
          )}
        </div>

        {ai && (
          <div className="rounded-lg border bg-muted/40 p-3 text-sm">
            <p className="font-medium">🤖 {ai.summary}</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {[
                ["Interest", ai.interestLevel !== "UNKNOWN" ? ai.interestLevel : ""],
                ["Budget", ai.budget],
                ["Project", ai.project],
                ["Type", ai.propertyType],
                ["Size", ai.size],
                ["Location", ai.location],
                ["Site visit", ai.siteVisit],
                ["Next follow-up", ai.nextFollowUp],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-medium">{v}</dd>
                  </div>
                ))}
            </dl>
            {ai.keyPoints.length > 0 && (
              <ul className="mt-2 list-disc pl-4 text-xs">
                {ai.keyPoints.map((k, i) => (
                  <li key={i}>{k}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div>
          <Label>Agla follow-up</Label>
          <div className="mt-1 flex flex-wrap gap-2">
            {FU_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setFuKey(p.key)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-sm transition-colors",
                  fuKey === p.key
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-card hover:bg-muted"
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          {fuKey === "custom" && (
            <Input
              type="datetime-local"
              aria-label="Follow-up date and time"
              className="mt-2"
              value={fuCustom}
              onChange={(e) => setFuCustom(e.target.value)}
            />
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={close}>
            Skip
          </Button>
          <Button disabled={!outcome} loading={save.isPending} onClick={() => save.mutate()}>
            Save call
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
