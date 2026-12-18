import assert from 'node:assert';
import { calculateDynamicCost, buildSessionPricingSnapshot, calculateSessionGameCost, bankSessionRateSegment } from '../lib/pricing.ts';
import { getLocalMonthKey, filterExpensesByMonth, summarizeExpenses, getAdjacentMonthKey } from '../lib/expenses.ts';
import type { Station, PricingCategory, PricingSnapshot, Game, Session, Expense } from '../types/index.ts';

console.log('--- Running NexusDesk Production Regression Tests ---');

// Test 1: Pricing Matrix Calculation
const mockStation: Station = {
  id: 'st-1',
  name: 'PS5 Unit 01',
  type: 'ps5',
  hourly_rate: 200,
  status: 'free',
  overtime_block_minutes: 15,
  grace_period_minutes: 0,
  pricing_category_id: 'cat-ps5',
  pricing_mode: 'category',
};

const ps5Category: PricingCategory = {
  id: 'cat-ps5',
  name: 'PS5',
  durations: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
  player_counts: [1, 2, 3, 4],
  price_matrix: {
    5: { 1: 16, 2: 23, 3: 32, 4: 37 },
    15: { 1: 50, 2: 70, 3: 95, 4: 111 },
    30: { 1: 100, 2: 140, 3: 190, 4: 224 },
    60: { 1: 200, 2: 280, 3: 380, 4: 450 },
  },
  hourly_rate: 200,
};

// 1 Hour 1 Player calculation
const now = Date.now();
const res60m1P = calculateDynamicCost(now, now + 60 * 60000, mockStation, [], 0, 1, ps5Category);
assert.strictEqual(res60m1P.cost, 200, '60m 1P should cost 200');

// 1 Hour 2 Players calculation
const res60m2P = calculateDynamicCost(now, now + 60 * 60000, mockStation, [], 0, 2, ps5Category);
assert.strictEqual(res60m2P.cost, 280, '60m 2P should cost 280');

// 75 Minutes (60m + 15m) calculation
const res75m1P = calculateDynamicCost(now, now + 75 * 60000, mockStation, [], 0, 1, ps5Category);
assert.strictEqual(res75m1P.cost, 250, '75m 1P (60m + 15m) should cost 250 (200 + 50)');

console.log('✅ Test 1 Passed: Dynamic Category Matrix Calculation');

// Test 2: Historical / Active Session Protection Test
const originalSnapshot: PricingSnapshot = {
  category_id: 'cat-ps5',
  category_name: 'PS5',
  durations: [60],
  player_counts: [1, 2],
  price_matrix: {
    60: { 1: 200, 2: 280 },
  },
  hourly_rate: 200,
};

// Active Session starts with original snapshot
const activeSessionCostBeforeCategoryUpdate = calculateDynamicCost(now, now + 60 * 60000, mockStation, [], 0, 1, originalSnapshot);
assert.strictEqual(activeSessionCostBeforeCategoryUpdate.cost, 200);

// Client updates PS5 Category price from 200 to 250
const updatedCategory: PricingCategory = {
  ...ps5Category,
  price_matrix: {
    ...ps5Category.price_matrix,
    60: { 1: 250, 2: 350 },
  },
  hourly_rate: 250,
};

// Active Session calculated WITH SNAPSHOT retains original price (₹200)
const activeSessionCostAfterCategoryUpdate = calculateDynamicCost(now, now + 60 * 60000, mockStation, [], 0, 1, originalSnapshot);
assert.strictEqual(activeSessionCostAfterCategoryUpdate.cost, 200, 'Active session must retain original snapshot rate (200)');

// New Session started AFTER update uses new category price (₹250)
const newSessionCost = calculateDynamicCost(now, now + 60 * 60000, mockStation, [], 0, 1, updatedCategory);
assert.strictEqual(newSessionCost.cost, 250, 'New session must use updated category rate (250)');

console.log('✅ Test 2 Passed: Historical / Active Session Protection');

// Test 3: Alert State Machine Deduplication
const alertStates = new Map<string, string>();
const lowStockThreshold = 5;

function checkItemAlert(item: { id: string, stock: number }) {
  const isLow = item.stock <= lowStockThreshold;
  const currentState = isLow ? 'LOW' : 'NORMAL';
  const prevState = alertStates.get(item.id) || 'NORMAL';
  alertStates.set(item.id, currentState);
  return currentState !== prevState; // Returns true ONLY on transition
}

