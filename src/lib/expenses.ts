import type { Expense, ExpenseCategory } from '../types';

/**
 * Safely parses a numeric ms timestamp, numeric string, ISO string, or Date into ms.
 */
export function parseTimestampMs(ts: number | Date | string | null | undefined): number {
  if (ts === null || ts === undefined || ts === '') return NaN;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : NaN;
  const trimmed = String(ts).trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : NaN;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? NaN : parsed;
}

/**
 * Returns local 'YYYY-MM' key for a timestamp or Date so midnight IST boundaries
 * never drift into the previous UTC month.
 */
export function getLocalMonthKey(ts: number | Date | string): string {
  const ms = parseTimestampMs(ts);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Returns local 'YYYY-MM-DD' key for a timestamp or Date.
 */
export function getLocalDateKey(ts: number | Date | string): string {
  const ms = parseTimestampMs(ts);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Converts a local 'YYYY-MM-DD' date input into a timestamp, preserving time-of-day
 * if editing an existing expense on the same date, or noon local time for backdated entries.
 */
export function localDateInputToTimestamp(dateStr: string, existingTs?: number | Date): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return Date.now();
  if (existingTs !== undefined) {
    const prev = existingTs instanceof Date ? existingTs : new Date(Number(existingTs));
    if (!Number.isNaN(prev.getTime()) && getLocalDateKey(prev) === dateStr) {
      return prev.getTime();
    }
  }
  const now = new Date();
  if (getLocalDateKey(now) === dateStr) {
    return now.getTime();
  }
  return new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
}

export function getAdjacentMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return getLocalMonthKey(Date.now());
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

export function filterExpensesByMonth(
  expenses: Expense[],
  monthKey: string,
  allTime: boolean = false
): Expense[] {
  const filtered = allTime
    ? expenses
    : expenses.filter(e => getLocalMonthKey(e.timestamp) === monthKey);
  return [...filtered].sort((a, b) => (parseTimestampMs(b.timestamp) || 0) - (parseTimestampMs(a.timestamp) || 0));
}

export function summarizeExpenses(expenses: Expense[]): {
  total: number;
  count: number;
  byCategory: Record<ExpenseCategory, number>;
  topCategory: { category: ExpenseCategory; amount: number } | null;
} {
  const byCategory: Record<ExpenseCategory, number> = {
    inventory: 0,
    maintenance: 0,
    salary: 0,
    utilities: 0,
    marketing: 0,
    other: 0,
  };

  let total = 0;
  for (const exp of expenses) {
    const amt = Number(exp.amount) || 0;
    total += amt;
    if (exp.category in byCategory) {
      byCategory[exp.category] += amt;
    } else {
      byCategory.other += amt;
    }
  }

  let topCategory: { category: ExpenseCategory; amount: number } | null = null;
  for (const [cat, amt] of Object.entries(byCategory) as [ExpenseCategory, number][]) {
    if (amt > 0 && (!topCategory || amt > topCategory.amount)) {
      topCategory = { category: cat, amount: amt };
    }
  }

  return { total, count: expenses.length, byCategory, topCategory };
}
