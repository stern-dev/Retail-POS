import { CartItem, Product } from '../types/pos';

const VOICE_MUTE_KEY = 'counterline_voice_tts_muted_v1';

export function loadVoiceReadbackMuted(): boolean {
  try {
    return window.localStorage.getItem(VOICE_MUTE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveVoiceReadbackMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(VOICE_MUTE_KEY, muted ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function speakVoiceConfirmation(
  text: string,
  onSpeakingChange?: (speaking: boolean) => void,
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }
  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = 1.06;
    utterance.pitch = 1.0;

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      onSpeakingChange?.(false);
    };

    const safetyTimer = window.setTimeout(finish, 4500);

    utterance.onstart = () => {
      onSpeakingChange?.(true);
    };
    utterance.onend = () => {
      window.clearTimeout(safetyTimer);
      window.setTimeout(finish, 260);
    };
    utterance.onerror = () => {
      window.clearTimeout(safetyTimer);
      finish();
    };

    onSpeakingChange?.(true);
    synth.speak(utterance);
  } catch {
    onSpeakingChange?.(false);
  }
}

export type ParsedVoiceIntent =
  | { type: 'add_item'; product: Product; qty: number }
  | { type: 'remove_item'; item: CartItem; qty: number }
  | { type: 'void_last' }
  | { type: 'clear_ticket' }
  | { type: 'set_discount_percent'; percent: number }
  | { type: 'set_discount_fixed_cents'; cents: number }
  | { type: 'clear_discount' }
  | { type: 'set_tip_percent'; percent: number }
  | { type: 'set_custom_tip_cents'; cents: number }
  | { type: 'set_tax_exempt'; exempt: boolean }
  | { type: 'checkout' }
  | { type: 'stop_voice' }
  | { type: 'not_found'; query: string }
  | { type: 'not_in_cart'; query: string }
  | { type: 'unrecognized'; transcript: string };

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  single: 1,
  two: 2,
  couple: 2,
  pair: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  dozen: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

function parseQtyToken(token: string): number | null {
  const lower = token.toLowerCase();
  if (lower in NUMBER_WORDS) {
    return NUMBER_WORDS[lower];
  }
  if (/^\d{1,2}$/.test(lower)) {
    const n = Number.parseInt(lower, 10);
    if (n >= 1 && n <= 50) return n;
  }
  return null;
}

function stemWord(word: string): string {
  const w = word.toLowerCase().trim();
  if (w === 'scarves') return 'scarf';
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('es') && w.length > 4 && /(sh|ch|x|z|s)es$/.test(w)) {
    return w.slice(0, -2);
  }
  if (w.endsWith('s') && w.length > 3 && !w.endsWith('ss')) {
    return w.slice(0, -1);
  }
  return w;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map(stemWord)
    .filter((w) => w.length > 0 && w !== 'the' && w !== 'of' && w !== 'and' && w !== 'item');
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j += 1) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i += 1) {
      const temp = dp[i];
      if (a[i - 1] === b[j - 1]) {
        dp[i] = prev;
      } else {
        dp[i] = 1 + Math.min(prev, dp[i], dp[i - 1]);
      }
      prev = temp;
    }
  }
  return dp[a.length];
}

function scoreMatch(queryTokens: string[], rawQuery: string, targetName: string, sku: string, category?: string): number {
  if (queryTokens.length === 0) return 0;
  const normTarget = targetName.toLowerCase();
  const normQuery = rawQuery.toLowerCase().trim();
  if (normTarget === normQuery) return 120;
  if (sku.toLowerCase() === normQuery) return 110;

  let score = 0;
  if (normQuery.length >= 3 && normTarget.includes(normQuery)) {
    score += 45;
  }

  const nameTokens = tokenize(targetName);
  const catTokens = category ? tokenize(category) : [];
  const allTargetTokens = [...nameTokens, ...catTokens];

  let matchedCount = 0;
  for (const qt of queryTokens) {
    let bestTokenScore = 0;
    for (const nt of nameTokens) {
      if (nt === qt) {
        bestTokenScore = Math.max(bestTokenScore, 30);
      } else if (qt.length >= 3 && (nt.startsWith(qt) || qt.startsWith(nt))) {
        bestTokenScore = Math.max(bestTokenScore, 20);
      } else if (qt.length >= 4 && nt.length >= 4 && editDistance(qt, nt) <= 1) {
        bestTokenScore = Math.max(bestTokenScore, 14);
      }
    }
    if (bestTokenScore === 0) {
      for (const ct of allTargetTokens) {
        if (ct === qt) {
          bestTokenScore = Math.max(bestTokenScore, 14);
        }
      }
    }
    if (bestTokenScore > 0) {
      matchedCount += 1;
      score += bestTokenScore;
    }
  }

  if (matchedCount === 0) return 0;
  if (matchedCount === queryTokens.length) {
    score += 18;
  }
  return score;
}

function extractLeadingQtyAndSubject(phrase: string): { qty: number; subject: string } {
  const words = phrase.trim().split(/\s+/);
  if (words.length >= 2) {
    const maybeQty = parseQtyToken(words[0]);
    if (maybeQty !== null) {
      return {
        qty: maybeQty,
        subject: words.slice(1).join(' ').trim(),
      };
    }
  }
  return { qty: 1, subject: phrase.trim() };
}

