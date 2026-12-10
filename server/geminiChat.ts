import { ThinkingLevel } from '@google/genai';
import type { Content } from '@google/genai';
import {
  CHAT_MODEL_CHOICES,
  MAX_CHAT_HISTORY_MESSAGES,
  MAX_CHAT_MESSAGE_CHARS,
  buildSystemInstructionForRole,
  normalizeAssistantRole,
  normalizeChatSpeed,
  sanitizeProductsForAuthority,
} from '../src/lib/storeChat.ts';
import type {
  AssistantRoleId,
  CashierShiftSnapshot,
  ChatResponseSpeed,
  ManagerAnalyticsSnapshot,
  RoleScopedStoreContext,
} from '../src/lib/storeChat.ts';
import type { StoreRole } from '../src/types/pos.ts';
import { fetchFirestoreCollectionDocs } from './firebaseAuth.ts';
import { DocumentApiError, getGeminiClient, mapGeminiError } from './geminiDocuments.ts';

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function extractModifierGroupNames(rawGroups: unknown): string[] {
  if (!Array.isArray(rawGroups)) return [];
  const names: string[] = [];
  for (const grp of rawGroups) {
    if (grp && typeof grp === 'object' && typeof (grp as { name?: unknown }).name === 'string') {
      const clean = ((grp as { name: string }).name).trim();
      if (clean) names.push(clean);
    }
  }
  return names;
}

