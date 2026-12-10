import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  buildSystemInstructionForRole,
  getStarterPromptsForUser,
  sanitizeProductsForAuthority,
} from '../lib/storeChat';
import type { RoleScopedStoreContext } from '../lib/storeChat';
import { createApiApp } from '../../server';
import { sendStoreChatMessage } from '../../server/geminiChat';

const sampleRawProducts = [
  {
    sku: 'COF-101',
    name: 'House Espresso Beans',
    category: 'Coffee',
    priceCents: 2000,
    costCents: 900,
    defaultSupplierName: 'Pacific Roasters',
    stockQty: 4,
    lowStockThreshold: 5,
    trackInventory: true,
    active: true,
    modifierGroupNames: ['Grind'],
  },
  {
    sku: 'SEC-999',
    name: 'Hidden Reserve Tea',
    category: 'Tea',
    priceCents: 4500,
    costCents: 1800,
    defaultSupplierName: 'Kyoto Leaf',
    stockQty: 10,
    lowStockThreshold: 3,
    trackInventory: true,
    active: false,
    modifierGroupNames: [],
  },
];

async function sendChatReq(
  server: http.Server,
  headers: Record<string, string>,
  body: Record<string, unknown>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server missing port');
  }
  const res = await fetch(`http://127.0.0.1:${address.port}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

describe('storeChat role separation, system instructions & /api/chat RBAC', () => {
  it('strips wholesale cost, supplier names, inactive SKUs, and financials for cashiers while preserving them for managers', () => {
    const cashierProducts = sanitizeProductsForAuthority(sampleRawProducts, 'cashier');
    expect(cashierProducts).toHaveLength(1);
    expect(cashierProducts[0]).not.toHaveProperty('costCents');
    expect(cashierProducts[0]).not.toHaveProperty('defaultSupplierName');

    const cashierContext: RoleScopedStoreContext = {
      authority: 'cashier',
      storeName: 'Northside Goods',
      currencySymbol: '$',
      taxRatePercent: 8,
      loyaltySummary: 'Loyalty enabled',
      products: cashierProducts,
      activeShift: { status: 'open', cashierName: 'Casey Cashier', orderCount: 7 },
      managerAnalytics: null,
    };

    const cashierPrompt = buildSystemInstructionForRole('inventory_advisor', cashierContext);
    expect(cashierPrompt).toContain('CALLER AUTHORITY: CASHIER');
    expect(cashierPrompt).toContain('House Espresso Beans');
    expect(cashierPrompt).toContain('$20.00');
    expect(cashierPrompt).not.toContain('$9.00');
    expect(cashierPrompt).not.toContain('Pacific Roasters');
    expect(cashierPrompt).not.toContain('Hidden Reserve Tea');
    expect(cashierPrompt).not.toContain('Today Performance');

    const managerProducts = sanitizeProductsForAuthority(sampleRawProducts, 'manager');
    expect(managerProducts).toHaveLength(2);

    const managerContext: RoleScopedStoreContext = {
      authority: 'manager',
      storeName: 'Northside Goods',
      currencySymbol: '$',
      taxRatePercent: 8,
      loyaltySummary: 'Loyalty enabled',
      products: managerProducts,
      activeShift: { status: 'open', cashierName: 'Casey Cashier', orderCount: 7 },
      managerAnalytics: {
        todayOrdersCount: 14,
        todayNetSalesCents: 64200,
        todayRefundedCents: 0,
        grossMarginPercent: 54.5,
        estimatedCogsCents: 29200,
        openPoCount: 2,
        openPoCommitmentCents: 45000,
        receivedPoSpendCents: 80000,
        supplierCount: 3,
        topSupplierNames: ['Pacific Roasters', 'Kiln Studio'],
        recentShiftVarianceCents: -250,
      },
    };

    const managerPrompt = buildSystemInstructionForRole('operations_coach', managerContext);
    expect(managerPrompt).toContain('CALLER AUTHORITY: MANAGER');
    expect(managerPrompt).toContain('Cost $9.00');
    expect(managerPrompt).toContain('Supplier Pacific Roasters');
    expect(managerPrompt).toContain('Gross Margin 54.5%');
    expect(managerPrompt).toContain('2 open PO(s)');
  });

  it('provides authority-appropriate starter prompts', () => {
    const cashierPrompts = getStarterPromptsForUser('inventory_advisor', 'cashier').join(' ');
    expect(cashierPrompts.toLowerCase()).not.toContain('wholesale');
    expect(cashierPrompts.toLowerCase()).not.toContain('open po');

    const managerPrompts = getStarterPromptsForUser('inventory_advisor', 'manager').join(' ');
    expect(managerPrompts.toLowerCase()).toContain('wholesale');
    expect(managerPrompts.toLowerCase()).toContain('open po');
  });

  it('resolves authoritative store member role on the server in /api/chat regardless of client claims', async () => {
    const sendChatMock = vi.fn().mockImplementation(async (params) => ({
      reply: `Handled as ${params.authority} on ${params.speed}`,
      model: params.speed === 'fast' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen',
      modelLabel: params.speed === 'fast' ? 'Gemini Flash Lite' : 'Gemini 4 Hydrogen',
      assistantRole: 'operations_coach',
      speed: params.speed === 'fast' ? 'fast' : 'standard',
      authority: params.authority,
    }));

    const app = createApiApp({
      verifyToken: vi.fn().mockResolvedValue({
        uid: 'uid-cashier-1',
        email: 'casey@store.test',
        name: 'Casey',
      }),
      resolveMemberRole: vi.fn().mockResolvedValue({
        role: 'cashier',
        storeData: { name: 'Northside Goods' },
      }),
      sendChat: sendChatMock,
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const noAuth = await sendChatReq(server, {}, { storeId: 'store-1', message: 'Hi' });
      expect(noAuth.status).toBe(401);

      // Even if a malicious client passes authority: 'owner' in body, server resolves 'cashier' from Firestore
      const ok = await sendChatReq(
        server,
        { Authorization: 'Bearer cashier-token' },
        {
          storeId: 'store-1',
          authority: 'owner',
          assistantRole: 'operations_coach',
          speed: 'fast',
          message: 'How much did we sell today?',
          history: [],
        },
      );

      expect(ok.status).toBe(200);
      expect(ok.json.authority).toBe('cashier');
      expect(ok.json.model).toBe('gemini-3.5-flash-lite');
      expect(sendChatMock).toHaveBeenCalledWith(
        expect.objectContaining({
          storeId: 'store-1',
          authority: 'cashier',
          speed: 'fast',
        }),
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('retries Gemini 4 Hydrogen once on 503 high demand and falls back to Gemini Flash Lite', async () => {
    const modelsTried: string[] = [];
    const loadContext = vi.fn().mockResolvedValue({
      authority: 'manager',
      storeName: 'Northside Goods',
      currencySymbol: '$',
      taxRatePercent: 8,
      loyaltySummary: 'Loyalty enabled',
      products: sanitizeProductsForAuthority(sampleRawProducts, 'manager'),
      activeShift: null,
      managerAnalytics: null,
    } satisfies RoleScopedStoreContext);

    const fakeAiFallback = {
      chats: {
        create: ({ model }: { model: string }) => ({
          sendMessage: async () => {
            modelsTried.push(model);
            if (model === 'gemini-4-hydrogen') {
              throw new Error('503 UNAVAILABLE: This model is currently experiencing high demand.');
            }
            return { text: 'Answered quickly via Flash Lite fallback.' };
          },
        }),
      },
    };

    const fallbackRes = await sendStoreChatMessage(
      {
        storeId: 'store-1',
        authority: 'manager',
        storeData: { name: 'Northside Goods' },
        idToken: 'token',
        assistantRole: 'operations_coach',
        speed: 'standard',
        message: 'Check inventory status',
        history: [],
      },
      { aiClient: fakeAiFallback, loadContext, retryDelayMs: 0 },
    );

    expect(modelsTried).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
    expect(fallbackRes.model).toBe('gemini-3.5-flash-lite');
    expect(fallbackRes.modelLabel).toBe('Gemini Flash Lite');
    expect(fallbackRes.usedFallback).toBe(true);
    expect(fallbackRes.reply).toBe('Answered quickly via Flash Lite fallback.');

    // Also verify recovery on the second Hydrogen attempt does not use fallback
    let attempts = 0;
    const fakeAiRecovered = {
      chats: {
        create: ({ model }: { model: string }) => ({
          sendMessage: async () => {
            attempts += 1;
            if (attempts === 1) {
              throw new Error('503 UNAVAILABLE');
            }
            return { text: `Recovered on ${model}` };
          },
        }),
      },
    };

    const recoveredRes = await sendStoreChatMessage(
      {
        storeId: 'store-1',
        authority: 'manager',
        storeData: { name: 'Northside Goods' },
        idToken: 'token',
        assistantRole: 'operations_coach',
        speed: 'standard',
        message: 'Check inventory status',
        history: [],
      },
      { aiClient: fakeAiRecovered, loadContext, retryDelayMs: 0 },
    );

    expect(attempts).toBe(2);
    expect(recoveredRes.model).toBe('gemini-4-hydrogen');
    expect(recoveredRes.usedFallback).toBe(false);
  });
});
