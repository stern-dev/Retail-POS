import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  LayoutGrid,
  Mic,
  MicOff,
  Minus,
  PauseCircle,
  Plus,
  ScanBarcode,
  Search,
  ShoppingBag,
  StickyNote,
  Tag,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CartItem,
  Customer,
  DiscountType,
  Order,
  ParkedCart,
  PaymentMethod,
  Product,
  SCHEMA_LIMITS,
  SelectedModifier,
  Shift,
  Store,
} from '../types/pos';
import {
  computeCartUnitPriceCents,
  computeTicketTotals,
  formatCents,
  generateReceiptNumber,
  parseCurrencyInputToCents,
} from '../lib/format';
import {
  computeLoyaltyPointsEarned,
  computeLoyaltyRedemption,
  computeMaxRedeemableLoyaltyBlocks,
  resolveLoyaltyConfig,
} from '../lib/posMath';
import { QueuedOfflineOrder } from '../lib/offlineQueue';
import {
  loadScannerHapticsEnabled,
  loadScannerMuted,
  playScanBeep,
  primeScannerAudio,
  saveScannerHapticsEnabled,
  saveScannerMuted,
  triggerScanHaptics,
} from '../lib/scannerAudio';
import {
  loadVoiceReadbackMuted,
  parseVoiceCommand,
  saveVoiceReadbackMuted,
  speakVoiceConfirmation,
} from '../lib/voiceCommands';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useExternalScanConsumer } from '../context/ScannerHubContext';
import {
  ExternalScanChannel,
  getExternalScanChannelLabel,
  ScanDispatchFeedback,
} from '../lib/externalScanner';
import {
  BarcodeMatchSource,
  findProductByBarcodeOrSku,
  productMatchesSearchQuery,
} from '../lib/barcodeMatching';
import {
  assignVendorBarcodeToProduct,
  CheckoutPayload,
  completeCheckoutTransaction,
  deleteParkedCart,
  isOfflineNetworkError,
  parkRegisterCart,
  seedStarterCatalog,
} from '../services/posService';
import { ProductVisual } from './ProductVisual';
import { ModifierModal } from './ModifierModal';
import { CheckoutModal } from './CheckoutModal';
import { ReceiptModal } from './ReceiptModal';
import { ScanBannerState } from './CameraScannerModal';
import { RecentScanEntry, RegisterScanWorkspace } from './RegisterScanWorkspace';
import { ProductEditorModal } from './ProductEditorModal';
import { VoiceCommandBar, VoiceFeedbackState } from './VoiceCommandBar';
import { CustomerPickerModal } from './CustomerPickerModal';
import { ParkedCartsModal } from './ParkedCartsModal';
import { getCategoryAccentStyle } from '../lib/themeAccents';

interface RegisterViewProps {
  store: Store;
  products: Product[];
  customers: Customer[];
  parkedCarts: ParkedCart[];
  activeShift: Shift | null;
  cashierUid: string;
  cashierName: string;
  isOnline: boolean;
  scannerPaused?: boolean;
  canManageCatalog?: boolean;
  onQueueOfflineOrder: (queued: QueuedOfflineOrder) => Order;
  onOpenShiftModal: () => void;
}

function getDefaultModifiers(product: Product): SelectedModifier[] {
  const list: SelectedModifier[] = [];
  for (const group of product.modifierGroups) {
    if (group.required && group.options.length > 0) {
      const opt = group.options[0];
      list.push({
        groupName: group.name,
        optionLabel: opt.label,
        priceDeltaCents: opt.priceDeltaCents,
      });
    }
  }
  return list;
}