export async function loadRoleScopedStoreContext(params: {
  storeId: string;
  authority: StoreRole;
  storeData: Record<string, unknown>;
  idToken: string;
}): Promise<RoleScopedStoreContext> {
  const { storeId, authority, storeData, idToken } = params;
  const isElevated = authority === 'owner' || authority === 'manager';

  const safeStoreId = encodeURIComponent(storeId.trim());
  const [productDocs, shiftDocs] = await Promise.all([
    fetchFirestoreCollectionDocs({
      collectionPath: `stores/${safeStoreId}/products`,
      idToken,
      pageSize: 200,
    }),
    fetchFirestoreCollectionDocs({
      collectionPath: `stores/${safeStoreId}/shifts`,
      idToken,
      pageSize: 20,
    }),
  ]);

  const rawProducts = productDocs.map(({ id, data }) => ({
    id,
    sku: asString(data.sku, 'SKU'),
    name: asString(data.name, 'Unnamed Product'),
    category: asString(data.category, 'General'),
    priceCents: asNumber(data.priceCents, 0),
    costCents: typeof data.costCents === 'number' ? data.costCents : null,
    defaultSupplierName: asString(data.defaultSupplierName),
    stockQty: asNumber(data.stockQty, 0),
    lowStockThreshold: asNumber(data.lowStockThreshold, 5),
    trackInventory: data.trackInventory !== false,
    active: data.active !== false,
    modifierGroupNames: extractModifierGroupNames(data.modifierGroups),
  }));

  const products = sanitizeProductsForAuthority(rawProducts, authority);

  const openShiftDoc = shiftDocs.find(({ data }) => data.status === 'open');
  const activeShift: CashierShiftSnapshot | null = openShiftDoc
    ? {
        status: 'open',
        cashierName: asString(openShiftDoc.data.cashierName, 'Staff'),
        orderCount: asNumber(openShiftDoc.data.orderCount, 0),
      }
    : null;

  const loyaltyEnabled = storeData.loyaltyEnabled !== false;
  const loyaltyPointsPerUnit = asNumber(storeData.loyaltyPointsPerUnit, 1);
  const loyaltyRedeemBlock = asNumber(storeData.loyaltyRedeemPointsBlock, 100);
  const loyaltyRedeemCents = asNumber(storeData.loyaltyRedeemValueCents, 500);
  const currencySymbol = asString(storeData.currencySymbol, '$');
  const loyaltySummary = loyaltyEnabled
    ? `Loyalty enabled (${loyaltyPointsPerUnit} pt per unit; ${loyaltyRedeemBlock} pts = ${currencySymbol}${(loyaltyRedeemCents / 100).toFixed(2)} off)`
    : 'Loyalty disabled';

  let managerAnalytics: ManagerAnalyticsSnapshot | null = null;

  if (isElevated) {
    const [orderDocs, poDocs, supplierDocs, staffDocs] = await Promise.all([
      fetchFirestoreCollectionDocs({
        collectionPath: `stores/${safeStoreId}/orders`,
        idToken,
        pageSize: 100,
      }),
      fetchFirestoreCollectionDocs({
        collectionPath: `stores/${safeStoreId}/purchaseOrders`,
        idToken,
        pageSize: 60,
      }),
      fetchFirestoreCollectionDocs({
        collectionPath: `stores/${safeStoreId}/suppliers`,
        idToken,
        pageSize: 60,
      }),
      authority === 'owner'
        ? fetchFirestoreCollectionDocs({
            collectionPath: `stores/${safeStoreId}/staff`,
            idToken,
            pageSize: 50,
          })
        : Promise.resolve([]),
    ]);

    const productsById = new Map(rawProducts.map((p) => [p.id, p]));
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfTodayMs = startOfToday.getTime();

    let todayOrdersCount = 0;
    let todayNetSalesCents = 0;
    let todayRefundedCents = 0;
    let coveredSalesCents = 0;
    let estimatedCogsCents = 0;

    for (const { data } of orderDocs) {
      const status = asString(data.status, 'completed');
      const createdAtMs = typeof data.createdAt === 'number' ? data.createdAt : null;
      const subtotal = asNumber(data.subtotalCents, 0);
      const discount = asNumber(data.discountCents, 0);
      const refunded = asNumber(data.refundedCents, 0);
      const tip = asNumber(data.tipCents, 0);
      const total = asNumber(data.totalCents, 0);
      const origExTip = Math.max(0, total - tip);

      let netKept = Math.max(0, subtotal - discount);
      if (status === 'refunded') {
        netKept = 0;
      } else if (status === 'partially_refunded' && refunded > 0) {
        if (origExTip > 0 && refunded <= origExTip) {
          const keptRatio = (origExTip - refunded) / origExTip;
          netKept = Math.max(0, Math.round(subtotal * keptRatio) - Math.round(discount * keptRatio));
        } else {
          netKept = 0;
        }
      }

      if (createdAtMs !== null && createdAtMs >= startOfTodayMs) {
        if (status !== 'refunded') todayOrdersCount += 1;
        todayNetSalesCents += netKept;
        todayRefundedCents += refunded;
      }

      if (status === 'refunded') continue;

      const items = Array.isArray(data.items) ? data.items : [];
      let rawItemSum = 0;
      const keptItems: Array<{ productId: string; netQty: number; rawLineCents: number }> = [];
      for (const rawItem of items) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const itemRec = rawItem as Record<string, unknown>;
        const qty = asNumber(itemRec.qty, 0);
        const returned = asNumber(itemRec.returnedQty, 0);
        const netQty = Math.max(0, qty - returned);
        if (netQty <= 0) continue;
        const rawLineCents = Math.max(0, asNumber(itemRec.unitPriceCents, 0) * netQty);
        rawItemSum += rawLineCents;
        keptItems.push({
          productId: asString(itemRec.productId),
          netQty,
          rawLineCents,
        });
      }

      for (const entry of keptItems) {
        const prod = productsById.get(entry.productId);
        if (prod && prod.costCents !== null && prod.costCents >= 0) {
          const lineNetCents =
            rawItemSum > 0 ? Math.round((entry.rawLineCents / rawItemSum) * netKept) : 0;
          coveredSalesCents += lineNetCents;
          estimatedCogsCents += entry.netQty * Math.round(prod.costCents);
        }
      }
    }

    const grossMarginPercent =
      coveredSalesCents > 0
        ? Math.round(((coveredSalesCents - estimatedCogsCents) / coveredSalesCents) * 1000) / 10
        : null;

    let openPoCount = 0;
    let openPoCommitmentCents = 0;
    let receivedPoSpendCents = 0;
    for (const { data } of poDocs) {
      const status = asString(data.status);
      if (status === 'cancelled') continue;
      const isOpen = status === 'ordered' || status === 'partial';
      if (isOpen) openPoCount += 1;

      const items = Array.isArray(data.items) ? data.items : [];
      for (const rawItem of items) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const itemRec = rawItem as Record<string, unknown>;
        const ordQty = Math.max(0, Math.round(asNumber(itemRec.orderedQty, 0)));
        const rcvQty = Math.max(0, Math.round(asNumber(itemRec.receivedQty, 0)));
        const unitCost = Math.max(0, Math.round(asNumber(itemRec.unitCostCents, 0)));
        receivedPoSpendCents += rcvQty * unitCost;
        if (isOpen && ordQty > rcvQty) {
          openPoCommitmentCents += (ordQty - rcvQty) * unitCost;
        }
      }
    }

    const activeSuppliers = supplierDocs.filter(({ data }) => data.active !== false);
    const closedShiftDocs = shiftDocs
      .filter(({ data }) => data.status === 'closed')
      .sort((a, b) => asNumber(b.data.closedAt, 0) - asNumber(a.data.closedAt, 0));
    const latestClosedShift = closedShiftDocs[0];

    managerAnalytics = {
      todayOrdersCount,
      todayNetSalesCents,
      todayRefundedCents,
      grossMarginPercent,
      estimatedCogsCents,
      openPoCount,
      openPoCommitmentCents,
      receivedPoSpendCents,
      supplierCount: activeSuppliers.length,
      topSupplierNames: activeSuppliers
        .slice(0, 5)
        .map(({ data }) => asString(data.name))
        .filter(Boolean),
      recentShiftVarianceCents: latestClosedShift
        ? asNumber(latestClosedShift.data.varianceCents, 0)
        : null,
      ...(authority === 'owner' ? { staffCount: staffDocs.length } : {}),
    };
  }

  return {
    authority,
    storeName: asString(storeData.name, 'Counterline Store'),
    currencySymbol,
    taxRatePercent: asNumber(storeData.taxRatePercent, 0),
    loyaltySummary,
    products,
    activeShift,
    managerAnalytics,
  };
}