export function parseVoiceCommand(
  transcript: string,
  activeProducts: Product[],
  cart: CartItem[],
): ParsedVoiceIntent {
  const raw = transcript.trim();
  const clean = raw
    .toLowerCase()
    .replace(/[.,!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) {
    return { type: 'unrecognized', transcript: raw };
  }

  if (/^(stop listening|pause listening|turn off voice|voice off|stop voice|stop commands)$/.test(clean)) {
    return { type: 'stop_voice' };
  }

  if (/^(open checkout|checkout|check out|charge|charge ticket|pay now|complete order|ring up total)$/.test(clean)) {
    return { type: 'checkout' };
  }

  if (/^(clear ticket|clear cart|empty ticket|empty cart|start over|cancel ticket|void ticket|void all)$/.test(clean)) {
    return { type: 'clear_ticket' };
  }

  if (/^(void last( item)?|remove last( item)?|undo( last( item)?)?|delete last( item)?|cancel last( item)?)$/.test(clean)) {
    return { type: 'void_last' };
  }

  if (/^(tax exempt|make tax exempt|apply tax exempt|remove tax|no tax)$/.test(clean)) {
    return { type: 'set_tax_exempt', exempt: true };
  }

  if (/^(apply tax|restore tax|charge tax|enable tax)$/.test(clean)) {
    return { type: 'set_tax_exempt', exempt: false };
  }

  // Tip commands
  if (/^(no tip|zero tip|remove tip|clear tip)$/.test(clean)) {
    return { type: 'set_tip_percent', percent: 0 };
  }
  const tipPctMatch =
    clean.match(/^(?:add |apply |set )?(\d{1,2}) ?(?:%|percent) tip$/) ||
    clean.match(/^(?:add |apply |set )?tip (?:of )?(\d{1,2}) ?(?:%|percent)$/);
  if (tipPctMatch) {
    const pct = Math.min(50, Math.max(0, Number.parseInt(tipPctMatch[1], 10)));
    return { type: 'set_tip_percent', percent: pct };
  }

  const tipDollarMatch =
    clean.match(/^(?:add |apply |set )?(?:\$)?(\d+(?:\.\d{1,2})?) ?(?:dollars?|bucks?)? tip$/) ||
    clean.match(/^(?:add |apply |set )?tip (?:of )?(?:\$)?(\d+(?:\.\d{1,2})?)(?: dollars?| bucks?)?$/);
  if (tipDollarMatch) {
    const cents = Math.round(Number.parseFloat(tipDollarMatch[1]) * 100);
    if (Number.isFinite(cents) && cents >= 0) {
      return { type: 'set_custom_tip_cents', cents };
    }
  }

  // Discount commands
  if (/^(remove discount|clear discount|no discount|cancel discount)$/.test(clean)) {
    return { type: 'clear_discount' };
  }

  const discPctMatch =
    clean.match(/^(?:apply |add |give |set )?(?:a )?(\d{1,2}(?:\.\d+)?) ?(?:%|percent)(?: off| discount)?$/) ||
    clean.match(/^(?:apply |add |give |set )?discount (?:of )?(\d{1,2}(?:\.\d+)?) ?(?:%|percent)$/);
  if (discPctMatch) {
    const pct = Math.min(100, Math.max(0, Number.parseFloat(discPctMatch[1])));
    return { type: 'set_discount_percent', percent: pct };
  }

  const discDollarMatch =
    clean.match(/^(?:apply |add |give |set )?(?:a )?(?:\$)?(\d+(?:\.\d{1,2})?) ?(?:dollars?|bucks?)(?: off| discount)$/) ||
    clean.match(/^(?:apply |add |give |set )?discount (?:of )?(?:\$)?(\d+(?:\.\d{1,2})?)(?: dollars?| bucks?)?$/);
  if (discDollarMatch) {
    const cents = Math.round(Number.parseFloat(discDollarMatch[1]) * 100);
    if (Number.isFinite(cents) && cents > 0) {
      return { type: 'set_discount_fixed_cents', cents };
    }
  }

  // Remove specific item from cart
  const removePrefix = clean.match(/^(?:remove|void|delete|take off|subtract)\s+(.+)$/);
  if (removePrefix) {
    const { qty, subject } = extractLeadingQtyAndSubject(removePrefix[1]);
    const qTokens = tokenize(subject);
    let bestItem: CartItem | null = null;
    let bestScore = 0;

    for (const item of cart) {
      const s = scoreMatch(qTokens, subject, item.name, item.sku);
      if (s > bestScore) {
        bestScore = s;
        bestItem = item;
      }
    }

    if (bestItem && bestScore >= 18) {
      return { type: 'remove_item', item: bestItem, qty };
    }
    return { type: 'not_in_cart', query: subject };
  }

  // Add item to cart
  const addStripped = clean.replace(/^(?:add|ring up|plus|get|give me|i need|put)\s+/, '');
  const { qty, subject } = extractLeadingQtyAndSubject(addStripped);
  const queryTokens = tokenize(subject);

  if (queryTokens.length === 0) {
    return { type: 'unrecognized', transcript: raw };
  }

  let bestProduct: Product | null = null;
  let bestScore = 0;

  for (const product of activeProducts) {
    const s = scoreMatch(queryTokens, subject, product.name, product.sku, product.category);
    if (s > bestScore) {
      bestScore = s;
      bestProduct = product;
    }
  }

  if (bestProduct && bestScore >= 18) {
    return { type: 'add_item', product: bestProduct, qty };
  }

  return { type: 'not_found', query: subject };
}
