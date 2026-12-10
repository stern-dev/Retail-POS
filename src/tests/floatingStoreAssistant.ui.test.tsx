// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FloatingStoreAssistant } from '../components/FloatingStoreAssistant';
import { Store } from '../types/pos';

const mockSendStoreChatTurn = vi.fn();

vi.mock('../lib/firebase', () => ({
  auth: {
    currentUser: {
      uid: 'uid-1',
      getIdToken: vi.fn().mockResolvedValue('mock-token'),
    },
  },
}));

vi.mock('../services/storeChatService', () => ({
  sendStoreChatTurn: (...args: unknown[]) => mockSendStoreChatTurn(...args),
}));

const testStore: Store = {
  id: 'store-1',
  ownerId: 'owner-1',
  name: 'Northside Goods',
  address: '101 Main St',
  phone: '555-0199',
  currencySymbol: '$',
  taxRatePercent: 8,
  lowStockDefault: 5,
  receiptFooter: 'Thanks',
  seededStarterCatalog: true,
};

describe('FloatingStoreAssistant UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('opens from floating button, reflects cashier authority restrictions, switches role & speed, and persists multi-turn history', async () => {
    mockSendStoreChatTurn.mockResolvedValue({
      reply: 'Tap Split Tender inside Checkout to divide between cash and card.',
      model: 'gemini-3.5-flash-lite',
      modelLabel: 'Gemini Flash Lite',
      assistantRole: 'register_helper',
      speed: 'fast',
      authority: 'cashier',
    });

    const { unmount } = render(
      <FloatingStoreAssistant
        store={testStore}
        userUid="uid-cashier"
        userRole="cashier"
        isOnline={true}
      />,
    );

    expect(screen.queryByTestId('floating-assistant-drawer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('floating-assistant-trigger'));

    expect(screen.getByTestId('floating-assistant-drawer')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-authority-scope')).toHaveTextContent(
      'Cashier access · Register & stock availability',
    );
    expect(
      screen.getByText(/wholesale costs, profit margins, and supplier terms require Manager/i),
    ).toBeInTheDocument();

    // Switch role to Register Helper and speed to Fast
    fireEvent.click(screen.getByRole('button', { name: 'Register Helper' }));
    fireEvent.click(screen.getByRole('button', { name: /Fast/i }));

    // Send a starter prompt
    fireEvent.click(
      screen.getByRole('button', { name: 'How do I process a split cash and card checkout?' }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('assistant-message-thread')).toHaveTextContent(
        'Tap Split Tender inside Checkout to divide between cash and card.',
      );
    });

    expect(mockSendStoreChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        assistantRole: 'register_helper',
        speed: 'fast',
        message: 'How do I process a split cash and card checkout?',
      }),
    );

    // Remount restores saved conversation history for the same store + user
    unmount();
    render(
      <FloatingStoreAssistant
        store={testStore}
        userUid="uid-cashier"
        userRole="cashier"
        isOnline={true}
      />,
    );
    fireEvent.click(screen.getByTestId('floating-assistant-trigger'));
    expect(screen.getByTestId('assistant-message-thread')).toHaveTextContent(
      'Tap Split Tender inside Checkout to divide between cash and card.',
    );

    // Clear history works cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Clear chat history' }));
    expect(screen.getByText('Suggested questions')).toBeInTheDocument();
  });

  it('shows manager-level insights scope, recovers with Retry without stranding failed turns, shows fallback label, and disables sending when offline', async () => {
    mockSendStoreChatTurn
      .mockRejectedValueOnce(new Error('Gemini is temporarily busy due to high demand.'))
      .mockResolvedValueOnce({
        reply: 'Today net sales are $642.00 across 14 orders.',
        model: 'gemini-3.5-flash-lite',
        modelLabel: 'Gemini Flash Lite',
        assistantRole: 'operations_coach',
        speed: 'standard',
        authority: 'manager',
        usedFallback: true,
      });

    const { rerender } = render(
      <FloatingStoreAssistant
        store={testStore}
        userUid="uid-mgr"
        userRole="manager"
        isOnline={true}
      />,
    );

    fireEvent.click(screen.getByTestId('floating-assistant-trigger'));
    expect(screen.getByTestId('assistant-authority-scope')).toHaveTextContent(
      'Manager access · Full store insights',
    );

    fireEvent.change(screen.getByLabelText('Message Store Assistant'), {
      target: { value: 'Summarize today sales and margin' },
    });
    fireEvent.click(screen.getByTestId('assistant-send-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('assistant-error-banner')).toHaveTextContent(
        'Gemini is temporarily busy due to high demand.',
      );
    });

    // Stranded user message is rolled back while Retry and draft stay ready
    expect(screen.getByText('Suggested questions')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByTestId('assistant-message-thread')).toHaveTextContent(
        'Today net sales are $642.00 across 14 orders.',
      );
    });
    expect(screen.getByTestId('assistant-message-thread')).toHaveTextContent(
      'Gemini Flash Lite · fallback',
    );
    expect(screen.queryByTestId('assistant-error-banner')).not.toBeInTheDocument();

    rerender(
      <FloatingStoreAssistant
        store={testStore}
        userUid="uid-mgr"
        userRole="manager"
        isOnline={false}
      />,
    );

    expect(screen.getByText(/Offline · Reconnect to ask the Store Assistant/i)).toBeInTheDocument();
    expect(screen.getByTestId('assistant-send-btn')).toBeDisabled();
  });

  it('surfaces clear guidance when preview returns HTML instead of JSON', async () => {
    const { sendStoreChatTurn } = await vi.importActual<typeof import('../services/storeChatService')>(
      '../services/storeChatService',
    );
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    ) as unknown as typeof fetch;

    try {
      await expect(
        sendStoreChatTurn({
          storeId: 'store-1',
          assistantRole: 'operations_coach',
          speed: 'standard',
          message: 'Hello',
          history: [],
        }),
      ).rejects.toThrow(/returned a web page or sign-in redirect/i);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