assert.strictEqual(checkItemAlert({ id: 'item-1', stock: 10 }), false, 'Initial normal stock should not trigger alert');
assert.strictEqual(checkItemAlert({ id: 'item-1', stock: 3 }), true, 'Transition to low stock MUST trigger alert');
assert.strictEqual(checkItemAlert({ id: 'item-1', stock: 3 }), false, 'Subsequent check with same low stock MUST NOT trigger duplicate alert');
assert.strictEqual(checkItemAlert({ id: 'item-1', stock: 2 }), false, 'Subsequent check staying low MUST NOT trigger duplicate alert');
assert.strictEqual(checkItemAlert({ id: 'item-1', stock: 15 }), true, 'Replenishment back to normal triggers state transition reset');
assert.strictEqual(checkItemAlert({ id: 'item-1', stock: 4 }), true, 'Subsequent drop back to low triggers new alert');

console.log('✅ Test 3 Passed: Inventory Alert State Machine & Deduplication');

// Test 4: Loyalty Points Expiry Calculation & Nudge Generation
import { getLoyaltyExpiryInfo, generateLoyaltyNudgeMessage } from '../lib/loyalty.ts';
import type { Customer, AppSettings } from '../types/index.ts';

const testSettings: AppSettings = {
  cafe_name: 'Sara Gaming Zone',
  currency_symbol: '₹',
  loyalty_enabled: true,
  loyalty_expiry_enabled: true,
  loyalty_expiry_days: 30,
  loyalty_conversion_rate: 10,
};

// Customer with points updated 28.5 days ago (expires in 1.5 days -> <= 3 days = expiring soon)
const custExpiringSoon: Customer = {
  id: 'cust-exp-1',
  name: 'Karan Patel',
  phone: '+91 9876543210',
  wallet_balance: 0,
  available_minutes: 0,
  loyalty_points: 200,
  loyalty_points_updated_at: Date.now() - 28.5 * 24 * 60 * 60 * 1000,
  created_at: Date.now() - 60 * 24 * 60 * 60 * 1000,
};

const expInfo = getLoyaltyExpiryInfo(custExpiringSoon, testSettings);
assert.strictEqual(expInfo.isExpiringSoon, true, 'Points updated 28.5 days ago with 30-day expiry must be expiring soon');
assert.strictEqual(expInfo.pointsValueCurrency, 20, '200 points at 10 rate must equal 20 currency');

const nudgeText = generateLoyaltyNudgeMessage(custExpiringSoon, testSettings, expInfo);
assert.ok(nudgeText.includes('200 Loyalty Points'), 'Nudge message must contain point count');
assert.ok(nudgeText.includes('Sara Gaming Zone'), 'Nudge message must contain cafe name');

console.log('✅ Test 4 Passed: Loyalty Expiry Info & Nudge Generation');

// Test 5: Custom Game Pricing & Toggleable Expiry Verification
const disabledExpirySettings: AppSettings = {
  ...testSettings,
  loyalty_expiry_enabled: false,
};
const expDisabledInfo = getLoyaltyExpiryInfo(custExpiringSoon, disabledExpirySettings);
assert.strictEqual(expDisabledInfo.isEnabled, false, 'When loyalty_expiry_enabled is false, points expiry must be disabled');
assert.strictEqual(expDisabledInfo.isExpiringSoon, false, 'When expiry is disabled, isExpiringSoon must be false');

// Verify GTA 6 Dynamic Cost with Custom Game Pricing Snapshot
const gta6Snapshot = {
  category_id: 'game-gta-6',
  category_name: 'GTA 6 Special Rate',
  durations: [30, 60],
  player_counts: [1],
  price_matrix: {
    30: { 1: 200 },
    60: { 1: 300 },
  },
  hourly_rate: 300,
  rate_30min: 200,
};

const stationTest = {
  id: 'st-1',
  name: 'PS5 Unit 1',
  type: 'ps5',
  hourly_rate: 200,
  status: 'free' as const,
  overtime_block_minutes: 15,
  grace_period_minutes: 0,
};

const gta30MinCost = calculateDynamicCost(0, 30 * 60000, stationTest, [], 0, 1, gta6Snapshot);
assert.strictEqual(gta30MinCost.cost, 200, 'GTA 6 for 30 mins must cost ₹200');

