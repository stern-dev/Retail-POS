import { ModifierGroup } from '../types/pos';

export interface StarterProductSeed {
  sku: string;
  name: string;
  category: string;
  priceCents: number;
  stockQty: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  imageUrl: string;
  modifierGroups: ModifierGroup[];
  active: boolean;
}

export const STUDIO_IMAGE_PRESETS = [
  {
    label: 'Stoneware Ceramic Vase',
    url: '/src/assets/images/product_ceramic_vase_1796498744725.jpg',
  },
  {
    label: 'Washed Linen Overshirt',
    url: '/src/assets/images/product_linen_overshirt_1796498745022.jpg',
  },
  {
    label: 'Smoked Amber Candle',
    url: '/src/assets/images/product_amber_candle_1796498745773.jpg',
  },
  {
    label: 'Espresso Leather Tote',
    url: '/src/assets/images/product_leather_tote_1796498747043.jpg',
  },
  {
    label: 'Machined Brass Pen',
    url: '/src/assets/images/product_brass_pen_1796498746342.jpg',
  },
  {
    label: 'Herringbone Merino Scarf',
    url: '/src/assets/images/product_merino_scarf_1796498747397.jpg',
  },
] as const;

export const STARTER_CATALOG: StarterProductSeed[] = [
  {
    sku: 'APP-0104',
    name: 'Washed Linen Overshirt',
    category: 'Apparel',
    priceCents: 14800,
    stockQty: 14,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '/src/assets/images/product_linen_overshirt_1796498745022.jpg',
    modifierGroups: [
      {
        id: 'size',
        name: 'Size',
        required: true,
        options: [
          { id: 's', label: 'Small', priceDeltaCents: 0 },
          { id: 'm', label: 'Medium', priceDeltaCents: 0 },
          { id: 'l', label: 'Large', priceDeltaCents: 0 },
          { id: 'xl', label: 'X-Large', priceDeltaCents: 0 },
        ],
      },
      {
        id: 'tailoring',
        name: 'Tailoring & Gift',
        required: false,
        options: [
          { id: 'none', label: 'Standard Finish', priceDeltaCents: 0 },
          { id: 'sleeve', label: 'Sleeve Hemming', priceDeltaCents: 1800 },
          { id: 'gift', label: 'Linen Gift Wrap', priceDeltaCents: 600 },
        ],
      },
    ],
    active: true,
  },
  {
    sku: 'ACC-0208',
    name: 'Espresso Leather Tote',
    category: 'Accessories',
    priceCents: 28500,
    stockQty: 5,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '/src/assets/images/product_leather_tote_1796498747043.jpg',
    modifierGroups: [
      {
        id: 'monogram',
        name: 'Personalization',
        required: false,
        options: [
          { id: 'plain', label: 'No Monogram', priceDeltaCents: 0 },
          { id: 'blind', label: 'Blind Deboss Monogram', priceDeltaCents: 2000 },
          { id: 'gold', label: 'Brass Foil Monogram', priceDeltaCents: 2500 },
        ],
      },
    ],
    active: true,
  },
  {
    sku: 'HOM-0312',
    name: 'Stoneware Amphora Vase',
    category: 'Home',
    priceCents: 9200,
    stockQty: 8,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '/src/assets/images/product_ceramic_vase_1796498744725.jpg',
    modifierGroups: [
      {
        id: 'packaging',
        name: 'Packaging',
        required: false,
        options: [
          { id: 'standard', label: 'Kraft Box', priceDeltaCents: 0 },
          { id: 'crate', label: 'Padded Gift Crate', priceDeltaCents: 800 },
        ],
      },
    ],
    active: true,
  },
  {
    sku: 'APO-0419',
    name: 'Smoked Amber Candle 12oz',
    category: 'Apothecary',
    priceCents: 4400,
    stockQty: 22,
    lowStockThreshold: 6,
    trackInventory: true,
    imageUrl: '/src/assets/images/product_amber_candle_1796498745773.jpg',
    modifierGroups: [
      {
        id: 'scent',
        name: 'Fragrance Note',
        required: true,
        options: [
          { id: 'amber', label: 'Smoked Amber & Oakmoss', priceDeltaCents: 0 },
          { id: 'cedar', label: 'Black Cedar & Vetiver', priceDeltaCents: 0 },
          { id: 'fig', label: 'Wild Fig & Bergamot', priceDeltaCents: 0 },
        ],
      },
    ],
    active: true,
  },
  {
    sku: 'STA-0501',
    name: 'Machined Brass Pen',
    category: 'Accessories',
    priceCents: 7800,
    stockQty: 3,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '/src/assets/images/product_brass_pen_1796498746342.jpg',
    modifierGroups: [
      {
        id: 'refill',
        name: 'Ink Cartridge',
        required: true,
        options: [
          { id: 'black', label: 'Archival Black 0.5mm', priceDeltaCents: 0 },
          { id: 'blue', label: 'Midnight Blue 0.7mm', priceDeltaCents: 0 },
          { id: 'extra', label: '+2 Spare Refills', priceDeltaCents: 1200 },
        ],
      },
    ],
    active: true,
  },
  {
    sku: 'APP-0615',
    name: 'Herringbone Merino Scarf',
    category: 'Apparel',
    priceCents: 11500,
    stockQty: 11,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '/src/assets/images/product_merino_scarf_1796498747397.jpg',
    modifierGroups: [
      {
        id: 'color',
        name: 'Weave Color',
        required: true,
        options: [
          { id: 'charcoal', label: 'Charcoal / Oatmeal', priceDeltaCents: 0 },
          { id: 'espresso', label: 'Espresso / Slate', priceDeltaCents: 0 },
        ],
      },
    ],
    active: true,
  },
  {
    sku: 'APO-0703',
    name: 'Cedar & Bergamot Hand Wash',
    category: 'Apothecary',
    priceCents: 3600,
    stockQty: 18,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [
      {
        id: 'size',
        name: 'Bottle Volume',
        required: true,
        options: [
          { id: '300ml', label: '300ml Amber Glass', priceDeltaCents: 0 },
          { id: '500ml', label: '500ml Refill Pouch', priceDeltaCents: 1400 },
        ],
      },
    ],
    active: true,
  },
  {
    sku: 'SRV-0900',
    name: 'Signature Boutique Gift Wrap',
    category: 'Services',
    priceCents: 600,
    stockQty: 99,
    lowStockThreshold: 10,
    trackInventory: false,
    imageUrl: '',
    modifierGroups: [
      {
        id: 'ribbon',
        name: 'Ribbon & Card',
        required: true,
        options: [
          { id: 'wax', label: 'Black Linen + Wax Seal', priceDeltaCents: 0 },
          { id: 'brass', label: 'Oatmeal Twine + Brass Tag', priceDeltaCents: 200 },
        ],
      },
    ],
    active: true,
  },
];
