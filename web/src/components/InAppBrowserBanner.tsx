import { useState } from 'react';
import { ExternalLink, Copy, Check, AlertTriangle } from 'lucide-react';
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
      className="animate-fade-in-up flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-950/50 px-4 py-3 text-xs text-amber-100"
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
        <span>
          <strong className="text-amber-200">{detection.appName}</strong> browser-এ ক্যামেরা ব্লক হতে পারে —{' '}
          <strong>Chrome / Safari</strong>-তে খুলুন।
        </span>
      </div>
      <div className="flex items-center gap-2">
        {detection.isAndroid && (
          <a
            href={buildOpenInChromeIntentUrl(currentUrl)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-[11px] font-bold text-slate-950 transition hover:bg-amber-300 active:scale-95"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open in Chrome
          </a>
        )}
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-900/40 px-3 py-1.5 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-900/70 active:scale-95"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy Link'}
        </button>
      </div>
    </div>
  );
}
