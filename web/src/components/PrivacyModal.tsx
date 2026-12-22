import { ShieldCheck, X, Mail, Lock, Trash2, AlertOctagon } from 'lucide-react';

interface PrivacyModalProps {
  open: boolean;
  onClose: () => void;
}

export function PrivacyModal({ open, onClose }: PrivacyModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <div className="animate-fade-in-up relative max-h-[85vh] w-full max-w-sm overflow-y-auto rounded-3xl border border-white/10 bg-[#101615] p-5 text-slate-200 shadow-2xl clean-scroll">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close privacy policy"
          className="absolute right-3.5 top-3.5 rounded-full p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white active:scale-95"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-emerald-400">
          <ShieldCheck className="h-4 w-4" />
          <h2 id="privacy-modal-title" className="text-sm font-bold text-white">
            Rules &amp; Privacy
          </h2>
        </div>

        <ul className="mt-4 space-y-2.5 text-xs leading-relaxed text-slate-300">
          <li className="flex items-start gap-2.5 rounded-2xl bg-white/[0.03] p-3">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#006A4E]" />
            <span>কোনো লগইন নেই • ভিডিও, অডিও ও চ্যাট সার্ভারে সেভ হয় না।</span>
          </li>
          <li className="flex items-start gap-2.5 rounded-2xl bg-white/[0.03] p-3">
            <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-[#006A4E]" />
            <span>মডারেশনের জন্য শুধু IP HMAC হ্যাশ ও রিপোর্ট সংখ্যা ৭–৩০ দিন রাখা হয়।</span>
          </li>
          <li className="flex items-start gap-2.5 rounded-2xl bg-white/[0.03] p-3">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-[#F42A41]" />
            <span>নগ্নতা, হয়রানি বা ১৮- নিষিদ্ধ • ৩ জন রিপোর্ট করলে অটো-ব্যান।</span>
          </li>
          <li className="flex items-start gap-2.5 rounded-2xl bg-white/[0.03] p-3">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              অভিযোগ:{' '}
              <a
                href="mailto:safety@hothat.bd"
                className="font-semibold text-emerald-300 underline underline-offset-2"
              >
                safety@hothat.bd
              </a>
            </span>
          </li>
        </ul>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-2xl bg-[#006A4E] py-2.5 text-xs font-bold text-white transition hover:bg-[#007f5d] active:scale-[0.98]"
        >
          Close
        </button>
      </div>
    </div>
  );
}
