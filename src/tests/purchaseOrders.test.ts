import { describe, expect, it } from 'vitest';
import {
  addExtraReceivingItem,
  applyReceivingScanToLines,
  buildInitialReceivingLines,
  computePurchaseOrderProgress,
  computeReceivingCommitPlan,
} from '../lib/purchaseOrders';
import { Product, PurchaseOrder } from '../types/pos';

const prodEspresso: Product = {
  id: 'prod-esp',
  sku: 'ESP-01',
  barcode: '012345678905',
  vendorBarcodes: ['VND-ESP-BOX'],
  name: 'Single Origin Beans',
  category: 'Coffee',
  priceCents: 1800,
  stockQty: 4,
  lowStockThreshold: 5,
  trackInventory: true,
  imageUrl: '',
  modifierGroups: [],
  active: true,
};

const prodMug: Product = {
  id: 'prod-mug',
  sku: 'MUG-02',
  barcode: '',
  name: 'Ceramic Pour Mug',
  category: 'Home',
  priceCents: 2400,
  stockQty: 2,
  lowStockThreshold: 3,
  trackInventory: true,
  imageUrl: '',
  modifierGroups: [],
  active: true,
};

const prodUntracked: Product = {
  id: 'prod-gift',
  sku: 'GIFT-WRAP',
  name: 'Gift Wrap Service',
  category: 'Services',
  priceCents: 300,
  stockQty: 0,
  lowStockThreshold: 0,
  trackInventory: false,
  imageUrl: '',
  modifierGroups: [],
  active: true,
};

const basePo: PurchaseOrder = {
  id: 'po-1',
  poNumber: 'PO-1209-1001',
  vendorName: 'Pacific Wholesale',
  status: 'ordered',
  notes: '',
  items: [
    {
      productId: prodEspresso.id,
      sku: prodEspresso.sku,
      barcode: prodEspresso.barcode,
      productName: prodEspresso.name,
      orderedQty: 10,
      receivedQty: 4,
    },
    {
      productId: prodMug.id,
      sku: prodMug.sku,
      productName: prodMug.name,
      orderedQty: 5,
      receivedQty: 0,
    },
  ],
  receivedEvents: [],
  createdByUid: 'uid-1',
  createdByName: 'Alex Manager',
};

describe('purchaseOrders pure helpers', () => {
  it('computes PO progress metrics accurately', () => {
    const progress = computePurchaseOrderProgress(basePo);
    expect(progress.totalOrdered).toBe(15);
    expect(progress.totalReceived).toBe(4);
    expect(progress.remainingUnits).toBe(11);
    expect(progress.percentComplete).toBe(27);
    expect(progress.extraItemCount).toBe(0);
  });

  it('increments existing PO line on scan and flags unexpected catalog items', () => {
    const lines = buildInitialReceivingLines(basePo);
    const matchRes = applyReceivingScanToLines(lines, prodEspresso, 2);
    expect(matchRes.status).toBe('incremented_existing');
    expect(matchRes.nextLines[0].pendingReceiveQty).toBe(2);

    const extraRes = applyReceivingScanToLines(matchRes.nextLines, prodUntracked, 1);
    expect(extraRes.status).toBe('needs_extra_confirmation');

    const withExtra = addExtraReceivingItem(matchRes.nextLines, prodUntracked, 3);
    expect(withExtra).toHaveLength(3);
    expect(withExtra[2].isExtra).toBe(true);
    expect(withExtra[2].pendingReceiveQty).toBe(3);
  });

  it('plans partial and full commit updates excluding untracked inventory from stock deltas', () => {
    const productsById = new Map<string, Product>([
      [prodEspresso.id, prodEspresso],
      [prodMug.id, prodMug],
      [prodUntracked.id, prodUntracked],
    ]);

    let lines = buildInitialReceivingLines(basePo);
    lines = applyReceivingScanToLines(lines, prodEspresso, 3).nextLines; // 4 + 3 = 7 / 10
    lines = addExtraReceivingItem(lines, prodUntracked, 2);

    const partialPlan = computeReceivingCommitPlan({
      lines,
      productsById,
      markComplete: false,
    });
    expect(partialPlan.nextStatus).toBe('partial');
    expect(partialPlan.totalUnitsReceived).toBe(5);
    expect(partialPlan.extraItemsAdded).toBe(1);
    expect(partialPlan.stockUpdates).toEqual([
      {
        productId: prodEspresso.id,
        sku: prodEspresso.sku,
        productName: prodEspresso.name,
        previousQty: 4,
        deltaQty: 3,
        newQty: 7,
        trackInventory: true,
      },
    ]);

    const forcedComplete = computeReceivingCommitPlan({
      lines,
      productsById,
      markComplete: true,
    });
    expect(forcedComplete.nextStatus).toBe('received');

    // Full remaining receipt marks status 'received' automatically
    let fullLines = buildInitialReceivingLines(basePo);
    fullLines = applyReceivingScanToLines(fullLines, prodEspresso, 6).nextLines;
    fullLines = applyReceivingScanToLines(fullLines, prodMug, 5).nextLines;
    const fullPlan = computeReceivingCommitPlan({ lines: fullLines, productsById });
    expect(fullPlan.nextStatus).toBe('received');
    expect(fullPlan.stockUpdates).toHaveLength(2);
  });
});
