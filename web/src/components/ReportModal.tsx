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
  { id: 'nudity', label: 'Nudity', hintBn: 'অশ্লীলতা', icon: ShieldAlert },
  { id: 'harassment', label: 'Abuse', hintBn: 'হয়রানি', icon: MessageSquareWarning },
  { id: 'underage', label: 'Underage', hintBn: '১৮ এর নিচে', icon: UserX },
  { id: 'spam', label: 'Spam', hintBn: 'স্প্যাম', icon: Megaphone },
  { id: 'bot', label: 'Bot', hintBn: 'ফেক/বট', icon: Bot },
];

export function ReportModal({ open, onClose, onSubmit }: ReportModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="report-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div className="animate-fade-in-up relative w-full max-w-xs rounded-3xl border border-white/10 bg-[#101615] p-5 text-slate-100 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close report dialog"
          className="absolute right-3.5 top-3.5 rounded-full p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white active:scale-95"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-[#F42A41]">
          <Flag className="h-4 w-4" />
          <h2 className="text-sm font-bold text-white">Report User</h2>
        </div>
        <p className="mt-1 text-xs text-slate-400">কারণ নির্বাচন করুন</p>

        <div className="mt-4 space-y-2">
          {REASONS.map((r) => {
            const Icon = r.icon;
            return (
              <button
                key={r.id}
                type="button"
                data-testid={`report-reason-${r.id}`}
                onClick={() => onSubmit(r.id)}
                className="flex w-full items-center justify-between rounded-2xl border border-white/[0.07] bg-white/[0.03] px-3.5 py-2.5 text-left transition hover:border-[#F42A41]/50 hover:bg-[#F42A41]/10 active:scale-[0.98]"
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-white">
                  <Icon className="h-4 w-4 text-[#F42A41]" />
                  {r.label}
                </span>
                <span className="text-[11px] text-slate-400">{r.hintBn}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-xl bg-white/[0.06] py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/[0.12] active:scale-[0.98]"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
