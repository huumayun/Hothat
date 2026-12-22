import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Video, Plus, X, AlertCircle } from 'lucide-react';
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

const PRESET_INTERESTS = ['cricket', 'music', 'movies', 'coding', 'adda', 'gaming'];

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

  const customOnlyTags = selectedInterests.filter((t) => !PRESET_INTERESTS.includes(t));

  const handleStart = async () => {
    if (!ageAndRulesAccepted) {
      setErrorMsg('শুরু করতে ১৮+ সম্মতিতে টিক দিন।');
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      setErrorMsg('Bot verification সম্পন্ন করুন।');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    if (isStaticPreviewHost()) {
      onSessionVerified(
        {
          sessionToken: `demo-${crypto.randomUUID()}`,
          clientId: getOrCreateTabClientId(),
          expiresAt: Date.now() + 3_600_000,
          demoMode: true,
        },
        selectedInterests,
        false,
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

        if (resp.status === 403 && errData.error === 'country_restricted') {
          setErrorMsg('এই সার্ভিসটি শুধুমাত্র বাংলাদেশের জন্য');
          return;
        }

        if (resp.status === 403 && (errData.reason === 'banned' || errData.error === 'banned')) {
          const until = errData.expiresAt
            ? new Date(errData.expiresAt).toLocaleString()
            : '24h';
          setErrorMsg(`সাময়িক ব্যান — বাকি সময়: ${until}`);
          return;
        }

        setErrorMsg(errData.message || 'সার্ভারের সাথে সংযোগ হয়নি। আবার চেষ্টা করুন।');
        return;
      }

      const session = (await resp.json()) as SessionInitResponse;
      onSessionVerified(session, selectedInterests, false);
    } catch {
      setErrorMsg('সার্ভারে সংযোগ হয়নি। আবার চেষ্টা করুন।');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#0B0F0E] text-slate-100">
      {/* Minimal Shared Header */}
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <Logo size={32} />
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <span className="text-sm font-extrabold tracking-tight text-white">Hothat</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                <span className="animate-live-dot h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                Live
              </span>
            </div>
            <p className="text-[10px] text-slate-400">হঠাৎ কথা • 18+ BD</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPrivacyOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/[0.08] hover:text-white active:scale-[0.96]"
        >
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          Rules / Privacy
        </button>
      </header>

      {/* Centered Single Gate Card (max-w-sm rounded-3xl) — Zero Scroll on Phones */}
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center gap-3 px-4 pb-8">
        <InAppBrowserBanner />

        <div className="animate-fade-in-up w-full rounded-3xl border border-white/[0.08] bg-[#101615] p-6 shadow-2xl">
          <div className="text-center">
            <Logo size={56} className="mx-auto rounded-2xl shadow-lg shadow-emerald-950/60" />
            <h1 className="mt-4 text-xl font-extrabold tracking-tight text-white">Hothat</h1>
            <p className="mt-1 text-xs text-slate-400">লগইন নেই • কোনো ভিডিও সেভ হয় না</p>
          </div>

          {/* Optional Interests (max 5) — Single Clean Row, No Duplicate Chips */}
          <div className="mt-5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-300">
                Interests <span className="font-normal text-slate-500">ঐচ্ছিক</span>
              </span>
              <span className="text-slate-500">{selectedInterests.length}/5</span>
            </div>

            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESET_INTERESTS.map((tag) => {
                const active = selectedInterests.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    data-testid={`interest-chip-${tag}`}
                    onClick={() => toggleInterest(tag)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition active:scale-[0.95] ${
                      active
                        ? 'bg-[#006A4E] text-white'
                        : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12]'
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
              {customOnlyTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleInterest(tag)}
                  className="inline-flex items-center gap-1 rounded-full bg-[#006A4E] px-3 py-1 text-xs font-medium text-white transition active:scale-[0.95]"
                >
                  #{tag}
                  <X className="h-3 w-3" />
                </button>
              ))}
            </div>

            <div className="mt-2.5 flex gap-1.5">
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
                placeholder="Add topic..."
                className="flex-1 rounded-xl border border-white/[0.08] bg-black/30 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-[#006A4E] focus:outline-none"
              />
              <button
                type="button"
                onClick={addCustomInterest}
                aria-label="Add custom interest"
                className="inline-flex items-center gap-1 rounded-xl bg-white/[0.07] px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.14] active:scale-[0.95]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          </div>

          {/* Single 18+ Confirmation Row */}
          <label className="mt-5 flex cursor-pointer items-center gap-2.5 text-xs text-slate-200 select-none">
            <input
              type="checkbox"
              data-testid="age-consent-checkbox"
              checked={ageAndRulesAccepted}
              onChange={(e) => {
                setAgeAndRulesAccepted(e.target.checked);
                if (e.target.checked) setErrorMsg(null);
              }}
              className="h-4 w-4 shrink-0 rounded border-white/25 bg-black/40 accent-[#006A4E]"
            />
            <span>আমি 18+ এবং সব নিয়ম মানব।</span>
          </label>

          {/* Compact Turnstile */}
          {turnstileSiteKey && (
            <div className="mt-4 flex justify-center">
              <div ref={turnstileContainerRef} />
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              data-testid="gate-error"
              className="mt-3.5 flex items-center gap-2 rounded-xl bg-[#F42A41]/15 px-3 py-2 text-xs text-rose-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-[#F42A41]" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Primary Emerald CTA */}
          <button
            type="button"
            data-testid="start-video-chat-btn"
            disabled={submitting}
            onClick={() => void handleStart()}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#006A4E] px-5 py-3.5 text-sm font-bold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-[#007f5d] active:scale-[0.98] disabled:opacity-50"
          >
            <Video className="h-4 w-4" />
            {submitting ? 'Connecting...' : 'Start Video Chat'}
          </button>
        </div>
      </main>

      <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </div>
  );
}
