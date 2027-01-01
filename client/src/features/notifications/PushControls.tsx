import { useEffect, useState } from "react";
import { BellRing, BellOff, Share, PlusSquare, X } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import { disablePush, enablePush, getPushState, sendTestPush, type PushState } from "@/lib/push";

function usePushState() {
  const [state, setState] = useState<PushState | null>(null);
  useEffect(() => {
    let alive = true;
    getPushState()
      .then((s) => alive && setState(s))
      .catch(() => alive && setState("unsupported"));
    return () => {
      alive = false;
    };
  }, []);
  return [state, setState] as const;
}

const WHAT = "new leads, follow-up & call reminders, site visits and tasks";

function IosSteps() {
  return (
    <ol className="mt-2 space-y-1.5 text-sm text-muted-foreground">
      <li className="flex items-center gap-2">
        <span className="font-semibold text-foreground">1.</span> Open this site in Safari and tap
        <Share className="h-4 w-4 text-foreground" aria-label="Share" /> Share
      </li>
      <li className="flex items-center gap-2">
        <span className="font-semibold text-foreground">2.</span> Choose
        <PlusSquare className="h-4 w-4 text-foreground" aria-hidden /> Add to Home Screen
      </li>
      <li>
        <span className="font-semibold text-foreground">3.</span> Open the app from the Home Screen, log in and tap
        “Turn on notifications”.
      </li>
    </ol>
  );
}

/** Full control for the Profile page. */
export function PushSettingsCard() {
  const toast = useToast();
  const [state, setState] = usePushState();
  const [busy, setBusy] = useState(false);

  const turnOn = async () => {
    setBusy(true);
    try {
      const s = await enablePush();
      setState(s);
      if (s === "on") {
        await sendTestPush().catch(() => 0);
        toast.success("Notifications on", "A test notification was sent to this device.");
      } else if (s === "denied") {
        toast.error("Blocked", "Notifications are blocked for this site in your browser settings.");
      }
    } catch (err) {
      toast.error("Could not turn on notifications", errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const turnOff = async () => {
    setBusy(true);
    await disablePush();
    setState("off");
    setBusy(false);
  };
  const test = async () => {
    setBusy(true);
    try {
      const sent = await sendTestPush();
      toast.success("Test sent", `Delivered to ${sent} device${sent === 1 ? "" : "s"}.`);
    } catch (err) {
      toast.error("Test failed", errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Phone & desktop notifications</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">Get alerts on this device for {WHAT}. Turn it on once on every phone and computer you use.</p>
        {state === null && <p className="text-muted-foreground">Checking this device…</p>}
        {state === "on" && (
          <>
            <p className="flex items-center gap-2 font-medium text-success">
              <BellRing className="h-4 w-4" /> On for this device
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={test} loading={busy}>Send test notification</Button>
              <Button variant="ghost" onClick={turnOff} disabled={busy}>Turn off on this device</Button>
            </div>
          </>
        )}
        {state === "off" && (
          <Button onClick={turnOn} loading={busy}>
            <BellRing className="h-4 w-4" /> Turn on notifications
          </Button>
        )}
        {state === "ios-install" && (
          <div>
            <p className="font-medium">On iPhone/iPad, notifications work only from the Home Screen app (iOS 16.4 or newer):</p>
            <IosSteps />
          </div>
        )}
        {state === "denied" && (
          <p className="flex items-start gap-2 text-destructive">
            <BellOff className="mt-0.5 h-4 w-4 shrink-0" />
            Notifications are blocked for this site. Allow them in the browser’s site settings (lock icon next to the address), then reload.
          </p>
        )}
        {state === "unsupported" && (
          <p className="text-muted-foreground">This browser does not support notifications. Use Chrome, Edge, Firefox or Safari (Home Screen app on iPhone).</p>
        )}
        {state === "disabled" && (
          <p className="text-muted-foreground">Push notifications are not configured on the server yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

const DISMISS_KEY = "push-banner-dismissed";

/** Slim banner shown across the app until this device turns notifications on. */
export function PushBanner() {
  const toast = useToast();
  const [state, setState] = usePushState();
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try {
      return Number(localStorage.getItem(DISMISS_KEY) || 0) > Date.now();
    } catch {
      return false;
    }
  });
  if (hidden || (state !== "off" && state !== "ios-install")) return null;

  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + 3 * 24 * 60 * 60 * 1000));
    } catch {
      /* ignore */
    }
  };
  const turnOn = async () => {
    setBusy(true);
    try {
      const s = await enablePush();
      setState(s);
      if (s === "on") {
        await sendTestPush().catch(() => 0);
        toast.success("Notifications on", "You’ll now get alerts on this device.");
      } else if (s === "denied") {
        toast.error("Blocked", "Allow notifications for this site in browser settings.");
      }
    } catch (err) {
      toast.error("Could not turn on notifications", errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-accent px-4 py-3 text-sm">
      <BellRing className="h-5 w-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Turn on notifications on this device</p>
        <p className="text-muted-foreground">
          {state === "ios-install"
            ? "iPhone: tap Share → Add to Home Screen, open the app from there, then turn notifications on in My Profile."
            : `Alerts for ${WHAT}.`}
        </p>
      </div>
      {state === "off" && (
        <Button size="sm" onClick={turnOn} loading={busy}>
          Turn on
        </Button>
      )}
      <button
        onClick={dismiss}
        aria-label="Dismiss"
        className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