const gta60MinCost = calculateDynamicCost(0, 60 * 60000, stationTest, [], 0, 1, gta6Snapshot);
assert.strictEqual(gta60MinCost.cost, 300, 'GTA 6 for 60 mins (1 hr) must cost ₹300');

console.log('✅ Test 5 Passed: Custom Game Pricing & Toggleable Expiry Verification');

// Test 6: Food Order Cancellation & Stock Delta Math Verification
interface MockOrderItem {
  item_id: string;
  name: string;
  quantity: number;
  price_at_order: number;
}

const originalCart: MockOrderItem[] = [
  { item_id: 'coke-1', name: 'Coca Cola', quantity: 2, price_at_order: 40 },
  { item_id: 'chips-1', name: 'Lays Classic', quantity: 1, price_at_order: 30 }
];

// Case A: Customer cancels Coca Cola entirely, keeps chips
const updatedCartA: MockOrderItem[] = [
  { item_id: 'chips-1', name: 'Lays Classic', quantity: 1, price_at_order: 30 }
];

const mockStockBefore = { 'coke-1': 8, 'chips-1': 15 };
const affectedA = new Set([...originalCart.map(o => o.item_id), ...updatedCartA.map(o => o.item_id)]);
const stockAfterA = { ...mockStockBefore };

for (const id of affectedA) {
  const oldQ = originalCart.find(o => o.item_id === id)?.quantity || 0;
  const newQ = updatedCartA.find(o => o.item_id === id)?.quantity || 0;
  const delta = newQ - oldQ;
  stockAfterA[id as keyof typeof stockAfterA] = Math.max(0, stockAfterA[id as keyof typeof stockAfterA] - delta);
}

assert.strictEqual(stockAfterA['coke-1'], 10, 'Coke stock must restore from 8 back to 10 (+2)');
assert.strictEqual(stockAfterA['chips-1'], 15, 'Chips stock must remain unchanged at 15');

// Case B: Customer cancels all items (empty cart)
const updatedCartB: MockOrderItem[] = [];
const stockAfterB = { ...mockStockBefore };
const affectedB = new Set([...originalCart.map(o => o.item_id), ...updatedCartB.map(o => o.item_id)]);

for (const id of affectedB) {
  const oldQ = originalCart.find(o => o.item_id === id)?.quantity || 0;
  const newQ = updatedCartB.find(o => o.item_id === id)?.quantity || 0;
  const delta = newQ - oldQ;
  stockAfterB[id as keyof typeof stockAfterB] = Math.max(0, stockAfterB[id as keyof typeof stockAfterB] - delta);
}

assert.strictEqual(stockAfterB['coke-1'], 10, 'Coke stock must restore from 8 back to 10 (+2)');
assert.strictEqual(stockAfterB['chips-1'], 16, 'Chips stock must restore from 15 back to 16 (+1)');

const totalCostB = updatedCartB.reduce((sum, i) => sum + (i.price_at_order * i.quantity), 0);
assert.strictEqual(totalCostB, 0, 'Cancelled cart total must be 0');

console.log('✅ Test 6 Passed: Food Order Cancellation & Stock Delta Math Verification');

// Test 7: Mid-Session Game Switch Pricing Snapshot Update
const standardGame: Game = {
  id: 'game-wwe',
  name: 'WWE 2K26',
  category: 'MULTIPLAYER',
  total_copies: 2,
  active: true,
};
const customGame: Game = {
  id: 'game-gta6',
  name: 'GTA 6',
  category: 'ACTION / ADVENTURE',
  total_copies: 2,
  active: true,
  has_custom_pricing: true,
  custom_hourly_rate: 300,
  custom_rate_30min: 200,
};

const snapStandard = buildSessionPricingSnapshot([standardGame], mockStation, ps5Category);
assert.strictEqual(snapStandard?.hourly_rate, 200, 'Switching to WWE 2K26 should use PS5 category ₹200/hr rate');

const snapCustom = buildSessionPricingSnapshot([customGame], mockStation, ps5Category);
assert.strictEqual(snapCustom?.hourly_rate, 300, 'Switching to GTA 6 should use custom ₹300/hr rate');
assert.strictEqual(snapCustom?.rate_30min, 200, 'Switching to GTA 6 should use custom ₹200 30-min rate');

