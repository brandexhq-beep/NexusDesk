import { useEffect, useState, useMemo } from 'react';
import { db } from '../services/db';
import type { Expense, ExpenseCategory } from '../types';
import {
  parseTimestampMs,
  getLocalMonthKey,
  getLocalDateKey,
  localDateInputToTimestamp,
  getAdjacentMonthKey,
  formatMonthLabel,
  filterExpensesByMonth,
  summarizeExpenses,
} from '../lib/expenses';
import { exportToCSV } from '../lib/csvExport';
import { ConfirmModal } from '../components/ConfirmModal';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Trash2,
  Plus,
  Receipt,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Pencil,
  Download,
  Search,
  TrendingDown,
  PieChart,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';

const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  inventory: 'Inventory (Stock/Drinks)',
  maintenance: 'Maintenance / Repairs',
  salary: 'Staff Salary',
  utilities: 'Utilities (Power/Internet)',
  marketing: 'Marketing / Ads',
  other: 'Other',
};

export function Expenses() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [currency, setCurrency] = useState('₹');
  const [cafeName, setCafeName] = useState('Gaming Cafe');

  // Month-wise cutoff state (defaults to current local month)
  const currentMonthKey = getLocalMonthKey(Date.now());
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [viewAllTime, setViewAllTime] = useState<boolean>(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | ExpenseCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Add / Edit dialog state
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [deletingExpense, setDeletingExpense] = useState<Expense | null>(null);

  const [formData, setFormData] = useState({
    amount: '',
    category: 'other' as ExpenseCategory,
    note: '',
    date: getLocalDateKey(Date.now()),
  });

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    const [data, settings] = await Promise.all([db.expenses.getAll(), db.settings.get()]);
    setCurrency(settings.currency_symbol || '₹');
    setCafeName(settings.cafe_name || 'Gaming Cafe');
    setExpenses(data.sort((a, b) => (parseTimestampMs(b.timestamp) || 0) - (parseTimestampMs(a.timestamp) || 0)));
  };

  const openAddDialog = () => {
    setEditingExpense(null);
    const defaultDate =
      !viewAllTime && selectedMonth !== currentMonthKey
        ? `${selectedMonth}-01`
        : getLocalDateKey(Date.now());
    setFormData({
      amount: '',
      category: 'other',
      note: '',
      date: defaultDate,
    });
    setIsDialogOpen(true);
  };

  const openEditDialog = (expense: Expense) => {
    setEditingExpense(expense);
    setFormData({
      amount: String(expense.amount),
      category: expense.category,
      note: expense.note || '',
      date: getLocalDateKey(expense.timestamp) || getLocalDateKey(Date.now()),
    });
    setIsDialogOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(formData.amount);
    if (!formData.amount || Number.isNaN(numericAmount) || numericAmount <= 0) {
      toast.error('Please enter a valid expense amount greater than 0');
      return;
    }

    const timestamp = localDateInputToTimestamp(formData.date, editingExpense?.timestamp);

    try {
      if (editingExpense) {
        await db.expenses.update(editingExpense.id, {
          amount: numericAmount,
          category: formData.category,
          note: formData.note.trim(),
          timestamp,
        });
        toast.success('Expense updated');
      } else {
        await db.expenses.add({
          amount: numericAmount,
          category: formData.category,
          note: formData.note.trim(),
          timestamp,
        });
        toast.success('Expense logged');
      }

      // If saved into a different month than currently viewed, switch cleanly so user sees it
      const savedMonth = getLocalMonthKey(timestamp);
      if (!viewAllTime && savedMonth && savedMonth !== selectedMonth) {
        setSelectedMonth(savedMonth);
      }

      setIsDialogOpen(false);
      setEditingExpense(null);
      await loadData();
    } catch (err) {
      console.error(err);
      toast.error('Failed to save expense');
    }
  };

  const confirmDelete = async () => {
    if (!deletingExpense) return;
    try {
      await db.expenses.delete(deletingExpense.id);
      toast.success('Expense deleted');
      setDeletingExpense(null);
      await loadData();
    } catch (err) {
      console.error(err);
      toast.error('Failed to delete expense');
    }
  };

  // Period-filtered expenses (auto-cuts off at month boundary unless All Time is toggled)
  const periodExpenses = useMemo(
    () => filterExpensesByMonth(expenses, selectedMonth, viewAllTime),
    [expenses, selectedMonth, viewAllTime]
  );

  // Previous month comparison
  const prevMonthKey = getAdjacentMonthKey(selectedMonth, -1);
  const prevMonthSummary = useMemo(
    () => summarizeExpenses(filterExpensesByMonth(expenses, prevMonthKey, false)),
    [expenses, prevMonthKey]
  );

  const todayKey = getLocalDateKey(Date.now());
  const todayTotal = useMemo(
    () =>
      expenses
        .filter(e => getLocalDateKey(e.timestamp) === todayKey)
        .reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    [expenses, todayKey]
  );

  const periodSummary = useMemo(() => summarizeExpenses(periodExpenses), [periodExpenses]);

  const visibleExpenses = useMemo(() => {
    return periodExpenses.filter(exp => {
      if (categoryFilter !== 'all' && exp.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const noteMatch = (exp.note || '').toLowerCase().includes(q);
        const catMatch = (CATEGORY_LABELS[exp.category] || exp.category).toLowerCase().includes(q);
        if (!noteMatch && !catMatch) return false;
      }
      return true;
    });
  }, [periodExpenses, categoryFilter, searchQuery]);

  const handleExportCSV = () => {
    const periodTitle = viewAllTime ? 'All Time' : formatMonthLabel(selectedMonth);
    exportToCSV({
      title: `Expenses Report - ${periodTitle}`,
      cafeName,
      dateRangeStr: periodTitle,
      summaryMetrics: [
        { label: `Total Expenses (${periodTitle})`, value: `${currency} ${periodSummary.total.toFixed(2)}` },
        { label: 'Entries Count', value: visibleExpenses.length },
      ],
      headers: ['Date & Time', 'Category', 'Note', 'Amount'],
      rows: visibleExpenses.map(e => {
        const ms = parseTimestampMs(e.timestamp);
        return [
          Number.isNaN(ms) ? '—' : new Date(ms).toLocaleString(),
          CATEGORY_LABELS[e.category] || e.category,
          e.note || '-',
          (Number(e.amount) || 0).toFixed(2),
        ];
      }),
      filename: viewAllTime ? 'expenses-all-time.csv' : `expenses-${selectedMonth}.csv`,
    });
    toast.success(`Exported ${periodTitle} expenses CSV`);
  };

  const activePeriodLabel = viewAllTime ? 'All Time' : formatMonthLabel(selectedMonth);

  return (
    <div className="space-y-6">
      {/* Header + Month Cutoff Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground flex items-center gap-3">
            <Receipt className="w-8 h-8 text-rose-500" /> Monthly Expenses
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Automatically resets each month — showing <span className="text-foreground font-semibold">{activePeriodLabel}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Month Switcher */}
          <div className="flex items-center bg-black/40 border border-white/10 rounded-lg p-1 gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={viewAllTime}
              onClick={() => setSelectedMonth(m => getAdjacentMonthKey(m, -1))}
              className="h-8 w-8 text-muted-foreground hover:text-white"
              title="Previous Month"
            >
              <ChevronLeft className="w-4 h-4" />
            </Button>

            <div className="relative flex items-center px-2">
              <Calendar className="w-3.5 h-3.5 text-rose-400 mr-1.5 shrink-0" />
              <input
                type="month"
                value={selectedMonth}
                disabled={viewAllTime}
                onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                className="bg-transparent text-xs font-semibold text-foreground focus:outline-none cursor-pointer disabled:opacity-40"
              />
            </div>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={viewAllTime || selectedMonth >= currentMonthKey}
              onClick={() => setSelectedMonth(m => getAdjacentMonthKey(m, 1))}
              className="h-8 w-8 text-muted-foreground hover:text-white disabled:opacity-30"
              title="Next Month"
            >
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>

          {selectedMonth !== currentMonthKey && !viewAllTime && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedMonth(currentMonthKey)}
              className="border-white/10 text-xs h-9"
            >
              This Month
            </Button>
          )}

          <Button
            type="button"
            variant={viewAllTime ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setViewAllTime(v => !v)}
            className="border-white/10 text-xs h-9"
          >
            {viewAllTime ? 'Showing All Time' : 'All Time'}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExportCSV}
            disabled={visibleExpenses.length === 0}
            className="border-white/10 text-xs h-9 gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export
          </Button>

          <Button onClick={openAddDialog} className="bg-rose-600 hover:bg-rose-700 text-white gap-2 h-9">
            <Plus className="w-4 h-4" /> Log Expense
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="bg-black/40 border-white/10">
          <CardHeader className="pb-2">
            <CardTitle className="text-muted-foreground text-xs font-medium uppercase tracking-wider flex items-center justify-between">
              <span>{viewAllTime ? 'All-Time Total' : `${formatMonthLabel(selectedMonth)} Total`}</span>
              <TrendingDown className="w-4 h-4 text-rose-400" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-rose-500">
              {currency} {periodSummary.total.toLocaleString()}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {periodSummary.count} {periodSummary.count === 1 ? 'entry' : 'entries'}
              {!viewAllTime && ` • Prev month (${formatMonthLabel(prevMonthKey)}): ${currency} ${prevMonthSummary.total.toLocaleString()}`}
            </p>
          </CardContent>
        </Card>

        <Card className="bg-black/40 border-white/10">
          <CardHeader className="pb-2">
            <CardTitle className="text-muted-foreground text-xs font-medium uppercase tracking-wider flex items-center justify-between">
              <span>Today&apos;s Expenses</span>
              <Receipt className="w-4 h-4 text-amber-400" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-amber-400">
              {currency} {todayTotal.toLocaleString()}
            </div>
            <p className="text-xs text-muted-foreground mt-1">Logged for {new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          </CardContent>
        </Card>

        <Card className="bg-black/40 border-white/10">
          <CardHeader className="pb-2">
            <CardTitle className="text-muted-foreground text-xs font-medium uppercase tracking-wider flex items-center justify-between">
              <span>Top Category ({viewAllTime ? 'All Time' : 'Month'})</span>
              <PieChart className="w-4 h-4 text-indigo-400" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            {periodSummary.topCategory ? (
              <>
                <div className="text-2xl font-bold text-indigo-300 capitalize">
                  {periodSummary.topCategory.category}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {currency} {periodSummary.topCategory.amount.toLocaleString()} (
                  {periodSummary.total > 0
                    ? Math.round((periodSummary.topCategory.amount / periodSummary.total) * 100)
                    : 0}
                  % of period)
                </p>
              </>
            ) : (
              <>
                <div className="text-2xl font-bold text-muted-foreground">—</div>
                <p className="text-xs text-muted-foreground mt-1">No expenses in this period</p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Filter Bar & Table */}
      <Card className="bg-black/40 border-white/10">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <CardTitle className="text-card-foreground text-lg">
            Expense History — {activePeriodLabel}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search note..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 h-8 text-xs w-[170px] bg-black/40 border-white/10"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | ExpenseCategory)}
              className="h-8 rounded-md border border-white/10 bg-black/40 px-2.5 text-xs text-foreground focus:outline-none"
            >
              <option value="all">All Categories</option>
              {Object.entries(CATEGORY_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow className="border-white/10 hover:bg-transparent">
                <TableHead className="text-muted-foreground">Date</TableHead>
                <TableHead className="text-muted-foreground">Category</TableHead>
                <TableHead className="text-muted-foreground">Note</TableHead>
                <TableHead className="text-muted-foreground text-right">Amount</TableHead>
                <TableHead className="text-right w-[90px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleExpenses.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    No expenses logged for {activePeriodLabel}.
                  </TableCell>
                </TableRow>
              ) : (
                visibleExpenses.map((expense) => (
                  <TableRow key={expense.id} className="border-white/10 hover:bg-white/5">
                    <TableCell className="font-medium text-xs sm:text-sm">
                      {(() => {
                        const ms = parseTimestampMs(expense.timestamp);
                        return Number.isNaN(ms)
                          ? '—'
                          : new Date(ms).toLocaleString(undefined, {
                              year: 'numeric',
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            });
                      })()}
                    </TableCell>
                    <TableCell className="capitalize text-indigo-300">
                      <span className="bg-indigo-500/10 px-2 py-1 rounded-md text-xs font-semibold">
                        {expense.category}
                      </span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{expense.note || '—'}</TableCell>
                    <TableCell className="text-right font-bold text-rose-400">
                      {currency} {(Number(expense.amount) || 0).toLocaleString()}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          onClick={() => openEditDialog(expense)}
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-indigo-400 hover:bg-indigo-400/10 h-8 w-8"
                          title="Edit expense"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          onClick={() => setDeletingExpense(expense)}
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-red-400 hover:bg-red-400/10 h-8 w-8"
                          title="Delete expense"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Log / Edit Expense Dialog */}
      <Dialog
        open={isDialogOpen}
        onOpenChange={(open) => {
          setIsDialogOpen(open);
          if (!open) setEditingExpense(null);
        }}
      >
        <DialogContent className="sm:max-w-[425px] bg-zinc-950 border-white/10 text-white">
          <DialogHeader>
            <DialogTitle>{editingExpense ? 'Edit Expense' : 'Log New Expense'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Amount ({currency})</Label>
                <Input
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                  className="bg-black/50 border-white/10"
                />
              </div>
              <div className="space-y-2">
                <Label>Date</Label>
                <Input
                  type="date"
                  required
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="bg-black/50 border-white/10"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Category</Label>
              <select
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value as ExpenseCategory })}
                className="flex h-10 w-full rounded-md border border-white/10 bg-black/50 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {Object.entries(CATEGORY_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Note (Optional)</Label>
              <Input
                value={formData.note}
                onChange={(e) => setFormData({ ...formData, note: e.target.value })}
                placeholder="e.g. Bought 2 crates of Coke"
                className="bg-black/50 border-white/10"
              />
            </div>
            <div className="flex justify-end pt-4">
              <Button type="submit" className="bg-rose-600 hover:bg-rose-700 text-white w-full">
                {editingExpense ? 'Save Changes' : 'Save Expense'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={!!deletingExpense}
        onClose={() => setDeletingExpense(null)}
        onConfirm={confirmDelete}
        title="Delete Expense"
        description={
          deletingExpense
            ? `Delete ${currency}${deletingExpense.amount} (${deletingExpense.category}${deletingExpense.note ? ` — ${deletingExpense.note}` : ''})? This cannot be undone.`
            : ''
        }
        confirmText="Delete"
      />
    </div>
  );
}
