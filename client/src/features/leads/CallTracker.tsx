import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiResponse } from "@/lib/api";
import { openLeadAction } from "./quick/leadActions";

/**
 * Tracked calls.
 *
 * A web app cannot read the phone's call log, so we time the call ourselves:
 * when the user taps Call we note the time and open the dialer. When they come
 * back to the app, the time they were away is the approximate call length, and
 * the "Call kaisi rahi?" sheet asks for the result (Interested / Not Interested /
 * Junk / no answer). Tapping Call also marks the lead as called on the server at
 * once, so it moves to "Call ho gayi" even if the result is never filled in.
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
  activityId?: string; // timeline entry made by /call-started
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
  const startedAt = Date.now();
  writePending({
    leadId: lead.id,
    leadName: lead.name,
    mobile: lead.mobile,
    projectName: lead.project?.name ?? null,
    startedAt,
  });
  // Mark it called on the server straight away (the dialer opens in parallel).
  api
    .post<ApiResponse<{ activityId: string }>>(`/leads/${lead.id}/call-started`)
    .then((res) => {
      const p = readPending();
      if (p && p.startedAt === startedAt) writePending({ ...p, activityId: res.data.data.activityId });
      window.dispatchEvent(new Event(CALLED_EVENT));
    })
    .catch(() => undefined);
  window.dispatchEvent(new Event(EVENT));
  window.location.href = `tel:${number}`;
}

/** Fired once the server has marked a lead as called (lists refresh on it). */
export const CALLED_EVENT = "vph:lead-called";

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

export function useDictation(onText: (text: string) => void) {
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

// ---------------- Call result watcher (mounted once in AppLayout) ----------------

export const formatDuration = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
};

/** Opens the "Call kaisi rahi?" sheet when the caller comes back from the dialer. */
export function CallOutcomeDialog() {
  const openedKey = useRef("");

  const openFor = useCallback((p: PendingCall) => {
    const key = `${p.startedAt}:${p.hiddenAt ? 1 : 0}`;
    if (openedKey.current === key) return;
    openedKey.current = key;
    const end = p.returnedAt ?? Date.now();
    const durationSec = p.hiddenAt ? Math.max(0, Math.round((end - p.startedAt) / 1000)) : 0;
    // The result sheet takes over; forget the pending call so it doesn't reopen.
    writePending(null);
    openLeadAction({
      kind: "result",
      afterCall: true,
      lead: { id: p.leadId, name: p.leadName, mobile: p.mobile },
      activityId: p.activityId,
      durationSec: durationSec || undefined,
    });
  }, []);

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
        // Give /call-started a moment to store its activity id.
        window.setTimeout(() => {
          const latest = readPending() ?? p;
          openFor({ ...latest, returnedAt: latest.returnedAt ?? Date.now() });
        }, 400);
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
      openFor({ ...initial, hiddenAt: initial.hiddenAt ?? initial.startedAt, returnedAt: initial.returnedAt ?? Date.now() });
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

  return null;
}
