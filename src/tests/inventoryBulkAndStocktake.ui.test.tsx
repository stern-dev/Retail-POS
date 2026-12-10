// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InventoryView } from '../components/InventoryView';
import { Product, Store } from '../types/pos';
import { applyBulkStocktake, importCatalogBatch } from '../services/posService';

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: { currentUser: { uid: 'mgr_1', email: 'mgr@store.test' } },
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
  applyBulkStocktake: vi.fn(),
  deleteProduct: vi.fn(),
  fetchStockAdjustmentsPage: vi.fn().mockResolvedValue({
    adjustments: [],
    lastDoc: null,
    hasMore: false,
    fromOfflineFallback: false,
  }),
  fetchSuppliers: vi.fn().mockResolvedValue({ suppliers: [], fromOfflineFallback: false }),
  importCatalogBatch: vi.fn(),
  saveProduct: vi.fn(),
}));

const mockedImportBatch = vi.mocked(importCatalogBatch);
const mockedApplyStocktake = vi.mocked(applyBulkStocktake);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Atelier',
  address: '100 Main St',
  phone: '555-0100',
  currencySymbol: '$',
  taxRatePercent: 8.5,
  lowStockDefault: 4,
  receiptFooter: 'Thank you!',
  seededStarterCatalog: true,
};

const sampleProducts: Product[] = [
  {
    id: 'prod_1',
    sku: 'APP-001',
    barcode: '890001',
    name: 'Linen Apron',
    category: 'Apparel',
    priceCents: 4800,
    stockQty: 10,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'prod_2',
    sku: 'CER-002',
    barcode: '890002',
    name: 'Ceramic Pour-Over',
    category: 'Ceramics',
    priceCents: 3200,
    stockQty: 2,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'prod_3',
    sku: 'SVC-001',
    name: 'Gift Wrapping',
    category: 'Services',
    priceCents: 500,
    stockQty: 0,
    lowStockThreshold: 0,
    trackInventory: false,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

function makeCsvFile(csvContent: string, name = 'catalog.csv'): File {
  const file = new File([csvContent], name, { type: 'text/csv' });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new TextEncoder().encode(csvContent).buffer,
    });
  }
  return file;
}