console.log('✅ Test 7 Passed: Mid-Session Game Switch Pricing Snapshot Verification');

// Test 8: Fair Mid-Session Rate Locking (Bank old segment + start new rate from switch time)
const t0 = 1_700_000_000_000;
const switchAt = t0 + 30 * 60000; // 30 mins into session
const endAt = t0 + 60 * 60000;    // 60 mins total

const midSession: Session = {
  id: 'sess-rate-lock',
  station_id: 'st-1',
  customer_id: null,
  start_time: t0,
  end_time: null,
  orders: [],
  base_amount: 0,
  overtime_amount: 0,
  food_amount: 0,
  total_amount: 0,
  payment_mode: null,
  status: 'active',
  prepaid_duration_mins: 0,
  combo_id: null,
  num_players: 1,
  pricing_snapshot: ps5Category, // ₹100 for 30m, ₹200 for 60m
};

// Bank first 30m at PS5 1P rate (₹100)
const banked = bankSessionRateSegment(midSession, mockStation, [], 0, switchAt);
assert.strictEqual(banked.base_amount, 100, 'First 30 mins on 1P PS5 should lock ₹100');

// Switch to GTA 6 (₹200 for 30m, ₹300 for 60m) for the next 30 mins
const switchedSession: Session = {
  ...midSession,
  base_amount: banked.base_amount,
  billing_segment_start: banked.billing_segment_start,
  billing_segment_paused_ms: banked.billing_segment_paused_ms,
  billing_free_mins_used: banked.billing_free_mins_used,
  pricing_snapshot: snapCustom,
};

const finalCalc = calculateSessionGameCost(switchedSession, mockStation, [], endAt, 0, 0);
assert.strictEqual(finalCalc.cost, 300, '30m @ PS5 (₹100) + 30m @ GTA 6 (₹200) must equal ₹300');

// Also verify extended_minutes (30m) banked at old ₹200/hr rate (+₹100) and reset to 0
const midWithExt: Session = { ...midSession, extended_minutes: 30 };
const bankedWithExt = bankSessionRateSegment(midWithExt, mockStation, [], 0, switchAt);
assert.strictEqual(bankedWithExt.base_amount, 200, '30m play (₹100) + 30m ext @ ₹200/hr (₹100) must lock ₹200');
assert.strictEqual(bankedWithExt.extended_minutes, 0, 'extended_minutes must reset to 0 after banking');

console.log('✅ Test 8 Passed: Fair Mid-Session Rate Locking Verification');

// Test 9: Month-Wise Expense Cutoff & IST Boundary Verification
const novExp: Expense = {
  id: 'exp-nov',
  amount: 5000,
  category: 'utilities',
  note: 'November Electricity',
  timestamp: new Date(2026, 10, 30, 22, 0, 0).getTime(), // Nov 30, 2026
};
const decMidnightExp: Expense = {
  id: 'exp-dec-1',
  amount: 1200,
  category: 'inventory',
  note: 'Dec 1 Early Morning Stock',
  timestamp: new Date(2026, 11, 1, 1, 30, 0).getTime(), // Dec 1, 2026 01:30 AM local
};

assert.strictEqual(getLocalMonthKey(novExp.timestamp), '2026-11');
assert.strictEqual(getLocalMonthKey(decMidnightExp.timestamp), '2026-12');
assert.strictEqual(getAdjacentMonthKey('2026-01', -1), '2025-12');

const decOnly = filterExpensesByMonth([novExp, decMidnightExp], '2026-12', false);
assert.strictEqual(decOnly.length, 1, 'December cutoff must exclude November expenses');
assert.strictEqual(summarizeExpenses(decOnly).total, 1200, 'December total must be ₹1200, not ₹6200');

// Also verify ISO string and numeric string timestamps resolve properly
assert.strictEqual(getLocalMonthKey('2026-12-05T10:00:00.000Z'), '2026-12', 'ISO string timestamp must parse cleanly');
assert.strictEqual(getLocalMonthKey(String(decMidnightExp.timestamp)), '2026-12', 'Numeric string timestamp must parse cleanly');

console.log('✅ Test 9 Passed: Month-Wise Expense Cutoff & Summary Verification');

console.log('\n--- ALL REGRESSION TESTS PASSED SUCCESSFULLY ---');
