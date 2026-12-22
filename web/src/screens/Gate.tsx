import { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Video,
  Plus,
  X,
  AlertCircle,
  Lock,
  Sparkles,
} from 'lucide-react';
import { InAppBrowserBanner } from '../components/InAppBrowserBanner';
import { PrivacyModal } from '../components/PrivacyModal';
import { Logo } from '../components/Logo';
import {
  getApiBaseUrl,
  getTestIpParam,
  isStaticPreviewHost,
  type SessionInitResponse,
} from '../lib/protocol';
import { sanitizeInterestTag } from '../lib/sanitize';
import { getOrCreateTabClientId } from '../lib/id';

interface GateProps {
  onSessionVerified: (
    session: SessionInitResponse,
    interests: string[],
    hideIpRelayOnly: boolean,
  ) => void;
}

const PRESET_INTERESTS = ['adda', 'cricket', 'music', 'campus', 'movies', 'tech', 'football', 'gaming'];

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'dark' | 'light';
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
        },
      ) => string;
      remove?: (widgetId: string) => void;
    };
  }
}

export function Gate({ onSessionVerified }: GateProps) {
  const [ageAndRulesAccepted, setAgeAndRulesAccepted] = useState(false);
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');
  const [hideIpRelayOnly, setHideIpRelayOnly] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim();

  useEffect(() => {
    if (!turnstileSiteKey) return;

    let widgetId: string | undefined;
    const renderWidget = () => {
      if (window.turnstile && turnstileContainerRef.current && !widgetId) {
        widgetId = window.turnstile.render(turnstileContainerRef.current, {
          sitekey: turnstileSiteKey,
          theme: 'dark',
          callback: (token: string) => setTurnstileToken(token),
          'expired-callback': () => setTurnstileToken(''),
        });
      }
    };

    const existingScript = document.querySelector('script[data-cf-turnstile]');
    if (existingScript) {
      renderWidget();
    } else {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.dataset.cfTurnstile = 'true';
      script.onload = renderWidget;
      document.head.appendChild(script);
    }

    return () => {
      if (widgetId && window.turnstile?.remove) {
        window.turnstile.remove(widgetId);
      }
    };
  }, [turnstileSiteKey]);

  const toggleInterest = (tag: string) => {
    setSelectedInterests((prev) => {
      if (prev.includes(tag)) return prev.filter((t) => t !== tag);
      if (prev.length >= 5) return prev;
      return [...prev, tag];
    });
  };

  const addCustomInterest = () => {
    const clean = sanitizeInterestTag(customTagInput);
    setCustomTagInput('');
    if (!clean || clean.length < 2) return;
    setSelectedInterests((prev) => {
      if (prev.includes(clean) || prev.length >= 5) return prev;
      return [...prev, clean];
    });
  };

  const handleStart = async () => {
    if (!ageAndRulesAccepted) {
      setErrorMsg('শুরু করতে ১৮+ বয়স ও নিয়মে টিক দিন।');
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setErrorMsg('Bot verification (Turnstile) সম্পন্ন করুন।');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    // On static GitHub Pages preview (when no Cloudflare Worker URL is configured yet),
    // launch directly into 2-tab WebRTC BroadcastChannel Preview Mode instead of POSTing to Pages (405).
    if (isStaticPreviewHost()) {
      onSessionVerified(
        {
          sessionToken: `demo-${crypto.randomUUID()}`,
          clientId: getOrCreateTabClientId(),
          expiresAt: Date.now() + 3_600_000,
          demoMode: true,
        },
        selectedInterests,
        hideIpRelayOnly,
      );
      setSubmitting(false);
      return;
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const testIp = getTestIpParam();
      if (testIp) {
        headers['X-Test-Client-IP'] = testIp;
      }

      const resp = await fetch(`${getApiBaseUrl()}/api/session`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ageConfirmed: true,
          turnstileToken: turnstileToken || undefined,
        }),
      });

      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as {
          error?: string;
          reason?: string;
          message?: string;
          expiresAt?: number;
        };

        if (resp.status === 403 && (errData.reason === 'banned' || errData.error === 'banned')) {
          const until = errData.expiresAt
            ? new Date(errData.expiresAt).toLocaleString()
            : '24 hours';
          setErrorMsg(
            `একাধিক রিপোর্টের কারণে আপনার সংযোগ সাময়িকভাবে স্থগিত (${until} পর্যন্ত)।`,
          );
          return;
        }

        setErrorMsg(
          errData.message || 'সার্ভারের সাথে সংযোগ করা যায়নি। আবার চেষ্টা করুন।',
        );
        return;
      }

      const session = (await resp.json()) as SessionInitResponse;
      onSessionVerified(session, selectedInterests, hideIpRelayOnly);
    } catch {
      if (isStaticPreviewHost()) {
        onSessionVerified(
          {
            sessionToken: `demo-${crypto.randomUUID()}`,
            clientId: getOrCreateTabClientId(),
            expiresAt: Date.now() + 3_600_000,
            demoMode: true,
          },
          selectedInterests,
          hideIpRelayOnly,
        );
        return;
      }
      setErrorMsg('সিগনালিং সার্ভারে সংযোগ হয়নি। Worker চালু আছে কি না দেখুন।');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#070d0c] px-4 py-5 sm:py-8">
      {/* Minimal Top Navigation */}
      <header className="mx-auto flex w-full max-w-lg items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Logo size={36} />
          <div className="flex items-center gap-2">
            <span className="text-lg font-extrabold tracking-tight text-white">Hothat</span>
            <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-400">
              18+ BD
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPrivacyOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-emerald-500/40 hover:text-white active:scale-95"
        >
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          Rules
        </button>
      </header>

      {/* Centered Clean Card */}
      <main className="mx-auto my-auto flex w-full max-w-lg flex-col gap-4 py-6">
        <InAppBrowserBanner />

        <div className="animate-fade-in-up rounded-3xl border border-white/10 bg-[#0d1614]/95 p-6 shadow-2xl sm:p-7">
          {/* Short Hero */}
          <div className="text-center">
            <Logo size={54} className="mx-auto shadow-lg shadow-emerald-950/60 rounded-[15px]" />
            <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-white">
              Random Video Chat
            </h1>
            <p className="mt-1.5 text-sm text-slate-400">
              লগইন ছাড়াই বাংলাদেশের নতুন মানুষের সাথে সরাসরি ভিডিও আড্ডা।
            </p>

            {/* Compact Trust Pills */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium text-slate-300">
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1">
                <Lock className="h-3 w-3 text-emerald-400" />
                No Login
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1">
                <ShieldCheck className="h-3 w-3 text-emerald-400" />
                Auto Blur
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1">
                <Sparkles className="h-3 w-3 text-emerald-400" />
                Zero Record
              </span>
            </div>
          </div>

          {/* Optional Interests */}
          <div className="mt-6">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-300">Interests (Optional)</span>
              <span className="text-slate-500">{selectedInterests.length}/5</span>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {PRESET_INTERESTS.map((tag) => {
                const active = selectedInterests.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    data-testid={`interest-chip-${tag}`}
                    onClick={() => toggleInterest(tag)}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition active:scale-95 ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : 'border-white/8 bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex gap-2">
              <input
                type="text"
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomInterest();
                  }
                }}
                maxLength={24}
                placeholder="Custom topic (e.g. dhaka, buet)..."
                className="flex-1 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={addCustomInterest}
                aria-label="Add custom interest"
                className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 active:scale-95"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            {selectedInterests.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedInterests.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() => toggleInterest(tag)}
                      aria-label={`Remove ${tag}`}
                      className="text-emerald-300/70 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Subtle Hide IP Toggle */}
          <label className="mt-4 flex cursor-pointer items-center justify-between rounded-2xl border border-white/8 bg-white/[0.02] px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-2 text-slate-300">
              <Lock className="h-3.5 w-3.5 text-emerald-400" />
              Hide IP (TURN Relay)
            </span>
            <input
              type="checkbox"
              checked={hideIpRelayOnly}
              onChange={(e) => setHideIpRelayOnly(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-black/50 accent-emerald-500"
            />
          </label>

          {/* 18+ Consent */}
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-2xl border border-emerald-500/20 bg-emerald-950/15 p-3.5 text-xs leading-relaxed text-slate-300">
            <input
              type="checkbox"
              data-testid="age-consent-checkbox"
              checked={ageAndRulesAccepted}
              onChange={(e) => {
                setAgeAndRulesAccepted(e.target.checked);
                if (e.target.checked) setErrorMsg(null);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-emerald-400/50 bg-black/50 accent-emerald-500"
            />
            <span>
              আমি <strong>১৮+</strong> এবং{' '}
              <button
                type="button"
                onClick={() => setPrivacyOpen(true)}
                className="font-semibold text-emerald-300 underline underline-offset-2"
              >
                Rules
              </button>{' '}
              মেনে চলব। (সম্মতি ছাড়া ক্যামেরা চালু হবে না।)
            </span>
          </label>

          {turnstileSiteKey && (
            <div className="mt-4 flex justify-center">
              <div ref={turnstileContainerRef} />
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              data-testid="gate-error"
              className="mt-3.5 flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Clean English Primary Button with Icon */}
          <button
            type="button"
            data-testid="start-video-chat-btn"
            disabled={submitting}
            onClick={() => void handleStart()}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-6 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Video className="h-4 w-4" />
            {submitting ? 'Connecting...' : 'Start Video Chat'}
          </button>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-lg items-center justify-between text-[11px] text-slate-500">
        <span>হঠাৎ · Bangladesh 18+</span>
        <a href="mailto:safety@hothat.bd" className="transition hover:text-emerald-300">
          safety@hothat.bd
        </a>
      </footer>

      <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </div>
  );
}
