import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, ChevronDown, ScanBarcode, Store } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { formatGoogleSignInError } from '../lib/externalScanner';
import { LiveDemoRegister } from './LiveDemoRegister';
import { PWAInstallButton } from './PWAInstallButton';

interface LandingPageProps {
  isAuthenticated?: boolean;
  onReturnToTerminal?: () => void;
  pendingCompanionMode?: boolean;
  pendingPairCode?: string;
}

const PRICING_TIERS = [
  {
    audience: 'For Solo Pop-Ups & Stalls',
    name: 'Starter Counter',
    monthly: 0,
    annual: 0,
    summary: 'Everything a single-register vendor or weekend studio needs to ring up sales cleanly.',
    limits: [
      'Up to 50 tracked SKUs',
      '1 active register device',
      '80mm thermal & digital receipts',
      'Daily shift open/close log',
    ],
    cta: 'Start Free',
    featured: false,
  },
  {
    audience: 'For Independent Boutiques',
    name: 'Boutique Pro',
    monthly: 29,
    annual: 23,
    summary: 'Full variant pricing, low-stock alerts, and live multi-device cloud sync across floor & back office.',
    limits: [
      'Unlimited SKUs & modifier groups',
      'Up to 4 synced register devices',
      'Real-time atomic stock deduction',
      'Hourly analytics & refund audit',
    ],
    cta: 'Launch Boutique Plan',
    featured: true,
  },
  {
    audience: 'For Multi-Counter Shops',
    name: 'Atelier Flagship',
    monthly: 79,
    annual: 63,
    summary: 'Built for high-volume retail floors running concurrent registers, gift wrapping desks, and stock rooms.',
    limits: [
      'Unlimited SKUs & custom CSV exports',
      'Unlimited synced tablets & laptops',
      'Multi-drawer shift reconciliation',
      'Priority onboarding & menu import',
    ],
    cta: 'Launch Flagship Plan',
    featured: false,
  },
] as const;

const COMPARISON_ROWS = [
  { feature: 'Active SKUs', starter: 'Up to 50', boutique: 'Unlimited', flagship: 'Unlimited' },
  { feature: 'Synced Register Devices', starter: '1 device', boutique: 'Up to 4', flagship: 'Unlimited' },
  { feature: 'Modifiers & Gift Notes', starter: '2 groups / item', boutique: '8 groups / item', flagship: '8 groups / item' },
  { feature: 'Atomic Checkout & Refunds', starter: 'Included', boutique: 'Included', flagship: 'Included' },
  { feature: 'Cash Drawer Reconciliation', starter: 'Daily summary', boutique: 'Full variance log', flagship: 'Multi-drawer log' },
  { feature: 'Thermal & Digital Receipts', starter: '80mm + .txt', boutique: '80mm + custom footer', flagship: 'Custom branded' },
] as const;

const TESTIMONIALS = [
  {
    quote:
      'Before Counterline, our Saturday floor staff had to call the stockroom twice an hour to check medium linen shirts. Now stock drops the second a card clears, and closing out our register takes four minutes instead of twenty-five.',
    name: 'Hannah Lindqvist',
    role: 'Owner, Kestrel Home & Linen',
    location: 'Portland, OR',
    outcome: '-84% shift closing time · Zero oversold SKUs in Q4',
  },
  {
    quote:
      'Most POS tablets blast bright white screens across our dark apothecary counter. Counterline fits right into our store lighting, handles custom gift-box pricing cleanly, and works on the laptops we already own.',
    name: 'Marcus Thorne',
    role: 'Co-Founder, Mercer Apothecary',
    location: 'Brooklyn, NY',
    outcome: '14-minute setup · 3 registers synced across 2 floors',
  },
] as const;

