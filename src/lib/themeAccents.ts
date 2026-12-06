export type AccentTone = 'amber' | 'sage' | 'terracotta';

export interface AccentStyleSet {
  tone: AccentTone;
  text: string;
  textSoft: string;
  bgSolid: string;
  bgSolidText: string;
  bgHoverSolid: string;
  bgTint: string;
  border: string;
  hoverBorder: string;
  activeTab: string;
  inactiveDot: string;
  visualGradient: string;
  iconMuted: string;
  barFill: string;
  barHoverFill: string;
}

export const ACCENT_STYLES: Record<AccentTone, AccentStyleSet> = {
  amber: {
    tone: 'amber',
    text: 'text-amber-400',
    textSoft: 'text-amber-300',
    bgSolid: 'bg-amber-500',
    bgSolidText: 'bg-amber-500 text-slate-950',
    bgHoverSolid: 'hover:bg-amber-400',
    bgTint: 'bg-amber-500/15',
    border: 'border-amber-500/50',
    hoverBorder: 'hover:border-amber-500/60',
    activeTab: 'bg-[#242936] text-amber-400',
    inactiveDot: 'bg-amber-400/70',
    visualGradient: 'from-[#1B1712] via-[#13161D] to-[#0D1016]',
    iconMuted: 'text-amber-400/80',
    barFill: 'bg-amber-500',
    barHoverFill: 'group-hover:bg-amber-400',
  },
  sage: {
    tone: 'sage',
    text: 'text-sage-400',
    textSoft: 'text-sage-300',
    bgSolid: 'bg-sage-500',
    bgSolidText: 'bg-sage-500 text-slate-950',
    bgHoverSolid: 'hover:bg-sage-400',
    bgTint: 'bg-sage-500/15',
    border: 'border-sage-500/50',
    hoverBorder: 'hover:border-sage-500/60',
    activeTab: 'bg-[#242936] text-sage-300',
    inactiveDot: 'bg-sage-400/75',
    visualGradient: 'from-[#121B15] via-[#12161D] to-[#0D1016]',
    iconMuted: 'text-sage-400/85',
    barFill: 'bg-sage-500',
    barHoverFill: 'group-hover:bg-sage-400',
  },
  terracotta: {
    tone: 'terracotta',
    text: 'text-terracotta-400',
    textSoft: 'text-terracotta-300',
    bgSolid: 'bg-terracotta-500',
    bgSolidText: 'bg-terracotta-500 text-slate-950',
    bgHoverSolid: 'hover:bg-terracotta-400',
    bgTint: 'bg-terracotta-500/15',
    border: 'border-terracotta-500/50',
    hoverBorder: 'hover:border-terracotta-500/60',
    activeTab: 'bg-[#242936] text-terracotta-300',
    inactiveDot: 'bg-terracotta-400/75',
    visualGradient: 'from-[#1D1513] via-[#13161D] to-[#0D1016]',
    iconMuted: 'text-terracotta-400/85',
    barFill: 'bg-terracotta-500',
    barHoverFill: 'group-hover:bg-terracotta-400',
  },
};

const KNOWN_CATEGORY_TONES: Record<string, AccentTone> = {
  all: 'amber',
  apparel: 'amber',
  clothing: 'amber',
  candles: 'amber',
  apothecary: 'sage',
  wellness: 'sage',
  skincare: 'sage',
  botanicals: 'sage',
  services: 'sage',
  service: 'sage',
  home: 'terracotta',
  ceramics: 'terracotta',
  accessories: 'terracotta',
  stationery: 'terracotta',
  leather: 'terracotta',
};

const TONE_CYCLE: AccentTone[] = ['amber', 'sage', 'terracotta'];

export function getCategoryAccent(category: string): AccentTone {
  const normalized = category.trim().toLowerCase();
  if (!normalized || normalized === 'all') return 'amber';
  if (KNOWN_CATEGORY_TONES[normalized]) {
    return KNOWN_CATEGORY_TONES[normalized];
  }

  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return TONE_CYCLE[hash % TONE_CYCLE.length];
}

export function getCategoryAccentStyle(category: string): AccentStyleSet {
  return ACCENT_STYLES[getCategoryAccent(category)];
}
