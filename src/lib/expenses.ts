import type { Expense, ExpenseCategory } from '../types';

/**
 * Returns local 'YYYY-MM' key for a timestamp or Date so midnight IST boundaries
 * never drift into the previous UTC month.
 */
export function getLocalMonthKey(ts: number | Date | string): string {
  const d = ts instanceof Date ? ts : new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Returns local 'YYYY-MM-DD' key for a timestamp or Date.
 */
export function getLocalDateKey(ts: number | Date | string): string {
  const d = ts instanceof Date ? ts : new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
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
  return [...filtered].sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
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