const FAQ_ITEMS = [
  {
    q: 'Do I need to buy proprietary tablets or card-reader hardware?',
    a: 'No. Counterline runs directly in Chrome, Safari, or Edge on any iPad, Android tablet, Chromebook, or desktop monitor you already own. Any standard USB or Bluetooth 80mm thermal receipt printer works immediately through browser print.',
  },
  {
    q: 'How does multi-device inventory sync prevent overselling?',
    a: 'Every checkout runs inside an atomic Firestore transaction. Before an order confirms, Counterline verifies live on-hand inventory in the cloud and deducts quantities across all connected devices in one step.',
  },
  {
    q: 'Can I offer product variants, custom tailoring, or gift wrap fees?',
    a: 'Yes. Each SKU supports up to 8 modifier groups (such as Size, Finish, Monogramming, or Gift Wrap) with optional price adjustments, plus free-text line-item notes that print directly on the receipt.',
  },
  {
    q: 'How do discounts, tax-exempt sales, and tipping work?',
    a: 'Cashiers can apply percentage or fixed-amount ticket discounts, toggle tax-exempt status on wholesale or non-profit purchases, and select preset or custom tip percentages before charging Card, Cash, or Split tender.',
  },
  {
    q: 'Who owns my store catalog and sales history?',
    a: 'You do. Your catalog, orders, and shift logs live in your authenticated Firebase workspace protected by user-scoped security rules. Sign in with Google from any counter device to access or export your data.',
  },
] as const;

