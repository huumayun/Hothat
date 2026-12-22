import { Flag, X, ShieldAlert, UserX, MessageSquareWarning, Megaphone, Bot } from 'lucide-react';
import type { ReportReason } from '../lib/protocol';

interface ReportModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (reason: ReportReason) => void;
}

const REASONS: Array<{
  id: ReportReason;
  label: string;
  hintBn: string;
  icon: typeof ShieldAlert;
}> = [
  {
    id: 'nudity',
    label: 'Nudity / Explicit',
    hintBn: 'অশ্লীল বা নগ্ন ভিডিও',
    icon: ShieldAlert,
  },
  {
    id: 'underage',
    label: 'Underage (18-)',
    hintBn: '১৮ বছরের কম বয়সী',
    icon: UserX,
  },
  {
    id: 'harassment',
    label: 'Abuse / Harassment',
    hintBn: 'গালাগালি বা হয়রানি',
    icon: MessageSquareWarning,
  },
  {
    id: 'spam',
    label: 'Spam / Scam',
    hintBn: 'স্প্যাম বা প্রতারণা',
    icon: Megaphone,
  },
  {
    id: 'bot',
    label: 'Bot / Fake Video',
    hintBn: 'বট বা রেকর্ড করা ভিডিও',
    icon: Bot,
  },
];

export function ReportModal({ open, onClose, onSubmit }: ReportModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="report-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="animate-fade-in-up relative w-full max-w-sm rounded-3xl border border-white/10 bg-[#101618] p-5 text-slate-100 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close report dialog"
          className="absolute right-3.5 top-3.5 rounded-xl p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-rose-400">
          <Flag className="h-4 w-4" />
          <h2 className="text-base font-bold text-white">Report User</h2>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          রিপোর্ট করলে সাথে সাথে ডিসকানেক্ট ও ব্লক হয়ে যাবে।
        </p>

        <div className="mt-4 space-y-2">
          {REASONS.map((r) => {
            const Icon = r.icon;
            return (
              <button
                key={r.id}
                type="button"
                data-testid={`report-reason-${r.id}`}
                onClick={() => onSubmit(r.id)}
                className="flex w-full items-center gap-3 rounded-2xl border border-white/8 bg-white/[0.03] px-3.5 py-2.5 text-left transition hover:border-rose-500/45 hover:bg-rose-500/10 active:scale-[0.99]"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-rose-300">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-white">{r.label}</div>
                  <div className="text-[11px] text-slate-400">{r.hintBn}</div>
                </div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-xl border border-white/10 py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/5"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