describe('InventoryView Bulk Import & Quick Stocktake UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedImportBatch.mockReset();
    mockedApplyStocktake.mockReset();
  });

  it('uploads CSV, adjusts interactive column mapping, toggles Update vs Skip existing SKUs, and imports batch', async () => {
    const user = userEvent.setup();
    mockedImportBatch.mockResolvedValueOnce({
      createdCount: 1,
      updatedCount: 1,
      skippedCount: 0,
      failedRows: [],
    });

    render(<InventoryView store={sampleStore} products={sampleProducts} isOnline />);

    await user.click(screen.getByRole('button', { name: 'Bulk Import' }));
    expect(screen.getByText('Bulk Catalog Import')).toBeInTheDocument();

    // Step 1 (Upload File) is active on initial modal open
    const progressNav = screen.getByRole('navigation', { name: 'Bulk import progress' });
    const getStepEl = (id: string) =>
      progressNav.querySelector(`[data-step-id="${id}"]`) as HTMLElement;
    expect(getStepEl('upload')).toHaveAttribute('data-step-status', 'active');
    expect(getStepEl('upload')).toHaveAttribute('aria-current', 'step');
    expect(getStepEl('map')).toHaveAttribute('data-step-status', 'upcoming');

    const csv = [
      'SKU,Headline,CustomDept,Unit Price,Stock Qty',
      'APP-001,Linen Atelier Apron,Apparel,50.00,14',
      'HOME-09,Woven Tea Towel,Home,22.50,18',
    ].join('\n');

    const fileInput = screen.getByLabelText('Upload CSV or Excel file') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [makeCsvFile(csv)] } });

    // Wait for auto-mapped SKU & unmapped CustomDept/Headline to render -> Step 2 (Map Columns) active
    expect(await screen.findByText('Column Mapping')).toBeInTheDocument();
    expect(getStepEl('upload')).toHaveAttribute('data-step-status', 'completed');
    expect(getStepEl('map')).toHaveAttribute('data-step-status', 'active');
    expect(getStepEl('map')).toHaveAttribute('aria-current', 'step');

    // Manually map 'Product Title' -> Headline (index 1) and 'Category' -> CustomDept (index 2)
    await user.selectOptions(screen.getByLabelText(/Product Title/i), '1');
    await user.selectOptions(screen.getByLabelText(/Category/i), '2');

    // Step 2 completes and Step 3 (Review Preview) becomes active
    expect(getStepEl('map')).toHaveAttribute('data-step-status', 'completed');
    expect(getStepEl('preview')).toHaveAttribute('data-step-status', 'active');
    expect(getStepEl('preview')).toHaveAttribute('aria-current', 'step');

    // Summary preview renders color-coded Create vs Update badges and Current -> New diffs
    expect(screen.getByText('Summary Preview')).toBeInTheDocument();
    expect(screen.getByText('Existing SKU')).toBeInTheDocument();
    expect(screen.getByText('New SKU')).toBeInTheDocument();
    const updateBadges = document.querySelectorAll('[data-operation-badge="update"]');
    const createBadges = document.querySelectorAll('[data-operation-badge="create"]');
    expect(updateBadges).toHaveLength(1);
    expect(createBadges).toHaveLength(1);
    expect(updateBadges[0].className).toContain('amber');
    expect(createBadges[0].className).toContain('sage');
    expect(screen.getAllByText('$48.00').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('$50.00').length).toBeGreaterThanOrEqual(1);

    // Preview filter tabs isolate Update vs Create rows
    await user.click(screen.getByRole('tab', { name: 'Update (1)' }));
    expect(screen.queryByText('HOME-09')).not.toBeInTheDocument();
    expect(screen.getAllByText('APP-001').length).toBeGreaterThanOrEqual(2);
    await user.click(screen.getByRole('tab', { name: 'All (2)' }));

    // In Update mode (default): 1 Update (APP-001) + 1 Create (HOME-09)
    expect(screen.getByRole('button', { name: 'Import 2 Products' })).toBeInTheDocument();

    // Toggle to Skip Existing SKUs: APP-001 badge switches to Skip, only 1 Create (HOME-09)
    await user.click(screen.getByRole('button', { name: 'Skip Existing SKUs' }));
    expect(screen.getByText('Existing SKU skipped')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-operation-badge="skip"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Import 1 Product' })).toBeInTheDocument();

    // Switch back to Update Existing SKUs and click Import -> opens Confirmation Dialog & activates Step 4
    await user.click(screen.getByRole('button', { name: 'Update Existing SKUs' }));
    await user.click(screen.getByRole('button', { name: 'Import 2 Products' }));

    const confirmDialog = screen.getByRole('dialog', { name: 'Confirm Catalog Import' });
    expect(confirmDialog).toBeInTheDocument();
    expect(getStepEl('preview')).toHaveAttribute('data-step-status', 'completed');
    expect(getStepEl('confirm')).toHaveAttribute('data-step-status', 'active');
    expect(getStepEl('confirm')).toHaveAttribute('aria-current', 'step');
    expect(confirmDialog.querySelector('[data-operation-badge="create"]')).toBeInTheDocument();
    expect(
      confirmDialog.querySelectorAll('[data-operation-badge="update"]').length,
    ).toBeGreaterThanOrEqual(2);
    expect(mockedImportBatch).not.toHaveBeenCalled();

    // Canceling confirmation returns to Step 3 (preview) without committing
    await user.click(screen.getByRole('button', { name: 'Back to Preview' }));
    expect(screen.queryByRole('dialog', { name: 'Confirm Catalog Import' })).not.toBeInTheDocument();
    expect(getStepEl('preview')).toHaveAttribute('data-step-status', 'active');
    expect(mockedImportBatch).not.toHaveBeenCalled();

    // Confirm & Import commits batch
    await user.click(screen.getByRole('button', { name: 'Import 2 Products' }));
    await user.click(screen.getByRole('button', { name: 'Confirm & Import' }));

    expect(mockedImportBatch).toHaveBeenCalledTimes(1);
    const [storeIdArg, rowsArg] = mockedImportBatch.mock.calls[0];
    expect(storeIdArg).toBe('store_1');
    expect(rowsArg[0]).toMatchObject({
      action: 'update',
      existingProductId: 'prod_1',
      data: { sku: 'APP-001', name: 'Linen Atelier Apron', priceCents: 5000, stockQty: 14 },
    });
    expect(rowsArg[1]).toMatchObject({
      action: 'create',
      data: { sku: 'HOME-09', name: 'Woven Tea Towel', category: 'Home', priceCents: 2250, stockQty: 18 },
    });

    expect(
      await screen.findByText('Bulk import complete: 1 created, 1 updated, 0 skipped.'),
    ).toBeInTheDocument();
  });

  it('supports Counted Qty and Add/Restock stocktake modes and applies only modified tracked SKUs', async () => {
    const user = userEvent.setup();
    mockedApplyStocktake.mockResolvedValueOnce(1);

    render(<InventoryView store={sampleStore} products={sampleProducts} isOnline />);

    await user.click(screen.getByRole('button', { name: 'Stocktake Sheet' }));
    expect(screen.getByText('Quick Stocktake & Restock')).toBeInTheDocument();

    // Untracked service item (Gift Wrapping) is excluded from physical count sheet
    expect(screen.queryByText('Gift Wrapping')).not.toBeInTheDocument();

    // Counted Qty mode: enter 15 for Linen Apron (was 10 -> +5 variance)
    const apronCountInput = screen.getByLabelText('Counted quantity for Linen Apron');
    await user.type(apronCountInput, '15');
    expect(screen.getByRole('button', { name: 'Apply Stocktake (1)' })).toBeInTheDocument();

    // Toggle to Add / Restock mode and tap +10 on Ceramic Pour-Over (was 2 -> 12)
    await user.click(screen.getByRole('button', { name: 'Add / Restock' }));
    const restockButtons = screen.getAllByRole('button', { name: '+10' });
    await user.click(restockButtons[1]); // second row: Ceramic Pour-Over

    const pourOverInput = screen.getByLabelText('Restock delta for Ceramic Pour-Over') as HTMLInputElement;
    expect(pourOverInput.value).toBe('+10');
    expect(screen.getByRole('button', { name: 'Apply Stocktake (1)' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Apply Stocktake (1)' }));

    expect(mockedApplyStocktake).toHaveBeenCalledWith(
      'store_1',
      [
        {
          productId: 'prod_2',
          sku: 'CER-002',
          productName: 'Ceramic Pour-Over',
          previousQty: 2,
          newStockQty: 12,
        },
      ],
      expect.any(Function),
      {
        reasonCode: 'restock',
        note: '',
        staffUid: 'mgr_1',
        staffName: 'mgr@store.test',
      },
    );
    expect(await screen.findByText('Stocktake saved: updated 1 SKU.')).toBeInTheDocument();
  });

  it('disables Bulk Import and Stocktake commits when offline', async () => {
    const user = userEvent.setup();

    const { rerender } = render(
      <InventoryView store={sampleStore} products={sampleProducts} isOnline={false} />,
    );

    await user.click(screen.getByRole('button', { name: 'Bulk Import' }));
    expect(
      screen.getByText('Offline mode active. Reconnect to commit bulk catalog imports to your store.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Stocktake Sheet' }));
    expect(
      screen.getByText('Offline mode active. Reconnect to save batch stocktake adjustments.'),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Counted quantity for Linen Apron'), '25');
    expect(screen.getByRole('button', { name: 'Apply Stocktake (1)' })).toBeDisabled();

    // Reconnecting re-enables Apply Stocktake
    rerender(<InventoryView store={sampleStore} products={sampleProducts} isOnline />);
    expect(screen.getByRole('button', { name: 'Apply Stocktake (1)' })).toBeEnabled();
  });

  it('shows parsing and Firestore batch upload progress bars and status toasts', async () => {
    const user = userEvent.setup();
    let capturedProgress: ((done: number, total: number) => void) | undefined;
    let resolveUpload!: (res: {
      createdCount: number;
      updatedCount: number;
      skippedCount: number;
      failedRows: never[];
    }) => void;

    mockedImportBatch.mockImplementationOnce(
      (_storeId, _rows, onProgress) =>
        new Promise((resolve) => {
          capturedProgress = onProgress;
          resolveUpload = resolve;
        }),
    );

    render(<InventoryView store={sampleStore} products={sampleProducts} isOnline />);
    await user.click(screen.getByRole('button', { name: 'Bulk Import' }));

    const csv = [
      'SKU,Name,Category,Price,Stock Qty',
      'APP-001,Linen Atelier Apron,Apparel,50.00,14',
      'HOME-09,Woven Tea Towel,Home,22.50,18',
    ].join('\n');

    const fileInput = screen.getByLabelText('Upload CSV or Excel file') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [makeCsvFile(csv, 'spring.csv')] } });

    // Parsing completes and renders a dismissible success status toast
    expect(await screen.findByText('Loaded 2 rows from spring.csv')).toBeInTheDocument();
    expect(screen.getByText('5 fields auto-mapped')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss status toast' }));
    expect(screen.queryByText('Loaded 2 rows from spring.csv')).not.toBeInTheDocument();

    // Start upload via confirmation dialog and inspect active progress bar + live toast
    await user.click(screen.getByRole('button', { name: 'Import 2 Products' }));
    await user.click(screen.getByRole('button', { name: 'Confirm & Import' }));

    const progressBar = screen.getByRole('progressbar', { name: 'Firestore batch upload progress' });
    expect(progressBar).toHaveAttribute('aria-valuenow', '0');
    expect(progressBar).toHaveAttribute('aria-valuemax', '2');
    expect(screen.getByRole('status')).toHaveTextContent('Uploading 2 products to Firestore...');
    expect(screen.getByText('0 / 2 (0%)')).toBeInTheDocument();
    const executeStep = screen
      .getByRole('navigation', { name: 'Bulk import progress' })
      .querySelector('[data-step-id="execute"]') as HTMLElement;
    expect(executeStep).toHaveAttribute('data-step-status', 'active');
    expect(executeStep).toHaveTextContent('0 / 2 saved');

    // Emit batch progress update (1 / 2 -> 50%)
    capturedProgress?.(1, 2);
    expect(await screen.findByText('1 / 2 (50%)')).toBeInTheDocument();
    expect(executeStep).toHaveTextContent('1 / 2 saved');
    expect(progressBar).toHaveAttribute('aria-valuenow', '1');
    expect(screen.getByText('1 / 2 processed (50%)')).toBeInTheDocument();

    // Finish upload -> closes modal and displays InventoryView status toast
    resolveUpload({ createdCount: 1, updatedCount: 1, skippedCount: 0, failedRows: [] });
    expect(
      await screen.findByText('Bulk import complete: 1 created, 1 updated, 0 skipped.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Bulk Catalog Import')).not.toBeInTheDocument();
  });

  it('keeps modal open on partial batch failures and exports CSV via Download Error Report', async () => {
    const user = userEvent.setup();
    const createObjectUrlSpy = vi.fn((_blob: Blob | MediaSource) => 'blob:mock-error-report');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectUrlSpy, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectUrlSpy, writable: true });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    mockedImportBatch.mockResolvedValueOnce({
      createdCount: 1,
      updatedCount: 0,
      skippedCount: 0,
      failedRows: [
        {
          rowNumber: 2,
          action: 'update',
          sku: 'APP-001',
          barcode: '890001',
          name: 'Linen Atelier Apron',
          category: 'Apparel',
          priceCents: 5000,
          stockQty: 14,
          lowStockThreshold: 3,
          trackInventory: true,
          active: true,
          error: 'Permission denied on batch write',
        },
      ],
    });

    render(<InventoryView store={sampleStore} products={sampleProducts} isOnline />);
    await user.click(screen.getByRole('button', { name: 'Bulk Import' }));

    const csv = [
      'SKU,Name,Category,Price,Stock Qty',
      'APP-001,Linen Atelier Apron,Apparel,50.00,14',
      'HOME-09,Woven Tea Towel,Home,22.50,18',
    ].join('\n');
    fireEvent.change(screen.getByLabelText('Upload CSV or Excel file'), {
      target: { files: [makeCsvFile(csv)] },
    });

    expect(await screen.findByText('Column Mapping')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import 2 Products' }));
    await user.click(screen.getByRole('button', { name: 'Confirm & Import' }));

    const alertToast = await screen.findByRole('alert');
    expect(alertToast).toHaveTextContent('Uploaded 1 product; 1 failed');
    expect(screen.getByText('Bulk Catalog Import')).toBeInTheDocument();
    expect(screen.getByText('1 row failed to upload to Firestore')).toBeInTheDocument();
    const executeErrorStep = screen
      .getByRole('navigation', { name: 'Bulk import progress' })
      .querySelector('[data-step-id="execute"]') as HTMLElement;
    expect(executeErrorStep).toHaveAttribute('data-step-status', 'error');
    expect(executeErrorStep).toHaveTextContent('1 row failed');

    const downloadBtn = screen.getByRole('button', { name: 'Download Error Report' });
    await user.click(downloadBtn);

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    const blobArg = createObjectUrlSpy.mock.calls[0][0] as Blob;
    expect(blobArg.type).toContain('text/csv');
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-error-report');

    anchorClickSpy.mockRestore();
  });
});