export function RegisterView({
  store,
  products,
  customers,
  parkedCarts,
  activeShift,
  cashierUid,
  cashierName,
  isOnline,
  scannerPaused = false,
  canManageCatalog = true,
  onQueueOfflineOrder,
  onOpenShiftModal,
}: RegisterViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discountType, setDiscountType] = useState<DiscountType>('none');
  const [discountRaw, setDiscountRaw] = useState('');
  const [showDiscountEditor, setShowDiscountEditor] = useState(false);
  const [taxExempt, setTaxExempt] = useState(false);
  const [tipPercentPreset, setTipPercentPreset] = useState<number | 'custom'>(0);
  const [customTipRaw, setCustomTipRaw] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [showOrderNote, setShowOrderNote] = useState(false);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [redeemBlocks, setRedeemBlocks] = useState(0);
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [showParkedCarts, setShowParkedCarts] = useState(false);
  const [showParkPrompt, setShowParkPrompt] = useState(false);
  const [parkLabelInput, setParkLabelInput] = useState('');
  const [parkingSubmitting, setParkingSubmitting] = useState(false);
  const [parkError, setParkError] = useState<string | null>(null);

  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);
  const [editingModifierCartKey, setEditingModifierCartKey] = useState<string | null>(null);
  const [registerMode, setRegisterMode] = useState<'catalog' | 'scan'>('catalog');
  const [quickCreateBarcode, setQuickCreateBarcode] = useState<string | null>(null);
  const [scannerMuted, setScannerMuted] = useState<boolean>(() => loadScannerMuted());
  const [scannerHapticsEnabled, setScannerHapticsEnabled] = useState<boolean>(() =>
    loadScannerHapticsEnabled(),
  );
  const [scanBanner, setScanBanner] = useState<ScanBannerState | null>(null);
  const [lastMatchSource, setLastMatchSource] = useState<BarcodeMatchSource | null>(null);
  const [scanPulseNonce, setScanPulseNonce] = useState(0);
  const [recentScans, setRecentScans] = useState<RecentScanEntry[]>([]);

  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceReadbackMuted, setVoiceReadbackMuted] = useState<boolean>(() =>
    loadVoiceReadbackMuted(),
  );
  const [isTtsSpeaking, setIsTtsSpeaking] = useState(false);
  const [lastAddedCartKey, setLastAddedCartKey] = useState<string | null>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<VoiceFeedbackState | null>(null);

  const [showCheckout, setShowCheckout] = useState(false);
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [seeding, setSeeding] = useState(false);

  const selectedCustomer = useMemo(
    () => (selectedCustomerId ? customers.find((c) => c.id === selectedCustomerId) || null : null),
    [customers, selectedCustomerId],
  );
  const loyaltyConfig = useMemo(() => resolveLoyaltyConfig(store), [store]);

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const p of activeProducts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [activeProducts]);

  const filteredProducts = useMemo(() => {
    return activeProducts.filter((p) => {
      if (selectedCategory !== 'All' && p.category !== selectedCategory) return false;
      return productMatchesSearchQuery(p, searchQuery);
    });
  }, [activeProducts, selectedCategory, searchQuery]);

  const cartQtyByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      map.set(item.productId, (map.get(item.productId) || 0) + item.qty);
    }
    return map;
  }, [cart]);

  useEffect(() => {
    if (registerMode === 'scan' || !scanBanner || scanBanner.kind !== 'matched') return;
    const timer = window.setTimeout(() => {
      setScanBanner((current) =>
        current && current.kind === 'matched' && current.code === scanBanner.code ? null : current,
      );
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [registerMode, scanBanner]);

  const discountValue = useMemo(() => {
    if (discountType === 'none') return 0;
    if (discountType === 'percent') {
      return Math.min(100, Math.max(0, Number.parseFloat(discountRaw) || 0));
    }
    return parseCurrencyInputToCents(discountRaw);
  }, [discountType, discountRaw]);

  const basePreTipTotals = useMemo(
    () =>
      computeTicketTotals({
        items: cart,
        discountType,
        discountValue,
        loyaltyDiscountCents: 0,
        taxRatePercent: store.taxRatePercent,
        taxExempt,
        tipCents: 0,
      }),
    [cart, discountType, discountValue, store.taxRatePercent, taxExempt],
  );

  const redeemableSubtotalCents = Math.max(
    0,
    basePreTipTotals.subtotalCents - basePreTipTotals.manualDiscountCents,
  );

  const maxRedeemBlocks = useMemo(() => {
    if (!selectedCustomer || !isOnline || !loyaltyConfig.enabled) return 0;
    return computeMaxRedeemableLoyaltyBlocks({
      customerPointsBalance: selectedCustomer.pointsBalance,
      redeemableSubtotalCents,
      config: loyaltyConfig,
    });
  }, [selectedCustomer, isOnline, loyaltyConfig, redeemableSubtotalCents]);

  const loyaltyRedemption = useMemo(() => {
    if (!selectedCustomer || !isOnline || !loyaltyConfig.enabled) {
      return { blocksApplied: 0, pointsToRedeem: 0, discountCents: 0 };
    }
    return computeLoyaltyRedemption({
      customerPointsBalance: selectedCustomer.pointsBalance,
      redeemableSubtotalCents,
      requestedBlocks: redeemBlocks,
      config: loyaltyConfig,
    });
  }, [selectedCustomer, isOnline, loyaltyConfig, redeemableSubtotalCents, redeemBlocks]);

  const preTipTotals = useMemo(
    () =>
      computeTicketTotals({
        items: cart,
        discountType,
        discountValue,
        loyaltyDiscountCents: loyaltyRedemption.discountCents,
        taxRatePercent: store.taxRatePercent,
        taxExempt,
        tipCents: 0,
      }),
    [
      cart,
      discountType,
      discountValue,
      loyaltyRedemption.discountCents,
      store.taxRatePercent,
      taxExempt,
    ],
  );

  const tipCents = useMemo(() => {
    if (cart.length === 0) return 0;
    if (tipPercentPreset === 'custom') {
      return parseCurrencyInputToCents(customTipRaw);
    }
    return Math.round((preTipTotals.taxableBase * tipPercentPreset) / 100);
  }, [cart.length, tipPercentPreset, customTipRaw, preTipTotals.taxableBase]);

  const totals = useMemo(
    () =>
      computeTicketTotals({
        items: cart,
        discountType,
        discountValue,
        loyaltyDiscountCents: loyaltyRedemption.discountCents,
        taxRatePercent: store.taxRatePercent,
        taxExempt,
        tipCents,
      }),
    [
      cart,
      discountType,
      discountValue,
      loyaltyRedemption.discountCents,
      store.taxRatePercent,
      taxExempt,
      tipCents,
    ],
  );

  const loyaltyPointsEarned = useMemo(() => {
    if (!selectedCustomer || !loyaltyConfig.enabled || cart.length === 0) return 0;
    return computeLoyaltyPointsEarned({
      netTaxableSalesCents: totals.taxableBase,
      config: loyaltyConfig,
    });
  }, [selectedCustomer, loyaltyConfig, cart.length, totals.taxableBase]);

  const addItemToCart = useCallback(
    (
      product: Product,
      selectedModifiers: SelectedModifier[],
      note: string,
      qtyToAdd: number,
      replaceCartKey?: string | null,
    ): string => {
      const modSignature = selectedModifiers
        .map((m) => `${m.groupName}:${m.optionLabel}`)
        .sort()
        .join('|');
      const cartKey = `${product.id}__${modSignature}__${note}`;

      setCart((prev) => {
        let baseList = prev;
        if (replaceCartKey) {
          baseList = prev
            .map((item) =>
              item.cartKey === replaceCartKey ? { ...item, qty: item.qty - 1 } : item,
            )
            .filter((item) => item.qty > 0);
        }

        const currentInCart = baseList
          .filter((i) => i.productId === product.id)
          .reduce((s, i) => s + i.qty, 0);

        if (isOnline && product.trackInventory && currentInCart + qtyToAdd > product.stockQty) {
          return prev;
        }

        const idx = baseList.findIndex((item) => item.cartKey === cartKey);
        if (idx >= 0) {
          const updated = [...baseList];
          updated[idx] = { ...updated[idx], qty: updated[idx].qty + qtyToAdd };
          return updated;
        }
        return [
          ...baseList,
          {
            cartKey,
            productId: product.id,
            sku: product.sku,
            name: product.name,
            basePriceCents: product.priceCents,
            selectedModifiers,
            note,
            qty: qtyToAdd,
            trackInventory: product.trackInventory,
            maxStockQty: product.stockQty,
          },
        ];
      });

      setLastAddedCartKey(cartKey);
      return cartKey;
    },
    [isOnline],
  );

  const pushRecentScan = useCallback((entry: Omit<RecentScanEntry, 'id' | 'timeLabel'>) => {
    const timeLabel = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setRecentScans((prev) => [
      {
        ...entry,
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timeLabel,
      },
      ...prev,
    ].slice(0, 6));
  }, []);

  const handleExitScanMode = useCallback(() => {
    setRegisterMode('catalog');
  }, []);

  const emitScanFeedback = useCallback(
    (kind: 'success' | 'error') => {
      if (!scannerMuted) playScanBeep(kind);
      if (scannerHapticsEnabled) triggerScanHaptics(kind);
    },
    [scannerMuted, scannerHapticsEnabled],
  );

  const [lastExternalChannel, setLastExternalChannel] = useState<ExternalScanChannel | null>(null);

  const handleBarcodeScan = useCallback(
    (rawCode: string, sourceChannel?: ExternalScanChannel): ScanDispatchFeedback | undefined => {
      const code = rawCode.trim();
      if (!code) return undefined;

      setLastExternalChannel(sourceChannel ?? null);

      const activeMatch = findProductByBarcodeOrSku(activeProducts, code);
      if (!activeMatch) {
        const inactiveMatch = findProductByBarcodeOrSku(products, code);
        emitScanFeedback('error');
        if (inactiveMatch) {
          setLastMatchSource(inactiveMatch.matchType);
          setScanBanner({ kind: 'inactive', code, product: inactiveMatch.product });
          pushRecentScan({
            code,
            productName: inactiveMatch.product.name,
            sku: inactiveMatch.product.sku,
            status: 'inactive',
            matchSource: inactiveMatch.matchType,
          });
          return {
            status: 'inactive',
            message: `${inactiveMatch.product.name} is hidden in Inventory`,
          };
        } else {
          setLastMatchSource(null);
          setScanBanner({ kind: 'unknown', code });
          pushRecentScan({
            code,
            productName: 'Unrecognized Barcode',
            sku: '',
            status: 'unknown',
            matchSource: null,
          });
          return {
            status: 'unknown',
            message: `Unknown barcode ${code}`,
          };
        }
      }

      const inCart = cartQtyByProduct.get(activeMatch.product.id) || 0;
      if (isOnline && activeMatch.product.trackInventory && inCart >= activeMatch.product.stockQty) {
        emitScanFeedback('error');
        setLastMatchSource(activeMatch.matchType);
        setScanBanner({ kind: 'out_of_stock', code, product: activeMatch.product });
        pushRecentScan({
          code,
          productName: activeMatch.product.name,
          sku: activeMatch.product.sku,
          status: 'out_of_stock',
          matchSource: activeMatch.matchType,
        });
        return {
          status: 'out_of_stock',
          message: `Out of stock: ${activeMatch.product.name}`,
        };
      }

      const defaultMods = getDefaultModifiers(activeMatch.product);
      const cartKey = addItemToCart(activeMatch.product, defaultMods, '', 1);
      emitScanFeedback('success');
      setLastMatchSource(activeMatch.matchType);
      setScanPulseNonce((n) => n + 1);
      setScanBanner({
        kind: 'matched',
        code,
        product: activeMatch.product,
        cartKey,
        hasModifiers: activeMatch.product.modifierGroups.length > 0,
      });
      pushRecentScan({
        code,
        productName: activeMatch.product.name,
        sku: activeMatch.product.sku,
        status: 'added',
        matchSource: activeMatch.matchType,
      });
      return {
        status: 'matched',
        message: `Added ${activeMatch.product.name} · ${formatCents(activeMatch.product.priceCents, store.currencySymbol)}`,
      };
    },
    [
      activeProducts,
      products,
      cartQtyByProduct,
      isOnline,
      addItemToCart,
      emitScanFeedback,
      pushRecentScan,
      store.currencySymbol,
    ],
  );

  const handleMapVendorBarcode = useCallback(
    async (unknownCode: string, targetProduct: Product) => {
      const updated = await assignVendorBarcodeToProduct({
        storeId: store.id,
        product: targetProduct,
        vendorCode: unknownCode,
        allProducts: products,
      });

      const inCart = cartQtyByProduct.get(updated.id) || 0;
      if (isOnline && updated.trackInventory && inCart >= updated.stockQty) {
        emitScanFeedback('error');
        setLastMatchSource('vendor_barcode');
        setScanBanner({ kind: 'out_of_stock', code: unknownCode, product: updated });
        pushRecentScan({
          code: unknownCode,
          productName: updated.name,
          sku: updated.sku,
          status: 'out_of_stock',
          matchSource: 'vendor_barcode',
        });
        return;
      }

      const defaultMods = getDefaultModifiers(updated);
      const cartKey = addItemToCart(updated, defaultMods, '', 1);
      emitScanFeedback('success');
      setLastMatchSource('vendor_barcode');
      setScanPulseNonce((n) => n + 1);
      setScanBanner({
        kind: 'matched',
        code: unknownCode,
        product: updated,
        cartKey,
        hasModifiers: updated.modifierGroups.length > 0,
      });
      pushRecentScan({
        code: unknownCode,
        productName: updated.name,
        sku: updated.sku,
        status: 'mapped_added',
        matchSource: 'vendor_barcode',
      });
    },
    [
      store.id,
      products,
      cartQtyByProduct,
      isOnline,
      emitScanFeedback,
      addItemToCart,
      pushRecentScan,
    ],
  );

  const anyModalOpen =
    Boolean(modifierProduct) ||
    showCheckout ||
    Boolean(completedOrder) ||
    showCustomerPicker ||
    showParkedCarts ||
    showParkPrompt ||
    quickCreateBarcode !== null ||
    scannerPaused;

  const hasScannerHub = useExternalScanConsumer({
    id: 'register-view',
    enabled: !anyModalOpen,
    priority: 20,
    onScan: (scan) => handleBarcodeScan(scan.code, scan.channel),
  });

  useBarcodeScanner({
    enabled: !hasScannerHub && !anyModalOpen,
    onScan: (code) => handleBarcodeScan(code),
  });

  const notifyVoice = useCallback(
    (kind: VoiceFeedbackState['kind'], message: string, spokenText: string, transcript: string) => {
      setVoiceFeedback({ kind, message, transcript });
      if (!voiceReadbackMuted) {
        speakVoiceConfirmation(spokenText, setIsTtsSpeaking);
      }
    },
    [voiceReadbackMuted],
  );

  const executeVoiceCommand = useCallback(
    (transcript: string) => {
      const intent = parseVoiceCommand(transcript, activeProducts, cart);

      switch (intent.type) {
        case 'stop_voice':
          setVoiceEnabled(false);
          setVoiceFeedback({
            kind: 'info',
            message: 'Voice Command mode turned off.',
            transcript,
          });
          if (!voiceReadbackMuted) {
            speakVoiceConfirmation('Voice commands off', setIsTtsSpeaking);
          }
          return;

        case 'checkout':
          if (cart.length === 0) {
            notifyVoice('error', 'Ticket is empty. Add items before checkout.', 'Ticket is empty', transcript);
            return;
          }
          if (!activeShift) {
            notifyVoice(
              'info',
              'Register shift is closed. Opening shift drawer.',
              'Please open a register shift first',
              transcript,
            );
            onOpenShiftModal();
            return;
          }
          notifyVoice('success', 'Opening checkout.', 'Opening checkout', transcript);
          setCheckoutError(null);
          setShowCheckout(true);
          return;

        case 'clear_ticket':
          setCart([]);
          setDiscountType('none');
          setDiscountRaw('');
          setShowDiscountEditor(false);
          setTaxExempt(false);
          setTipPercentPreset(0);
          setCustomTipRaw('');
          setOrderNote('');
          setShowOrderNote(false);
          setSelectedCustomerId(null);
          setRedeemBlocks(0);
          setShowParkPrompt(false);
          setParkLabelInput('');
          setLastAddedCartKey(null);
          notifyVoice('success', 'Ticket cleared.', 'Ticket cleared', transcript);
          return;

        case 'void_last': {
          if (cart.length === 0) {
            notifyVoice('error', 'Ticket is already empty.', 'Ticket is empty', transcript);
            return;
          }
          const target =
            (lastAddedCartKey && cart.find((c) => c.cartKey === lastAddedCartKey)) ||
            cart[cart.length - 1];
          setCart((prev) => prev.filter((c) => c.cartKey !== target.cartKey));
          setLastAddedCartKey(null);
          notifyVoice(
            'success',
            `Voided ${target.name}.`,
            `Voided ${target.name}`,
            transcript,
          );
          return;
        }

        case 'remove_item': {
          setCart((prev) =>
            prev
              .map((item) =>
                item.cartKey === intent.item.cartKey
                  ? { ...item, qty: item.qty - intent.qty }
                  : item,
              )
              .filter((item) => item.qty > 0),
          );
          notifyVoice(
            'success',
            `Removed ${intent.qty} × ${intent.item.name}.`,
            `Removed ${intent.qty} ${intent.item.name}`,
            transcript,
          );
          return;
        }

        case 'set_tax_exempt':
          setTaxExempt(intent.exempt);
          notifyVoice(
            'success',
            intent.exempt ? 'Tax-exempt applied.' : 'Standard tax restored.',
            intent.exempt ? 'Tax exempt applied' : 'Standard tax applied',
            transcript,
          );
          return;

        case 'set_tip_percent':
          if (
            intent.percent === 0 ||
            intent.percent === 10 ||
            intent.percent === 15 ||
            intent.percent === 20
          ) {
            setTipPercentPreset(intent.percent);
          } else {
            setTipPercentPreset('custom');
            const customCents = Math.round((preTipTotals.taxableBase * intent.percent) / 100);
            setCustomTipRaw((customCents / 100).toFixed(2));
          }
          notifyVoice(
            'success',
            intent.percent === 0 ? 'Tip removed.' : `Applied ${intent.percent}% tip.`,
            intent.percent === 0 ? 'Tip removed' : `Applied ${intent.percent} percent tip`,
            transcript,
          );
          return;

        case 'set_custom_tip_cents':
          setTipPercentPreset('custom');
          setCustomTipRaw((intent.cents / 100).toFixed(2));
          notifyVoice(
            'success',
            `Applied ${formatCents(intent.cents, store.currencySymbol)} tip.`,
            `Applied ${(intent.cents / 100).toFixed(2)} dollar tip`,
            transcript,
          );
          return;

        case 'clear_discount':
          setDiscountType('none');
          setDiscountRaw('');
          notifyVoice('success', 'Discount removed.', 'Discount removed', transcript);
          return;

        case 'set_discount_percent':
          setDiscountType('percent');
          setDiscountRaw(String(intent.percent));
          setShowDiscountEditor(true);
          notifyVoice(
            'success',
            `Applied ${intent.percent}% discount.`,
            `Applied ${intent.percent} percent discount`,
            transcript,
          );
          return;

        case 'set_discount_fixed_cents':
          setDiscountType('fixed');
          setDiscountRaw((intent.cents / 100).toFixed(2));
          setShowDiscountEditor(true);
          notifyVoice(
            'success',
            `Applied ${formatCents(intent.cents, store.currencySymbol)} discount.`,
            `Applied ${(intent.cents / 100).toFixed(2)} dollar discount`,
            transcript,
          );
          return;

        case 'add_item': {
          if (isOnline && intent.product.trackInventory) {
            const inCart = cartQtyByProduct.get(intent.product.id) || 0;
            const available = Math.max(0, intent.product.stockQty - inCart);
            if (available < intent.qty) {
              notifyVoice(
                'error',
                available === 0
                  ? `${intent.product.name} is out of stock.`
                  : `Only ${available} × ${intent.product.name} left in stock.`,
                available === 0
                  ? `${intent.product.name} is out of stock`
                  : `Only ${available} left in stock`,
                transcript,
              );
              return;
            }
          }
          const defaultMods = getDefaultModifiers(intent.product);
          addItemToCart(intent.product, defaultMods, '', intent.qty);
          notifyVoice(
            'success',
            `Added ${intent.qty} × ${intent.product.name}.`,
            `Added ${intent.qty} ${intent.product.name}`,
            transcript,
          );
          return;
        }

        case 'not_found':
          notifyVoice(
            'error',
            `No catalog match for "${intent.query}".`,
            `Could not find ${intent.query}`,
            transcript,
          );
          return;

        case 'not_in_cart':
          notifyVoice(
            'error',
            `"${intent.query}" is not on the ticket.`,
            `${intent.query} is not on the ticket`,
            transcript,
          );
          return;

        case 'unrecognized':
          notifyVoice(
            'info',
            `Couldn't understand "${intent.transcript}".`,
            'Command not recognized',
            transcript,
          );
      }
    },
    [
      activeProducts,
      cart,
      activeShift,
      lastAddedCartKey,
      preTipTotals.taxableBase,
      store.currencySymbol,
      isOnline,
      cartQtyByProduct,
      addItemToCart,
      notifyVoice,
      voiceReadbackMuted,
      onOpenShiftModal,
    ],
  );

  const voicePaused =
    isTtsSpeaking ||
    Boolean(modifierProduct) ||
    showCheckout ||
    Boolean(completedOrder) ||
    showCustomerPicker ||
    showParkedCarts ||
    showParkPrompt ||
    quickCreateBarcode !== null ||
    scannerPaused;

  const speechState = useSpeechRecognition({
    enabled: voiceEnabled,
    paused: voicePaused,
    onCommand: executeVoiceCommand,
  });

  const handleToggleVoiceReadbackMute = () => {
    setVoiceReadbackMuted((prev) => {
      const next = !prev;
      saveVoiceReadbackMuted(next);
      return next;
    });
  };

  const handleToggleMute = useCallback(() => {
    setScannerMuted((prev) => {
      const next = !prev;
      if (!next) {
        primeScannerAudio();
      }
      saveScannerMuted(next);
      return next;
    });
  }, []);

  const handleToggleHaptics = useCallback(() => {
    setScannerHapticsEnabled((prev) => {
      const next = !prev;
      saveScannerHapticsEnabled(next);
      return next;
    });
  }, []);

  const handleProductClick = (product: Product) => {
    const inCart = cartQtyByProduct.get(product.id) || 0;
    if (isOnline && product.trackInventory && inCart >= product.stockQty) {
      return;
    }
    if (product.modifierGroups.length > 0) {
      setEditingModifierCartKey(null);
      setModifierProduct(product);
    } else {
      addItemToCart(product, [], '', 1);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const trimmed = searchQuery.trim();
      const matched = findProductByBarcodeOrSku(products, trimmed);
      const looksLikeCode = /^[a-zA-Z0-9\-_.]{4,}$/.test(trimmed);
      if (matched || looksLikeCode) {
        e.preventDefault();
        handleBarcodeScan(trimmed);
        setSearchQuery('');
      }
    }
  };

  const updateCartQty = (cartKey: string, delta: number) => {
    setCart((prev) => {
      const target = prev.find((i) => i.cartKey === cartKey);
      if (!target) return prev;
      const totalForProduct = prev
        .filter((i) => i.productId === target.productId)
        .reduce((s, i) => s + i.qty, 0);
      if (isOnline && delta > 0 && target.trackInventory && totalForProduct >= target.maxStockQty) {
        return prev;
      }
      return prev
        .map((item) =>
          item.cartKey === cartKey ? { ...item, qty: item.qty + delta } : item,
        )
        .filter((item) => item.qty > 0);
    });
  };

  const clearTicket = () => {
    setCart([]);
    setDiscountType('none');
    setDiscountRaw('');
    setShowDiscountEditor(false);
    setTaxExempt(false);
    setTipPercentPreset(0);
    setCustomTipRaw('');
    setOrderNote('');
    setShowOrderNote(false);
    setSelectedCustomerId(null);
    setRedeemBlocks(0);
    setShowParkPrompt(false);
    setParkLabelInput('');
    setParkError(null);
  };

  const handleParkCurrentTicket = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (cart.length === 0) return;
    setParkingSubmitting(true);
    setParkError(null);
    try {
      const defaultLabel =
        parkLabelInput.trim() ||
        selectedCustomer?.name ||
        orderNote.trim() ||
        `Held Order (${cart.reduce((s, i) => s + i.qty, 0)} items)`;
      await parkRegisterCart(store.id, {
        label: defaultLabel,
        cashierUid,
        cashierName,
        items: cart,
        discountType,
        discountValue,
        taxExempt,
        orderNote,
        customerId: selectedCustomer?.id || null,
        customerName: selectedCustomer?.name || '',
      });
      clearTicket();
    } catch (err) {
      setParkError(err instanceof Error ? err.message : 'Unable to park ticket.');
    } finally {
      setParkingSubmitting(false);
    }
  };

  const handleResumeParkedCart = async (held: ParkedCart) => {
    if (cart.length > 0) {
      await parkRegisterCart(store.id, {
        label: selectedCustomer?.name ? `${selectedCustomer.name} (Auto-held)` : 'Auto-held Ticket',
        cashierUid,
        cashierName,
        items: cart,
        discountType,
        discountValue,
        taxExempt,
        orderNote,
        customerId: selectedCustomer?.id || null,
        customerName: selectedCustomer?.name || '',
      });
    }

    const reconciledItems: CartItem[] = held.items.map((item) => {
      const liveProd = products.find((p) => p.id === item.productId);
      return {
        ...item,
        trackInventory: liveProd ? liveProd.trackInventory : item.trackInventory,
        maxStockQty: liveProd ? liveProd.stockQty : item.maxStockQty,
      };
    });

    setCart(reconciledItems);
    setDiscountType(held.discountType);
    if (held.discountType === 'fixed') {
      setDiscountRaw((held.discountValue / 100).toFixed(2));
      setShowDiscountEditor(true);
    } else if (held.discountType === 'percent') {
      setDiscountRaw(String(held.discountValue));
      setShowDiscountEditor(true);
    } else {
      setDiscountRaw('');
      setShowDiscountEditor(false);
    }
    setTaxExempt(held.taxExempt);
    setOrderNote(held.orderNote);
    setShowOrderNote(Boolean(held.orderNote));
    setSelectedCustomerId(held.customerId || null);
    setRedeemBlocks(0);
    setTipPercentPreset(0);
    setCustomTipRaw('');
    setShowParkPrompt(false);
    setParkLabelInput('');

    await deleteParkedCart(store.id, held.id);
  };

  const handleChargeClick = () => {
    if (cart.length === 0) return;
    if (!activeShift) {
      onOpenShiftModal();
      return;
    }
    setCheckoutError(null);
    setShowCheckout(true);
  };

  const handleConfirmPayment = async (payment: {
    paymentMethod: PaymentMethod;
    cashTenderedCents: number;
    cardPaidCents: number;
    changeDueCents: number;
  }) => {
    if (!activeShift) return;
    setCheckoutSubmitting(true);
    setCheckoutError(null);

    const checkoutPayload: CheckoutPayload = {
      items: cart,
      subtotalCents: totals.subtotalCents,
      discountType,
      discountValue,
      discountCents: totals.discountCents,
      taxRatePercent: totals.effectiveTaxRate,
      taxCents: totals.taxCents,
      tipCents: totals.tipCents,
      totalCents: totals.totalCents,
      paymentMethod: payment.paymentMethod,
      cashTenderedCents: payment.cashTenderedCents,
      cardPaidCents: payment.cardPaidCents,
      changeDueCents: payment.changeDueCents,
      orderNote,
      customerId: selectedCustomer?.id || null,
      customerName: selectedCustomer?.name || '',
      loyaltyPointsEarned,
      loyaltyPointsRedeemed: isOnline ? loyaltyRedemption.pointsToRedeem : 0,
      loyaltyDiscountCents: isOnline ? loyaltyRedemption.discountCents : 0,
    };

    const queueLocally = () => {
      const queued: QueuedOfflineOrder = {
        offlineId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        storeId: store.id,
        shiftId: activeShift.id,
        cashierUid,
        cashierName,
        receiptNumber: generateReceiptNumber(),
        queuedAtMs: Date.now(),
        payload: checkoutPayload,
      };
      const offlineOrder = onQueueOfflineOrder(queued);
      setShowCheckout(false);
      clearTicket();
      setCompletedOrder(offlineOrder);
    };

    if (!isOnline) {
      queueLocally();
      setCheckoutSubmitting(false);
      return;
    }

    try {
      const order = await completeCheckoutTransaction(
        store.id,
        activeShift.id,
        cashierUid,
        cashierName,
        checkoutPayload,
      );
      setShowCheckout(false);
      clearTicket();
      setCompletedOrder(order);
    } catch (err) {
      if (
        (err instanceof Error && err.message === 'OFFLINE_NETWORK_ERROR') ||
        isOfflineNetworkError(err)
      ) {
        queueLocally();
      } else {
        setCheckoutError(err instanceof Error ? err.message : 'Checkout failed.');
      }
    } finally {
      setCheckoutSubmitting(false);
    }
  };

  const handleSeedStarter = async () => {
    setSeeding(true);
    try {
      await seedStarterCatalog(store.id);
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Left/Center Product Catalog */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0 p-6 gap-5 overflow-y-auto">
        {!activeShift && (
          <div className="px-4 py-3 rounded-xl glass-panel border border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#CBD5E1]">
              Register drawer is closed. Open a shift with your starting float to ring up sales.
            </p>
            <button
              type="button"
              onClick={onOpenShiftModal}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              Open Register Shift
            </button>
          </div>
        )}

        {/* Search + Scanner Controls + Category Filter Row */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-1 min-w-[280px]">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search item or scan SKU / barcode..."
                className="w-full pl-10 pr-4 py-2.5 rounded-lg glass-panel border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div
              role="group"
              aria-label="Register workspace mode"
              className="inline-flex items-center p-1 rounded-lg glass-panel border shrink-0"
            >
              <button
                type="button"
                data-testid="register-mode-catalog"
                aria-pressed={registerMode === 'catalog'}
                onClick={() => setRegisterMode('catalog')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  registerMode === 'catalog'
                    ? 'bg-[#242936] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>Catalog Grid</span>
              </button>
              <button
                type="button"
                data-testid="register-mode-scan"
                aria-pressed={registerMode === 'scan'}
                onClick={() => {
                  primeScannerAudio();
                  setRegisterMode('scan');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  registerMode === 'scan'
                    ? 'bg-emerald-500/15 border border-emerald-500/50 text-emerald-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <ScanBarcode className="w-3.5 h-3.5 shrink-0" />
                <span>Scan Mode</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setVoiceEnabled((prev) => !prev);
                setVoiceFeedback(null);
              }}
              className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                voiceEnabled
                  ? 'bg-sage-500/15 backdrop-blur-md border-sage-500 text-sage-300'
                  : 'glass-panel hover:border-sage-500/60 text-[#F1F5F9]'
              }`}
              title="Toggle hands-free Voice Command mode"
            >
              {voiceEnabled ? (
                <Mic className="w-4 h-4 text-sage-400 shrink-0" />
              ) : (
                <MicOff className="w-4 h-4 text-[#94A3B8] shrink-0" />
              )}
              <span>Voice Command</span>
            </button>

            <button
              type="button"
              onClick={handleToggleMute}
              className={`p-2.5 rounded-lg glass-panel border transition-colors cursor-pointer shrink-0 ${
                scannerMuted ? 'text-[#64748B] hover:text-[#CBD5E1]' : 'text-amber-400 hover:border-amber-500/60'
              }`}
              aria-label={scannerMuted ? 'Unmute scanner beep' : 'Mute scanner beep'}
              title={scannerMuted ? 'Scanner beep muted' : 'Scanner beep enabled'}
            >
              {scannerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          {registerMode === 'catalog' && (
            <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border overflow-x-auto">
              {categories.map((cat) => {
                const catAccent = getCategoryAccentStyle(cat);
                const isSelected = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`relative px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isSelected
                        ? catAccent.activeTab
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {voiceEnabled && (
          <VoiceCommandBar
            status={speechState.status}
            isSpeaking={isTtsSpeaking}
            errorMessage={speechState.errorMessage}
            interimTranscript={speechState.interimTranscript}
            feedback={voiceFeedback}
            readbackMuted={voiceReadbackMuted}
            onToggleReadbackMute={handleToggleVoiceReadbackMute}
            onRunTextCommand={executeVoiceCommand}
            onClose={() => setVoiceEnabled(false)}
          />
        )}

        {/* Scan Result Banner (Catalog Grid mode) */}
        {registerMode === 'catalog' && scanBanner && (
          <div
            className={`px-4 py-2.5 rounded-xl glass-panel border flex flex-wrap items-center justify-between gap-3 text-xs ${
              scanBanner.kind === 'matched'
                ? 'border-sage-500/50 text-[#F1F5F9]'
                : scanBanner.kind === 'unknown'
                  ? 'border-amber-500/60 text-[#F1F5F9]'
                  : 'border-red-500/50 text-red-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {scanBanner.kind === 'matched' ? (
                <CheckCircle2 className="w-4 h-4 text-sage-400 shrink-0" />
              ) : (
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 ${
                    scanBanner.kind === 'unknown' ? 'text-amber-400' : 'text-red-400'
                  }`}
                />
              )}

              {scanBanner.kind === 'matched' && (
                <p className="truncate">
                  Added <span className="font-semibold">{scanBanner.product.name}</span>
                  <span className="text-[#64748B] mx-1.5">·</span>
                  <span className="font-mono text-[#94A3B8]">{scanBanner.code}</span>
                  <span className="text-[#64748B] mx-1.5">·</span>
                  <span className="font-mono tabular-nums text-sage-300">
                    {formatCents(scanBanner.product.priceCents, store.currencySymbol)}
                  </span>
                  {lastExternalChannel && (
                    <>
                      <span className="text-[#64748B] mx-1.5">·</span>
                      <span className="text-[#94A3B8]">
                        via {getExternalScanChannelLabel(lastExternalChannel)}
                      </span>
                    </>
                  )}
                </p>
              )}

              {scanBanner.kind === 'unknown' && (
                <p className="truncate">
                  No catalog match for barcode{' '}
                  <span className="font-mono text-amber-400">{scanBanner.code}</span>
                  {lastExternalChannel && (
                    <span className="text-[#94A3B8]">
                      {' '}· via {getExternalScanChannelLabel(lastExternalChannel)}
                    </span>
                  )}
                </p>
              )}

              {scanBanner.kind === 'out_of_stock' && (
                <p className="truncate">
                  Out of stock: <span className="font-semibold">{scanBanner.product.name}</span> (
                  <span className="font-mono tabular-nums">{scanBanner.product.stockQty}</span> remaining)
                </p>
              )}

              {scanBanner.kind === 'inactive' && (
                <p className="truncate">
                  <span className="font-semibold">{scanBanner.product.name}</span> is currently hidden in Inventory.
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {scanBanner.kind === 'matched' && scanBanner.hasModifiers && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingModifierCartKey(scanBanner.cartKey);
                    setModifierProduct(scanBanner.product);
                  }}
                  className="px-2.5 py-1 rounded-md bg-[#171B23] border border-[#242936] hover:border-sage-500/60 text-xs font-medium text-sage-300 cursor-pointer whitespace-nowrap"
                >
                  Change Options
                </button>
              )}

              {scanBanner.kind === 'unknown' && canManageCatalog && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      primeScannerAudio();
                      setRegisterMode('scan');
                    }}
                    className="px-3 py-1 rounded-md glass-surface border border-amber-500/50 text-amber-300 hover:bg-amber-500/10 font-medium text-xs cursor-pointer whitespace-nowrap"
                  >
                    Map to Existing SKU
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickCreateBarcode(scanBanner.code)}
                    className="px-3 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                  >
                    Quick-Create Product
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setScanBanner(null)}
                className="p-1 rounded text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                aria-label="Dismiss scan message"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Dedicated Barcode Scan Mode OR Catalog Grid */}
        {registerMode === 'scan' ? (
          <RegisterScanWorkspace
            store={store}
            activeProducts={activeProducts}
            cartQtyByProduct={cartQtyByProduct}
            isOnline={isOnline}
            canManageCatalog={canManageCatalog}
            scannerMuted={scannerMuted}
            hapticsEnabled={scannerHapticsEnabled}
            liveScanResult={scanBanner}
            lastMatchSource={lastMatchSource}
            scanPulseNonce={scanPulseNonce}
            recentScans={recentScans}
            onToggleMute={handleToggleMute}
            onToggleHaptics={handleToggleHaptics}
            onScan={handleBarcodeScan}
            onMapVendorBarcode={handleMapVendorBarcode}
            onEditModifiers={(product, cartKey) => {
              setEditingModifierCartKey(cartKey);
              setModifierProduct(product);
            }}
            onQuickCreate={
              canManageCatalog ? (code) => setQuickCreateBarcode(code) : undefined
            }
            onExitScanMode={handleExitScanMode}
          />
        ) : activeProducts.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center border border-dashed border-[#242936] rounded-xl p-10 text-center space-y-4">
            <ShoppingBag className="w-8 h-8 text-[#64748B]" />
            <div className="space-y-1 max-w-sm">
              <h3 className="text-base font-semibold text-[#F1F5F9]">No products in your catalog</h3>
              <p className="text-xs text-[#94A3B8]">
                {canManageCatalog
                  ? 'Load our curated 8-item boutique starter catalog or add products in the Inventory tab.'
                  : 'Ask your store manager or owner to add catalog items.'}
              </p>
            </div>
            {canManageCatalog && !store.seededStarterCatalog && (
              <button
                type="button"
                onClick={handleSeedStarter}
                disabled={seeding}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {seeding ? 'Loading Catalog...' : 'Load Boutique Starter Catalog'}
              </button>
            )}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center border border-[#242936] rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#F1F5F9]">No matching products</p>
            <p className="text-xs text-[#94A3B8]">Try clearing your search or switching category.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 pb-4">
            {filteredProducts.map((product) => {
              const inCart = cartQtyByProduct.get(product.id) || 0;
              const remaining = product.trackInventory
                ? Math.max(0, product.stockQty - inCart)
                : 999;
              const outOfStock = isOnline && product.trackInventory && remaining === 0;
              const lowStock =
                product.trackInventory &&
                remaining > 0 &&
                product.stockQty <= product.lowStockThreshold;
              const catAccent = getCategoryAccentStyle(product.category);

              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => handleProductClick(product)}
                  disabled={outOfStock}
                  className={`group text-left rounded-xl glass-panel border overflow-hidden transition-colors flex flex-col ${
                    outOfStock
                      ? 'opacity-50 cursor-not-allowed'
                      : `${catAccent.hoverBorder} cursor-pointer`
                  }`}
                >
                  <div className="aspect-[4/3] w-full relative">
                    <ProductVisual
                      imageUrl={product.imageUrl}
                      name={product.name}
                      category={product.category}
                      sku={product.sku}
                      className="w-full h-full"
                    />
                    {inCart > 0 && (
                      <span
                        className={`absolute top-2.5 right-2.5 px-2 py-0.5 rounded font-mono text-xs font-semibold tabular-nums ${catAccent.bgSolidText}`}
                      >
                        {inCart}
                      </span>
                    )}
                  </div>

                  <div className="p-3.5 space-y-1.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-[#64748B] truncate">
                        <span className={`font-medium truncate ${catAccent.text}`}>
                          {product.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        {!product.trackInventory ? (
                          <span>Service</span>
                        ) : product.stockQty === 0 && !isOnline ? (
                          <span className="text-amber-400 font-medium">0 cached · Sellable offline</span>
                        ) : outOfStock ? (
                          <span className="text-red-400 font-medium">Out of stock</span>
                        ) : lowStock ? (
                          <span className="text-amber-400 font-medium tabular-nums">
                            Low · {remaining} left
                          </span>
                        ) : (
                          <span className="tabular-nums">{remaining} in stock</span>
                        )}
                      </div>
                      <h3 className="text-sm font-medium text-[#F1F5F9] line-clamp-2 leading-snug">
                        {product.name}
                      </h3>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-sm font-mono font-semibold tabular-nums text-[#F1F5F9]">
                        {formatCents(product.priceCents, store.currencySymbol)}
                      </span>
                      {product.modifierGroups.length > 0 && (
                        <span className="text-[11px] text-[#64748B]">Options</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Right Ticket & Payment Panel */}
      <aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 glass-panel border-t lg:border-t-0 lg:border-l flex flex-col min-h-0">
        {/* Ticket Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-[#F1F5F9] truncate">Current Ticket</h2>
            <span className="text-xs font-mono tabular-nums text-[#64748B] shrink-0">
              ({cart.reduce((s, i) => s + i.qty, 0)})
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowParkedCarts(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer whitespace-nowrap ${
                parkedCarts.length > 0
                  ? 'border-amber-500/50 text-amber-300 bg-amber-500/10'
                  : 'border-[#242936] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
              title="View parked open tickets"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Parked</span>
              {parkedCarts.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-slate-950 font-mono text-[10px] font-bold tabular-nums">
                  {parkedCarts.length}
                </span>
              )}
            </button>

            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setParkLabelInput(selectedCustomer?.name || '');
                  setParkError(null);
                  setShowParkPrompt((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  showParkPrompt
                    ? 'border-amber-500 text-amber-300 bg-amber-500/10'
                    : 'border-[#242936] text-[#94A3B8] hover:text-amber-300'
                }`}
                title="Park ticket on hold"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                <span>Park</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowOrderNote((v) => !v)}
              className={`p-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                showOrderNote || orderNote
                  ? 'border-terracotta-500/60 text-terracotta-300 bg-terracotta-500/10'
                  : 'border-[#242936] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
              title="Order note"
            >
              <StickyNote className="w-3.5 h-3.5" />
            </button>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={clearTicket}
                className="text-xs text-[#94A3B8] hover:text-red-400 transition-colors cursor-pointer whitespace-nowrap pl-1"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Park Ticket Inline Prompt */}
        {showParkPrompt && cart.length > 0 && (
          <form
            onSubmit={handleParkCurrentTicket}
            className="px-5 py-3 border-b border-white/[0.08] glass-inset space-y-2"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={parkLabelInput}
                onChange={(e) => setParkLabelInput(e.target.value)}
                maxLength={SCHEMA_LIMITS.PARKED_LABEL_MAX}
                placeholder="Customer name, table, or hold label..."
                autoFocus
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/[0.08] text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={parkingSubmitting}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
              >
                {parkingSubmitting ? 'Saving...' : 'Hold'}
              </button>
              <button
                type="button"
                onClick={() => setShowParkPrompt(false)}
                className="p-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                aria-label="Cancel parking"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {parkError && <p className="text-[11px] text-red-400">{parkError}</p>}
          </form>
        )}

        {/* Customer Attachment Bar */}
        <div className="px-5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-white/[0.02]">
          {selectedCustomer ? (
            <>
              <button
                type="button"
                onClick={() => setShowCustomerPicker(true)}
                className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
              >
                <Users className="w-3.5 h-3.5 text-sage-400 shrink-0" />
                <span className="text-xs font-medium text-[#F1F5F9] truncate group-hover:text-sage-300">
                  {selectedCustomer.name}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-sage-400 shrink-0">
                  {selectedCustomer.pointsBalance.toLocaleString()} pts
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedCustomerId(null);
                  setRedeemBlocks(0);
                }}
                className="p-1 rounded text-[#64748B] hover:text-red-400 cursor-pointer shrink-0"
                aria-label="Detach customer"
                title="Detach customer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowCustomerPicker(true)}
              className="w-full flex items-center justify-between gap-2 text-xs text-[#94A3B8] hover:text-sage-300 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <UserPlus className="w-3.5 h-3.5 text-sage-400" />
                Attach Customer (Loyalty &amp; History)
              </span>
              <span className="text-[11px] text-[#64748B] font-mono">
                {customers.length}
              </span>
            </button>
          )}
        </div>

        {/* Optional Order Note */}
        {showOrderNote && (
          <div className="px-5 py-3 border-b border-white/[0.08] glass-inset">
            <input
              type="text"
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              maxLength={300}
              placeholder="Receipt note, gift note, or special instructions..."
              className="w-full px-3 py-2 rounded-lg bg-[#090B0E]/80 border border-white/[0.08] text-xs text-[#F1F5F9] focus:outline-none focus:border-terracotta-500"
            />
          </div>
        )}

        {/* Line Items */}
        <div className="flex-1 overflow-y-auto px-5 py-3 divide-y divide-[#242936]/70">
          {cart.length === 0 ? (
            <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center py-8 space-y-1.5">
              <p className="text-sm font-medium text-[#94A3B8]">Ticket is empty</p>
              <p className="text-xs text-[#64748B]">
                Select items from the catalog or scan a barcode / SKU to start a sale.
              </p>
            </div>
          ) : (
            cart.map((item) => {
              const unitPrice = computeCartUnitPriceCents(item);
              const lineTotal = unitPrice * item.qty;
              return (
                <div key={item.cartKey} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#F1F5F9] leading-snug">
                        {item.name}
                      </p>
                      {item.selectedModifiers.length > 0 && (
                        <p className="text-xs text-[#94A3B8] mt-0.5">
                          {item.selectedModifiers.map((m) => m.optionLabel).join(' · ')}
                        </p>
                      )}
                      {item.note && (
                        <p className="text-xs text-terracotta-300/90 mt-0.5">Note: {item.note}</p>
                      )}
                    </div>
                    <span className="text-sm font-mono font-medium tabular-nums text-[#F1F5F9] shrink-0">
                      {formatCents(lineTotal, store.currencySymbol)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono tabular-nums text-[#64748B]">
                      {formatCents(unitPrice, store.currencySymbol)} each
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.cartKey, -1)}
                        className="w-7 h-7 rounded bg-[#171B23] border border-[#242936] flex items-center justify-center text-[#CBD5E1] hover:border-[#363E52] cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-7 text-center text-xs font-mono tabular-nums text-[#F1F5F9]">
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.cartKey, 1)}
                        className="w-7 h-7 rounded bg-[#171B23] border border-[#242936] flex items-center justify-center text-[#CBD5E1] hover:border-[#363E52] cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) => prev.filter((c) => c.cartKey !== item.cartKey))
                        }
                        className="ml-1 w-7 h-7 rounded text-[#64748B] hover:text-red-400 flex items-center justify-center cursor-pointer"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Adjustments & Totals Footer */}
        <div className="border-t border-white/[0.08] glass-inset p-5 space-y-4">
          {/* Discount & Tax Controls */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowDiscountEditor((v) => !v)}
              className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                totals.discountCents > 0
                  ? 'text-sage-400 font-medium'
                  : 'text-[#94A3B8] hover:text-sage-300'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              {totals.discountCents > 0
                ? `Discount (-${formatCents(totals.discountCents, store.currencySymbol)})`
                : 'Add Discount'}
            </button>

            <button
              type="button"
              onClick={() => setTaxExempt((v) => !v)}
              className={`transition-colors cursor-pointer whitespace-nowrap ${
                taxExempt ? 'text-terracotta-300 font-medium' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {taxExempt ? 'Tax-Exempt Applied' : `Tax (${store.taxRatePercent}%)`}
            </button>
          </div>

          {showDiscountEditor && (
            <div className="p-3 rounded-lg glass-surface border space-y-2.5">
              <div className="grid grid-cols-3 gap-1.5">
                {(['none', 'percent', 'fixed'] as DiscountType[]).map((dt) => (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => {
                      setDiscountType(dt);
                      if (dt === 'none') setDiscountRaw('');
                    }}
                    className={`py-1.5 rounded text-xs font-medium capitalize cursor-pointer ${
                      discountType === dt
                        ? 'bg-sage-500 text-slate-950 font-semibold'
                        : 'bg-[#090B0E] text-[#94A3B8] border border-[#242936]'
                    }`}
                  >
                    {dt === 'none' ? 'None' : dt === 'percent' ? '% Off' : `${store.currencySymbol} Off`}
                  </button>
                ))}
              </div>
              {discountType !== 'none' && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step={discountType === 'percent' ? '1' : '0.01'}
                    min="0"
                    value={discountRaw}
                    onChange={(e) => setDiscountRaw(e.target.value)}
                    placeholder={discountType === 'percent' ? 'e.g. 15' : 'e.g. 10.00'}
                    className="flex-1 px-3 py-1.5 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                  />
                  {discountType === 'percent' && (
                    <div className="flex gap-1">
                      {[10, 15, 20].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => setDiscountRaw(String(pct))}
                          className="px-2 py-1.5 rounded bg-[#171B23] border border-[#242936] text-[11px] font-mono text-[#CBD5E1] hover:border-sage-500/60 cursor-pointer"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Tip Presets */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span>Tip</span>
              <span className="font-mono tabular-nums text-[#F1F5F9]">
                {formatCents(totals.tipCents, store.currencySymbol)}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {([0, 10, 15, 20, 'custom'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTipPercentPreset(preset)}
                  className={`py-1.5 rounded text-xs font-mono transition-colors cursor-pointer whitespace-nowrap ${
                    tipPercentPreset === preset
                      ? 'bg-[#242936] text-sage-300 border border-sage-500/50'
                      : 'bg-[#11141A] border border-[#242936] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {preset === 'custom' ? 'Custom' : `${preset}%`}
                </button>
              ))}
            </div>
            {tipPercentPreset === 'custom' && (
              <input
                type="number"
                step="0.01"
                min="0"
                value={customTipRaw}
                onChange={(e) => setCustomTipRaw(e.target.value)}
                placeholder={`Custom tip (${store.currencySymbol})`}
                className="w-full px-3 py-1.5 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-sage-500"
              />
            )}
          </div>

          {/* Loyalty Reward Controls */}
          {selectedCustomer && loyaltyConfig.enabled && cart.length > 0 && (
            <div className="p-2.5 rounded-lg glass-surface border space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-sage-300">
                  <Award className="w-3.5 h-3.5 text-sage-400" />
                  Loyalty ({selectedCustomer.pointsBalance.toLocaleString()} pts)
                </span>
                <span className="font-mono text-[11px] text-sage-400">
                  +{loyaltyPointsEarned} pts on sale
                </span>
              </div>

              {!isOnline ? (
                <p className="text-[11px] text-amber-400">
                  Offline mode: points redemption paused; earned points will credit upon sync.
                </p>
              ) : maxRedeemBlocks > 0 ? (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] text-[#94A3B8]">
                    {loyaltyConfig.redeemPointsBlock} pts ={' '}
                    {formatCents(loyaltyConfig.redeemValueCents, store.currencySymbol)} off
                  </span>
                  <div className="flex items-center gap-1.5">
                    {loyaltyRedemption.blocksApplied > 0 ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setRedeemBlocks((b) => Math.max(0, b - 1))}
                          className="w-6 h-6 rounded bg-[#090B0E] border border-white/10 flex items-center justify-center text-[#CBD5E1] cursor-pointer"
                          aria-label="Decrease redeemed reward blocks"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="text-[11px] font-mono text-sage-300 px-1">
                          -{formatCents(loyaltyRedemption.discountCents, store.currencySymbol)}
                        </span>
                        <button
                          type="button"
                          disabled={loyaltyRedemption.blocksApplied >= maxRedeemBlocks}
                          onClick={() => setRedeemBlocks((b) => Math.min(maxRedeemBlocks, b + 1))}
                          className="w-6 h-6 rounded bg-[#090B0E] border border-white/10 disabled:opacity-35 flex items-center justify-center text-[#CBD5E1] cursor-pointer"
                          aria-label="Increase redeemed reward blocks"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRedeemBlocks(1)}
                        className="px-2.5 py-1 rounded bg-sage-500 hover:bg-sage-400 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                      >
                        Redeem {formatCents(loyaltyConfig.redeemValueCents, store.currencySymbol)}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-[#64748B]">
                  Need {loyaltyConfig.redeemPointsBlock} pts to redeem{' '}
                  {formatCents(loyaltyConfig.redeemValueCents, store.currencySymbol)} off.
                </p>
              )}
            </div>
          )}

          {/* Numeric Summary */}
          <div className="space-y-1 text-xs pt-2 border-t border-[#242936]">
            <div className="flex justify-between text-[#94A3B8]">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatCents(totals.subtotalCents, store.currencySymbol)}
              </span>
            </div>
            {totals.manualDiscountCents > 0 && (
              <div className="flex justify-between text-sage-400">
                <span>Discount</span>
                <span className="font-mono tabular-nums">
                  -{formatCents(totals.manualDiscountCents, store.currencySymbol)}
                </span>
              </div>
            )}
            {totals.loyaltyDiscountCents > 0 && (
              <div className="flex justify-between text-sage-400">
                <span>Loyalty Reward ({loyaltyRedemption.pointsToRedeem} pts)</span>
                <span className="font-mono tabular-nums">
                  -{formatCents(totals.loyaltyDiscountCents, store.currencySymbol)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-[#94A3B8]">
              <span>Tax ({totals.effectiveTaxRate}%)</span>
              <span className="font-mono tabular-nums">
                {formatCents(totals.taxCents, store.currencySymbol)}
              </span>
            </div>
            <div className="flex justify-between items-baseline pt-2 text-base font-semibold text-[#F1F5F9]">
              <span>Total</span>
              <span className="text-xl font-mono tabular-nums">
                {formatCents(totals.totalCents, store.currencySymbol)}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleChargeClick}
            disabled={cart.length === 0}
            className="w-full py-3.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
          >
            {cart.length === 0
              ? 'Select Items to Charge'
              : `Charge ${formatCents(totals.totalCents, store.currencySymbol)}`}
          </button>
        </div>
      </aside>

      {modifierProduct && (
        <ModifierModal
          product={modifierProduct}
          currencySymbol={store.currencySymbol}
          isOnline={isOnline}
          onClose={() => {
            setModifierProduct(null);
            setEditingModifierCartKey(null);
          }}
          onConfirm={(mods, note, qty) => {
            const newCartKey = addItemToCart(
              modifierProduct,
              mods,
              note,
              qty,
              editingModifierCartKey,
            );
            if (editingModifierCartKey) {
              setScanBanner((prev) =>
                prev && prev.kind === 'matched' ? { ...prev, cartKey: newCartKey } : prev,
              );
            }
            setModifierProduct(null);
            setEditingModifierCartKey(null);
          }}
        />
      )}

      {canManageCatalog && quickCreateBarcode !== null && (
        <ProductEditorModal
          storeId={store.id}
          currencySymbol={store.currencySymbol}
          defaultLowStock={store.lowStockDefault}
          product={null}
          existingProducts={products}
          initialBarcode={quickCreateBarcode}
          staffUid={cashierUid}
          staffName={cashierName}
          onSaved={(created) => {
            if (created.active) {
              const code = created.barcode || created.sku;
              const defaultMods = getDefaultModifiers(created);
              const cartKey = addItemToCart(created, defaultMods, '', 1);
              emitScanFeedback('success');
              setLastMatchSource('barcode');
              setScanPulseNonce((n) => n + 1);
              setScanBanner({
                kind: 'matched',
                code,
                product: created,
                cartKey,
                hasModifiers: created.modifierGroups.length > 0,
              });
              pushRecentScan({
                code,
                productName: created.name,
                sku: created.sku,
                status: 'mapped_added',
                matchSource: 'barcode',
              });
            } else {
              setScanBanner(null);
            }
          }}
          onClose={() => setQuickCreateBarcode(null)}
        />
      )}

      {showCheckout && (
        <CheckoutModal
          totalCents={totals.totalCents}
          currencySymbol={store.currencySymbol}
          submitting={checkoutSubmitting}
          error={checkoutError}
          onClose={() => setShowCheckout(false)}
          onConfirmPayment={handleConfirmPayment}
        />
      )}

      {completedOrder && (
        <ReceiptModal
          order={completedOrder}
          store={store}
          onClose={() => setCompletedOrder(null)}
        />
      )}

      {showCustomerPicker && (
        <CustomerPickerModal
          storeId={store.id}
          currencySymbol={store.currencySymbol}
          customers={customers}
          selectedCustomerId={selectedCustomerId}
          isOnline={isOnline}
          onSelect={(customer) => {
            setSelectedCustomerId(customer.id);
            setRedeemBlocks(0);
          }}
          onClearSelection={() => {
            setSelectedCustomerId(null);
            setRedeemBlocks(0);
          }}
          onClose={() => setShowCustomerPicker(false)}
        />
      )}

      {showParkedCarts && (
        <ParkedCartsModal
          store={store}
          parkedCarts={parkedCarts}
          isOnline={isOnline}
          onResume={handleResumeParkedCart}
          onDiscard={(cartId) => deleteParkedCart(store.id, cartId)}
          onClose={() => setShowParkedCarts(false)}
        />
      )}
    </div>
  );
}
