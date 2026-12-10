// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryView } from '../components/InventoryView';
import { Product, Store } from '../types/pos';

const mockAnalyzeDocumentFile = vi.fn();
const mockAskDocumentFileQuestion = vi.fn();

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: {
    currentUser: {
      uid: 'uid-mgr',
      displayName: 'Morgan Manager',
      email: 'mgr@store.test',
      getIdToken: vi.fn().mockResolvedValue('mock-id-token'),
    },
  },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('../services/posService', () => ({
  adjustProductStock: vi.fn(),
  deleteProduct: vi.fn(),
  saveProduct: vi.fn(),
  fetchStockAdjustmentsPage: vi.fn().mockResolvedValue({
    adjustments: [],
    lastDoc: null,
    hasMore: false,
    fromOfflineFallback: false,
  }),
  fetchSuppliers: vi.fn().mockResolvedValue({
    suppliers: [],
    fromOfflineFallback: false,
  }),
  saveSupplier: vi.fn(),
  setSupplierActive: vi.fn(),
  deleteSupplier: vi.fn(),
  fetchPurchaseOrders: vi.fn().mockResolvedValue({
    purchaseOrders: [],
    fromOfflineFallback: false,
  }),
  createPurchaseOrder: vi.fn(),
  commitPurchaseOrderReceipt: vi.fn(),
  cancelPurchaseOrder: vi.fn(),
  assignVendorBarcodeToProduct: vi.fn(),
}));

vi.mock('../services/documentAnalysisService', async () => {
  const actual = await vi.importActual<typeof import('../services/documentAnalysisService')>(
    '../services/documentAnalysisService',
  );
  return {
    ...actual,
    encodeFileToBase64: vi.fn().mockResolvedValue('UEsDBBQAAAAI'),
    analyzeDocumentFile: (...args: unknown[]) => mockAnalyzeDocumentFile(...args),
    askDocumentFileQuestion: (...args: unknown[]) => mockAskDocumentFileQuestion(...args),
  };
});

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

const sampleProducts: Product[] = [
  {
    id: 'prod-1',
    sku: 'COF-101',
    name: 'House Espresso Beans',
    category: 'Coffee',
    priceCents: 2000,
    stockQty: 12,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

describe('DocumentAnalyzerTab & InventoryView Role Gating UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hides Document Analyzer tab from cashiers and reveals it to owners and managers', () => {
    const { rerender } = render(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={false}
        staffUid="uid-cashier"
        staffName="Casey Cashier"
      />,
    );

    expect(screen.queryByRole('tab', { name: /Document Analyzer/i })).not.toBeInTheDocument();

    rerender(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={true}
        staffUid="uid-mgr"
        staffName="Morgan Manager"
      />,
    );

    expect(screen.getByRole('tab', { name: /Document Analyzer/i })).toBeInTheDocument();
  });

  it('validates uploads, analyzes an Excel sales report, renders structured tables & metrics, and answers follow-up Q&A', async () => {
    mockAnalyzeDocumentFile.mockResolvedValue({
      documentTitle: 'Q4 Retail Sales Breakdown',
      documentKind: 'Excel Spreadsheet',
      executiveSummary: [
        'Total Q4 net revenue reached $128,400 across 3 store departments.',
        'Coffee beans delivered the strongest gross margin at 58.2%.',
      ],
      keyMetrics: [
        { label: 'Net Revenue', value: '$128,400', context: '+12.4% vs Q3' },
        { label: 'Blended Margin', value: '51.6%', context: 'Across 4,210 units' },
      ],
      extractedTables: [
        {
          title: 'Category Performance',
          columns: ['Category', 'Revenue', 'Margin'],
          rows: [
            ['Coffee', '$74,200', '58.2%'],
            ['Home Goods', '$54,200', '42.6%'],
          ],
          summaryNote: 'Coffee accounted for 57.8% of total sales.',
        },
      ],
      actionItems: ['Increase reorder frequency for House Espresso Beans ahead of holidays.'],
      suggestedQuestions: ['Which category had the lower margin?'],
      transportMode: 'inline',
      analyzedAtIso: '2026-12-10T18:00:00.000Z',
    });

    mockAskDocumentFileQuestion.mockResolvedValue({
      answer: 'Home Goods recorded the lower margin at 42.6% on $54,200 revenue.',
      transportMode: 'inline',
    });

    render(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={true}
        staffUid="uid-mgr"
        staffName="Morgan Manager"
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Document Analyzer/i }));
    expect(screen.getByTestId('document-analyzer-tab')).toBeInTheDocument();

    const fileInput = screen.getByTestId('doc-analyzer-file-input') as HTMLInputElement;

    // Unsupported .txt file triggers validation alert
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(screen.getByTestId('doc-analyzer-error')).toHaveTextContent(
        'Unsupported file format',
      );
    });

    // Valid .xlsx spreadsheet uploads cleanly
    const xlsxFile = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], 'q4-sales.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    fireEvent.change(fileInput, { target: { files: [xlsxFile] } });
    await waitFor(() => {
      expect(screen.getByTestId('doc-analyzer-selected-name')).toHaveTextContent('q4-sales.xlsx');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Spreadsheet Tables' }));
    fireEvent.click(screen.getByTestId('doc-analyze-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('document-analysis-results')).toBeInTheDocument();
    });

    expect(mockAnalyzeDocumentFile).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        fileName: 'q4-sales.xlsx',
        focusPreset: 'spreadsheet',
      }),
    );

    expect(screen.getByText('Q4 Retail Sales Breakdown')).toBeInTheDocument();
    expect(screen.getByText('$128,400')).toBeInTheDocument();
    expect(screen.getByText('Category Performance')).toBeInTheDocument();
    expect(screen.getByText('$74,200')).toBeInTheDocument();

    // Ask follow-up via suggested question button
    fireEvent.click(screen.getByRole('button', { name: 'Which category had the lower margin?' }));

    await waitFor(() => {
      expect(screen.getByTestId('doc-qa-thread')).toHaveTextContent(
        'Home Goods recorded the lower margin at 42.6% on $54,200 revenue.',
      );
    });
  });
});
