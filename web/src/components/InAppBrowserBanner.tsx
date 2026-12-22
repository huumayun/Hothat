import { useState } from 'react';
import { Copy, Check, ExternalLink, AlertTriangle } from 'lucide-react';
import {
  buildOpenInChromeIntentUrl,
  detectInAppBrowser,
} from '../lib/inAppBrowser';

interface InAppBrowserBannerProps {
  userAgent?: string;
}

export function InAppBrowserBanner({
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
}: InAppBrowserBannerProps) {
  const [copied, setCopied] = useState(false);
  const detection = detectInAppBrowser(userAgent);

  if (!detection.isInApp) {
    return null;
  }

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div
      role="alert"
      data-testid="inapp-browser-banner"
      className="animate-fade-in-up flex w-full flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-950/45 px-3.5 py-2.5 text-xs text-amber-100"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
        <span>ভিডিও কলের জন্য Chrome/Safari-তে খুলুন</span>
      </div>
      <div className="flex items-center gap-1.5">
        {detection.isAndroid && (
          <a
            href={buildOpenInChromeIntentUrl(currentUrl)}
            className="inline-flex items-center gap-1 rounded-xl bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-slate-950 transition hover:bg-amber-300 active:scale-95"
          >
            <ExternalLink className="h-3 w-3" />
            Chrome
          </a>
        )}
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-xl border border-amber-400/35 bg-amber-900/40 px-2.5 py-1 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-900/70 active:scale-95"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy Link'}
        </button>
      </div>
    </div>
  );
}