export function isTransientGeminiCapacityError(err: unknown): boolean {
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if (status === 429 || status === 503 || status === 504) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|ETIMEDOUT|ECONNRESET/i.test(
    msg,
  );
}

interface ChatCapableClient {
  chats: {
    create: (params: {
      model: string;
      history: Content[];
      config: {
        systemInstruction: string;
        thinkingConfig: { thinkingLevel: ThinkingLevel };
      };
    }) => {
      sendMessage: (params: { message: string }) => Promise<{ text?: string }>;
    };
  };
}

async function runChatTurnWithModel(params: {
  ai: ChatCapableClient;
  model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';
  systemInstruction: string;
  history: Content[];
  message: string;
}): Promise<string> {
  const thinkingLevel =
    params.model === 'gemini-3.5-flash-lite'
      ? ThinkingLevel.MINIMAL
      : ThinkingLevel.LOW;

  const chat = params.ai.chats.create({
    model: params.model,
    history: params.history,
    config: {
      systemInstruction: params.systemInstruction,
      thinkingConfig: { thinkingLevel },
    },
  });

  const response = await chat.sendMessage({ message: params.message });
  const reply = (response.text ?? '').trim();
  if (!reply) {
    throw new DocumentApiError(502, 'The assistant returned an empty response. Please try again.');
  }
  return reply;
}

export async function sendStoreChatMessage(
  params: {
    storeId: string;
    authority: StoreRole;
    storeData: Record<string, unknown>;
    idToken: string;
    assistantRole: unknown;
    speed: unknown;
    message: unknown;
    history: unknown;
  },
  deps?: {
    aiClient?: ChatCapableClient;
    loadContext?: typeof loadRoleScopedStoreContext;
    retryDelayMs?: number;
  },
): Promise<{
  reply: string;
  model: string;
  modelLabel: string;
  assistantRole: AssistantRoleId;
  speed: ChatResponseSpeed;
  authority: StoreRole;
  usedFallback: boolean;
}> {
  const rawMessage = typeof params.message === 'string' ? params.message.trim() : '';
  if (!rawMessage) {
    throw new DocumentApiError(400, 'Please enter a message to send.');
  }
  const message = rawMessage.slice(0, MAX_CHAT_MESSAGE_CHARS);
  const assistantRole = normalizeAssistantRole(params.assistantRole);
  const speed = normalizeChatSpeed(params.speed);
  const primaryChoice = CHAT_MODEL_CHOICES[speed];
  const fallbackChoice = CHAT_MODEL_CHOICES.fast;

  const rawHistory = Array.isArray(params.history) ? params.history : [];
  const geminiHistory: Content[] = [];
  for (const item of rawHistory.slice(-MAX_CHAT_HISTORY_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 2000) : '';
    if (!text) continue;
    if (rec.role === 'user') {
      geminiHistory.push({ role: 'user', parts: [{ text }] });
    } else if (rec.role === 'assistant') {
      geminiHistory.push({ role: 'model', parts: [{ text }] });
    }
  }

  const loadContext = deps?.loadContext ?? loadRoleScopedStoreContext;
  const context = await loadContext({
    storeId: params.storeId,
    authority: params.authority,
    storeData: params.storeData,
    idToken: params.idToken,
  });

  const systemInstruction = buildSystemInstructionForRole(assistantRole, context);
  const ai: ChatCapableClient = deps?.aiClient ?? getGeminiClient();
  const retryDelayMs = deps?.retryDelayMs ?? 750;

  try {
    try {
      const reply = await runChatTurnWithModel({
        ai,
        model: primaryChoice.model,
        systemInstruction,
        history: geminiHistory,
        message,
      });
      return {
        reply,
        model: primaryChoice.model,
        modelLabel: primaryChoice.label,
        assistantRole,
        speed,
        authority: params.authority,
        usedFallback: false,
      };
    } catch (primaryErr) {
      if (!isTransientGeminiCapacityError(primaryErr)) {
        throw primaryErr;
      }

      if (retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }

      try {
        const retryReply = await runChatTurnWithModel({
          ai,
          model: primaryChoice.model,
          systemInstruction,
          history: geminiHistory,
          message,
        });
        return {
          reply: retryReply,
          model: primaryChoice.model,
          modelLabel: primaryChoice.label,
          assistantRole,
          speed,
          authority: params.authority,
          usedFallback: false,
        };
      } catch (retryErr) {
        if (
          primaryChoice.model !== fallbackChoice.model &&
          isTransientGeminiCapacityError(retryErr)
        ) {
          const fallbackReply = await runChatTurnWithModel({
            ai,
            model: fallbackChoice.model,
            systemInstruction,
            history: geminiHistory,
            message,
          });
          return {
            reply: fallbackReply,
            model: fallbackChoice.model,
            modelLabel: fallbackChoice.label,
            assistantRole,
            speed,
            authority: params.authority,
            usedFallback: true,
          };
        }
        throw retryErr;
      }
    }
  } catch (err) {
    throw mapGeminiError(err);
  }
}
