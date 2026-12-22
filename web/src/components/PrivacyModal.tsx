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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="animate-fade-in-up relative max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-[#0d1514] p-6 text-slate-200 shadow-2xl clean-scroll">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close privacy policy"
          className="absolute right-4 top-4 rounded-xl p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 text-emerald-400">
          <ShieldCheck className="h-5 w-5" />
          <h2 id="privacy-modal-title" className="text-base font-bold text-white">
            Privacy &amp; Safety
          </h2>
        </div>

        <div className="mt-4 space-y-3 text-xs leading-relaxed text-slate-300">
          <div className="flex gap-3 rounded-2xl border border-white/8 bg-white/[0.025] p-3.5">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <p className="font-semibold text-white">Zero Recording</p>
              <p className="mt-0.5 text-slate-400">
                ভিডিও, অডিও ও চ্যাট সরাসরি P2P (WebRTC) দিয়ে যায়—সার্ভারে কিছুই সেভ হয় না।
              </p>
            </div>
          </div>

          <div className="flex gap-3 rounded-2xl border border-white/8 bg-white/[0.025] p-3.5">
            <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <p className="font-semibold text-white">Minimal Abuse Data (14 Days)</p>
              <p className="mt-0.5 text-slate-400">
                শুধু স্প্যাম ঠেকাতে IP-এর HMAC হ্যাশ ও রিপোর্ট সংখ্যা রাখা হয়, ১৪ দিন পর অটো-ডিলিট হয়।
              </p>
            </div>
          </div>

          <div className="flex gap-3 rounded-2xl border border-white/8 bg-white/[0.025] p-3.5">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>
              <p className="font-semibold text-white">18+ &amp; Auto-Ban</p>
              <p className="mt-0.5 text-slate-400">
                নগ্নতা, হয়রানি বা স্ক্রিন রেকর্ড নিষিদ্ধ। ৩ জন ভিন্ন ব্যবহারকারী রিপোর্ট করলে অটো-ব্যান হয়।
              </p>
            </div>
          </div>

          <div className="flex gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-950/25 p-3.5">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <p className="font-semibold text-emerald-300">Abuse Contact</p>
              <a
                href="mailto:safety@hothat.bd"
                className="text-emerald-200 underline underline-offset-2"
              >
                safety@hothat.bd
              </a>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 active:scale-[0.99]"
        >
          Got It
        </button>
      </div>
    </div>
  );
}
