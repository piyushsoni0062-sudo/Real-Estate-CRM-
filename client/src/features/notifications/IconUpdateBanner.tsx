import { useState } from "react";
import { Smartphone, X } from "lucide-react";

const KEY = "vph-icon-v2-done";

/**
 * iPhone/iPad Home Screen apps never refresh their icon, so installs made before
 * the new logo keep the old one until they are removed and added again. This
 * banner shows only inside such an installed iOS app, until "Ho gaya" is tapped.
 */
export function IconUpdateBanner() {
  const [show, setShow] = useState(() => {
    try {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true;
      return ios && standalone && !localStorage.getItem(KEY);
    } catch {
      return false;
    }
  });
  if (!show) return null;
  const done = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* ignore */
    }
    setShow(false);
  };
  return (
    <div className="mb-4 flex items-start gap-3 rounded-xl border border-primary/30 bg-accent px-4 py-3 text-sm">
      <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Naya app icon lagayein</p>
        <p className="text-muted-foreground">
          iPhone purana icon khud nahi badalta. Pehle purana app hatayein, warna phone par do app ho jayenge:
          Home Screen par is app ka icon dabaye rakhein → Remove App → Remove from Home Screen. Phir Safari mein
          site kholkar Share → Add to Home Screen karein, aur login karke My Profile mein notifications on karein.
        </p>
        <button onClick={done} className="mt-2 rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">
          Ho gaya
        </button>
      </div>
      <button onClick={done} aria-label="Dismiss" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