export function LandingPage({
  isAuthenticated = false,
  onReturnToTerminal,
  pendingCompanionMode = false,
  pendingPairCode = '',
}: LandingPageProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [heroImageFailed, setHeroImageFailed] = useState(false);
  const [annualBilling, setAnnualBilling] = useState(true);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const isPhonePairingPending = !isAuthenticated && (pendingCompanionMode || Boolean(pendingPairCode));

  const handleLaunchPos = async () => {
    if (isAuthenticated && onReturnToTerminal) {
      onReturnToTerminal();
      return;
    }
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(formatGoogleSignInError(err));
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#090B0E] text-[#F1F5F9] flex flex-col">
      <div className="glass-ambient-canvas" aria-hidden="true" />
      {/* Strict 3-Zone Top Navigation Contract */}
      <header className="sticky top-0 z-40 h-16 px-6 lg:px-10 glass-header border-b flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#top"
          className="font-display text-lg font-bold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0"
        >
          Counterline
        </a>

        {/* Zone 2: 4 concise single-line nav links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#94A3B8]">
          <a href="#features" className="hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0">
            Features
          </a>
          <a href="#demo" className="hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0">
            Live Demo
          </a>
          <a href="#pricing" className="hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0">
            Pricing
          </a>
          <a href="#stories" className="hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0">
            Stories &amp; FAQ
          </a>
        </nav>

        {/* Zone 3: 1 Primary CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleLaunchPos}
            disabled={signingIn}
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {signingIn ? 'Connecting...' : isAuthenticated ? 'Open Terminal' : 'Launch POS'}
          </button>
        </div>
      </header>

      {authError && (
        <div className="relative z-10 mx-auto max-w-6xl w-full px-6 pt-4">
          <div
            role="alert"
            data-testid="landing-auth-error"
            className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200 leading-relaxed"
          >
            {authError}
          </div>
        </div>
      )}

      {isPhonePairingPending && (
        <div className="relative z-10 mx-auto max-w-6xl w-full px-6 pt-5">
          <div
            data-testid="phone-pairing-signin-banner"
            className="p-4 sm:p-5 rounded-xl glass-elevated border border-amber-500/45 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-400 shrink-0">
                <ScanBarcode className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-[#F1F5F9]">
                    Phone Camera Pairing Ready
                  </p>
                  {pendingPairCode && (
                    <span className="font-mono text-xs font-bold tracking-[0.18em] text-amber-400">
                      Code {pendingPairCode}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  Sign in with the same Google account as your workstation (or an invited store staff account) to pair your camera scanner.
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="phone-pairing-signin-btn"
              onClick={handleLaunchPos}
              disabled={signingIn}
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{signingIn ? 'Signing in...' : 'Sign In with Google to Pair'}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      )}

      {/* Hero Section */}
      <section id="top" className="relative z-10 max-w-6xl w-full mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20 space-y-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between space-y-8 py-2">
            <div className="space-y-5">
              <p className="text-xs font-mono text-amber-400 tracking-wide">
                Retail &amp; Boutique Point of Sale
              </p>
              <h1 className="text-[clamp(2.25rem,4vw,3.5rem)] font-bold tracking-tight leading-[1.08] text-[#F1F5F9]">
                The counter terminal built for dim-lit boutiques.
              </h1>
              <p className="text-base text-[#94A3B8] leading-relaxed max-w-xl">
                Ring up items with variant modifiers, deduct inventory atomically across every tablet, print 80mm thermal receipts, and reconcile shift drawers—straight from your browser.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleLaunchPos}
                disabled={signingIn}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>{signingIn ? 'Signing in...' : isAuthenticated ? 'Return to Register' : 'Launch Your POS'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
              <a
                href="#demo"
                className="px-4 py-3 rounded-lg glass-surface border text-sm font-medium text-[#CBD5E1] hover:border-white/25 hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0"
              >
                Try Live Register
              </a>
              <PWAInstallButton />
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[280px] rounded-xl overflow-hidden glass-panel border">
              {!heroImageFailed ? (
                <img
                  src="/src/assets/images/hero_boutique_counter_1796546281395.jpg"
                  alt="Boutique retail counter operating Counterline POS on a dark slate desk"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImageFailed(true)}
                  className="w-full h-full lg:h-full object-cover"
                />
              ) : (
                <div className="w-full h-full min-h-[280px] flex flex-col justify-between p-8 glass-inset">
                  <Store className="w-8 h-8 text-amber-400" />
                  <div>
                    <p className="text-lg font-semibold text-[#F1F5F9]">Counterline Retail Terminal</p>
                    <p className="text-xs text-[#94A3B8] mt-1">
                      Browser-native register with real-time stock and shift tracking.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Operational Benchmark Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 glass-panel border rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-white/10">
          <div className="p-5 space-y-1">
            <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9]">0 sec</p>
            <p className="text-xs text-[#94A3B8]">Proprietary hardware lock-in</p>
          </div>
          <div className="p-5 space-y-1">
            <p className="text-2xl font-mono font-semibold tabular-nums text-terracotta-400">80mm + .txt</p>
            <p className="text-xs text-[#94A3B8]">Thermal print &amp; digital receipts</p>
          </div>
          <div className="p-5 space-y-1">
            <p className="text-2xl font-mono font-semibold tabular-nums text-sage-400">100%</p>
            <p className="text-xs text-[#94A3B8]">Atomic stock &amp; shift sync</p>
          </div>
          <div className="p-5 space-y-1">
            <p className="text-2xl font-mono font-semibold tabular-nums text-amber-400">Under 5 min</p>
            <p className="text-xs text-[#94A3B8]">Catalog seed to first checkout</p>
          </div>
        </div>
      </section>

      {/* Asymmetric Capabilities Bento */}
      <section id="features" className="relative z-10 max-w-6xl w-full mx-auto px-6 py-16 border-t border-white/10 space-y-10">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-mono text-amber-400">Counter Architecture</p>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F1F5F9]">
            Built for physical retail speed without clutter.
          </h2>
          <p className="text-sm text-[#94A3B8] leading-relaxed">
            Every workflow stays within two taps on a glare-free dark canvas tuned for boutique lighting.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <article className="md:col-span-2 p-7 rounded-xl glass-panel border flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-mono text-amber-400">01. Hardware-Free Checkout &amp; Modifiers</p>
              <h3 className="text-xl font-semibold text-[#F1F5F9]">
                One browser register for SKUs, sizing, and gift notes.
              </h3>
              <p className="text-sm text-[#94A3B8] leading-relaxed max-w-2xl">
                Scan or type a SKU and press Enter to add immediately, or open structured variant selectors for size, finish, sleeve hemming, and gift wrap add-ons. Apply percentage or dollar discounts, toggle tax-exempt status, and accept Card, Cash with automatic change due, or Split tender.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] pt-4 border-t border-white/10">
              <span>Instant SKU entry</span>
              <span aria-hidden="true">·</span>
              <span>Integer-cent tax math</span>
              <span aria-hidden="true">·</span>
              <span>Split cash + card tender</span>
            </div>
          </article>

          <article className="md:col-span-1 p-7 rounded-xl glass-panel border flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-mono text-sage-400">02. Atomic Inventory</p>
              <h3 className="text-xl font-semibold text-[#F1F5F9]">
                Zero overselling across devices.
              </h3>
              <p className="text-sm text-[#94A3B8] leading-relaxed">
                Every sale verifies live stock and decrements quantities inside one database transaction, while refunds automatically restore units back to shelf counts.
              </p>
            </div>
            <div className="text-xs text-sage-400 font-mono pt-4 border-t border-white/10">
              Low-stock alerts per SKU threshold
            </div>
          </article>

          <article className="md:col-span-1 p-7 rounded-xl glass-panel border flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-mono text-terracotta-400">03. Thermal &amp; Digital Receipts</p>
              <h3 className="text-xl font-semibold text-[#F1F5F9]">
                Print 80mm paper or copy digital slips.
              </h3>
              <p className="text-sm text-[#94A3B8] leading-relaxed">
                Dedicated print styling renders crisp white 80mm thermal receipts from any browser, alongside one-click digital receipt copy and downloadable text logs.
              </p>
            </div>
            <div className="text-xs text-terracotta-300 font-mono pt-4 border-t border-white/10">
              Custom store address &amp; return footer
            </div>
          </article>

          <article className="md:col-span-2 p-7 rounded-xl glass-panel border flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-mono text-amber-400">04. Shift Reconciliation &amp; Daily Analytics</p>
              <h3 className="text-xl font-semibold text-[#F1F5F9]">
                Close out the drawer with exact over/short variance.
              </h3>
              <p className="text-sm text-[#94A3B8] leading-relaxed max-w-2xl">
                Open each shift with your starting drawer float, track cash versus card tender in real time, and verify counted cash at closing. Inspect hourly revenue distribution, average basket size, and top-moving SKUs without exporting spreadsheets.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] pt-4 border-t border-white/10">
              <span>Opening float tracking</span>
              <span aria-hidden="true">·</span>
              <span>Hourly sales histogram</span>
              <span aria-hidden="true">·</span>
              <span>Immutable audit ledger</span>
            </div>
          </article>
        </div>
      </section>

      {/* Interactive Live Register Sandbox */}
      <section id="demo" className="relative z-10 max-w-6xl w-full mx-auto px-6 py-16 border-t border-white/10 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-mono text-sage-400">Live Register Preview</p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F1F5F9]">
              Ring up a sample boutique order right here.
            </h2>
            <p className="text-sm text-[#94A3B8]">
              Test modifiers, discounts, tips, and thermal receipt output before signing in.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLaunchPos}
            disabled={signingIn}
            className="px-4 py-2.5 rounded-lg glass-surface border hover:border-amber-500/60 text-xs font-semibold text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Open Full POS With Your Catalog
          </button>
        </div>

        <LiveDemoRegister />
      </section>

      {/* Pricing Plans & Comparison Matrix */}
      <section id="pricing" className="relative z-10 max-w-6xl w-full mx-auto px-6 py-16 border-t border-white/10 space-y-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-mono text-terracotta-400">Transparent Pricing</p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F1F5F9]">
              Predictable software pricing with zero per-item markups.
            </h2>
          </div>

          {/* Billing Toggle inside Pricing Toolbar */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg glass-surface border self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setAnnualBilling(false)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                !annualBilling ? 'bg-white/15 text-amber-400' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setAnnualBilling(true)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                annualBilling ? 'bg-white/15 text-amber-400' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Annual (Save 20%)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {PRICING_TIERS.map((tier) => {
            const price = annualBilling ? tier.annual : tier.monthly;
            return (
              <div
                key={tier.name}
                className={`p-7 rounded-xl glass-panel border flex flex-col justify-between space-y-6 ${
                  tier.featured ? 'border-amber-500/60' : ''
                }`}
              >
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-xs text-[#94A3B8]">{tier.audience}</p>
                    <h3 className="text-lg font-semibold text-[#F1F5F9]">{tier.name}</h3>
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-mono font-semibold tabular-nums text-[#F1F5F9]">
                      ${price}
                    </span>
                    <span className="text-xs text-[#64748B]">
                      {price === 0 ? 'free forever' : '/ month'}
                    </span>
                  </div>

                  <p className="text-xs text-[#94A3B8] leading-relaxed">{tier.summary}</p>

                  <ul className="space-y-2 pt-3 border-t border-white/10 text-xs text-[#CBD5E1]">
                    {tier.limits.map((line) => (
                      <li key={line} className="flex items-center justify-between gap-2">
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={handleLaunchPos}
                  disabled={signingIn}
                  className={`w-full py-2.5 px-4 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    tier.featured
                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      : 'glass-surface border hover:border-amber-500/60 text-[#F1F5F9]'
                  }`}
                >
                  {tier.cta}
                </button>
              </div>
            );
          })}
        </div>

        {/* Concrete Plan Comparison Matrix */}
        <div className="glass-panel border rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/10 glass-inset text-[#94A3B8]">
                  <th className="py-3 px-5 font-medium">Capability &amp; Limit</th>
                  <th className="py-3 px-5 font-medium text-right">Starter Counter</th>
                  <th className="py-3 px-5 font-medium text-right text-amber-400">Boutique Pro</th>
                  <th className="py-3 px-5 font-medium text-right">Atelier Flagship</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <td className="py-3 px-5 font-medium text-[#F1F5F9]">{row.feature}</td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-[#94A3B8]">
                      {row.starter}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-[#F1F5F9]">
                      {row.boutique}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-[#94A3B8]">
                      {row.flagship}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Boutique Stories & FAQ */}
      <section id="stories" className="relative z-10 max-w-6xl w-full mx-auto px-6 py-16 border-t border-white/10 space-y-16">
        <div className="space-y-8">
          <div className="space-y-2">
            <p className="text-xs font-mono text-sage-400">Merchant Outcomes</p>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F1F5F9]">
              Trusted at independent retail counters.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {TESTIMONIALS.map((story, idx) => (
              <blockquote
                key={story.name}
                className="p-7 rounded-xl glass-panel border flex flex-col justify-between space-y-6"
              >
                <p className="text-sm text-[#CBD5E1] leading-relaxed">“{story.quote}”</p>
                <footer className="pt-4 border-t border-white/10 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#F1F5F9]">{story.name}</span>
                    <span
                      className={`text-xs font-mono ${
                        idx % 2 === 0 ? 'text-sage-400' : 'text-terracotta-300'
                      }`}
                    >
                      {story.outcome}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B]">
                    {story.role} · {story.location}
                  </p>
                </footer>
              </blockquote>
            ))}
          </div>
        </div>

        {/* FAQ Accordion */}
        <div id="faq" className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-6 border-t border-white/10">
          <div className="lg:col-span-4 space-y-2">
            <p className="text-xs font-mono text-terracotta-400">Common Questions</p>
            <h2 className="text-2xl font-semibold tracking-tight text-[#F1F5F9]">
              Details before you open your drawer.
            </h2>
            <p className="text-sm text-[#94A3B8]">
              Everything you need to know about hardware, inventory locking, and receipts.
            </p>
          </div>

          <div className="lg:col-span-8 divide-y divide-white/10 glass-panel border rounded-xl">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaqIdx === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                  >
                    <span className="text-sm font-medium text-[#F1F5F9]">{item.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 text-[#94A3B8] shrink-0 transition-transform duration-150 ${
                        isOpen ? 'rotate-180 text-amber-400' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-6 pb-5 text-sm text-[#94A3B8] leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="relative z-10 mt-auto border-t glass-header">
        <div className="max-w-6xl w-full mx-auto px-6 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-1">
            <p className="font-display text-base font-bold text-[#F1F5F9]">Counterline</p>
            <p className="text-xs text-[#64748B]">
              Dark-mode Point of Sale for independent retail shops and boutiques.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-[#94A3B8]">
            <a href="#features" className="hover:text-[#F1F5F9] whitespace-nowrap">Features</a>
            <a href="#demo" className="hover:text-[#F1F5F9] whitespace-nowrap">Live Demo</a>
            <a href="#pricing" className="hover:text-[#F1F5F9] whitespace-nowrap">Pricing</a>
            <a href="#faq" className="hover:text-[#F1F5F9] whitespace-nowrap">FAQ</a>
            <button
              type="button"
              onClick={handleLaunchPos}
              disabled={signingIn}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {isAuthenticated ? 'Open Terminal' : 'Launch POS'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
