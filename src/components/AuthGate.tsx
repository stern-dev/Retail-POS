import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#090B0E] text-[#F1F5F9] flex items-center justify-center p-6">
      <div className="glass-ambient-canvas" aria-hidden="true" />
      <div className="relative z-10 w-full max-w-md glass-panel border rounded-xl p-8 space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-mono text-amber-400 tracking-wide">Counterline Retail Terminal</p>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F1F5F9]">
            Sign in to your counter
          </h1>
          <p className="text-sm text-[#94A3B8] leading-relaxed">
            Sync your boutique catalog, live inventory counts, open register shifts, and sales history across every device.
          </p>
        </div>

        <div className="border-t border-white/10 pt-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>{loading ? 'Connecting...' : 'Continue with Google'}</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>

          <div className="flex items-center gap-2 text-xs text-[#64748B] pt-1">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>Authenticated cloud storage via Firebase</span>
          </div>
        </div>
      </div>
    </div>
  );
}
