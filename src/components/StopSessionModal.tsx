import { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { db, whatsapp } from '../services/db';
import type { Station, Session, Customer, PricingRule, AppSettings, PaymentMode, GroupPayerShare, SessionOrder } from '../types';
import { calculateSessionGameCost } from '../lib/pricing';
import { generateInvoiceText, generateGroupSplitInvoiceText } from '../lib/invoice';
import { Banknote, QrCode, Wallet, Split, Sparkles, Pencil, Users, Trash2, Utensils, Minus, Plus } from 'lucide-react';
import { EditSessionCustomerModal } from './EditSessionCustomerModal';
import { toast } from 'sonner';

interface StopSessionModalProps {
  station: Station | null;
  session: Session | null;
  rules: PricingRule[];
  onClose: () => void;
  onStop: (completedSession?: Session) => void;
  stopTime?: number;
}

export function StopSessionModal({ station, session, rules, onClose, onStop, stopTime }: StopSessionModalProps) {
  const isCompletedRef = useRef(false);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [splitCash, setSplitCash] = useState<string>('0');
  const paymentModeRef = useRef<PaymentMode>(paymentMode);
  const splitCashRef = useRef<string>(splitCash);
  paymentModeRef.current = paymentMode;
  splitCashRef.current = splitCash;
  const [splitUpi, setSplitUpi] = useState<string>('0');
  const [pointsToRedeem, setPointsToRedeem] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [bill, setBill] = useState({ gameMinutes: 0, gameTime: 0, food: 0, subtotal: 0, discount: 0, total: 0, specialDiscountAmt: 0, customDiscountAmt: 0 });
  const [customDiscount, setCustomDiscount] = useState<number>(0);
  const [conversionRate, setConversionRate] = useState<number>(10);
  const [minutesUsed, setMinutesUsed] = useState<number>(0);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [sendInvoice, setSendInvoice] = useState(false);
  const [manualGameCost, setManualGameCost] = useState<string>('');
  const [isManualOverride, setIsManualOverride] = useState(false);
  const [isEditCustomerOpen, setIsEditCustomerOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const [allCustomers, setAllCustomers] = useState<Customer[]>([]);
  const [groupSplitCount, setGroupSplitCount] = useState<number>(2);
  const [groupShares, setGroupShares] = useState<GroupPayerShare[]>([]);
  const [currentOrders, setCurrentOrders] = useState<SessionOrder[]>(session?.orders || []);

  const handleUpdateFoodQty = async (itemId: string, delta: number) => {
    if (!session || delta === 0) return;
    const targetItem = currentOrders.find(o => o.item_id === itemId);
    if (!targetItem) return;

    const newQty = targetItem.quantity + delta;
    const actualDelta = newQty <= 0 ? -targetItem.quantity : delta;

    try {
      // 1. Check / update stock in menu if tracked
      const allMenuItems = await db.menu.getAll();
      const menuItem = allMenuItems.find(m => m.id === itemId);
      if (menuItem && menuItem.stock_quantity !== undefined) {
        if (actualDelta > 0 && menuItem.stock_quantity < actualDelta) {
          toast.error(`Only ${menuItem.stock_quantity} ${targetItem.name} left in stock`);
          return;
        }
        await db.menu.update(itemId, { stock_quantity: Math.max(0, menuItem.stock_quantity - actualDelta) });
      }

      // 2. Update session orders in DB and memory
      const updatedOrders = newQty <= 0
        ? currentOrders.filter(o => o.item_id !== itemId)
        : currentOrders.map(o => o.item_id === itemId ? { ...o, quantity: newQty } : o);

      await db.sessions.update(session.id, { orders: updatedOrders });
      session.orders = updatedOrders;
      setCurrentOrders(updatedOrders);

      // 3. Recalculate bill
      const newFoodCost = updatedOrders.reduce((sum, o) => sum + (o.price_at_order * o.quantity), 0);
      setBill(prev => {
        const newSubtotal = prev.gameTime + newFoodCost;
        const newTotal = Math.max(0, newSubtotal - prev.discount);
        return {
          ...prev,
          food: newFoodCost,
          subtotal: newSubtotal,
          total: newTotal
        };
      });

      if (newQty <= 0) {
        toast.success(`Removed ${targetItem.name} and restored stock`);
      } else if (actualDelta < 0) {
        toast.success(`Reduced ${targetItem.name} to ${newQty}x & restored stock`);
      } else {
        toast.success(`Updated ${targetItem.name} to ${newQty}x`);
      }
    } catch (err) {
      console.error(err);
      toast.error('Failed to update food item');
    }
  };

  const handleRemoveFoodItem = (itemId: string) => {
    const target = currentOrders.find(o => o.item_id === itemId);
    if (!target) return;
    handleUpdateFoodQty(itemId, -target.quantity);
  };

  const distributeEvenShares = (
    count: number,
    total: number,
    existingShares?: GroupPayerShare[],
    primaryCust?: Customer | null
  ): GroupPayerShare[] => {
    const base = Math.floor((total / count) * 100) / 100;
    const remainder = Math.round((total - base * count) * 100) / 100;

    const shares: GroupPayerShare[] = [];
    for (let i = 0; i < count; i++) {
      const existing = existingShares?.[i];
      const isP1 = i === 0;
      const shareAmount = i === 0 ? Math.round((base + remainder) * 100) / 100 : base;
      const custObj = isP1 && primaryCust ? primaryCust : null;

      shares.push({
        id: existing?.id || `share-${i + 1}-${Date.now()}`,
        customer_id: existing?.customer_id ?? (custObj ? custObj.id : null),
        customer_name: existing?.customer_name || (custObj ? custObj.name : `Player ${i + 1}`),
        phone: existing?.phone || (custObj?.phone ? custObj.phone.replace('+91 ', '') : ''),
        amount: shareAmount,
        payment_mode: existing?.payment_mode || (i % 2 === 1 ? 'upi' : 'cash'),
        send_invoice: existing?.send_invoice ?? (isP1 && !!custObj?.phone),
      });
    }
    return shares;
  };

  useEffect(() => {
    isCompletedRef.current = false;
  }, [session?.id]);

  useEffect(() => {
    db.settings.get().then(s => {
      setConversionRate(s.loyalty_conversion_rate || 10);
      setSettings(s);
    });
    db.customers.getAll().then(setAllCustomers);
  }, []);

  useEffect(() => {
    if (!session || !station) {
      setCustomer(null);
      return;
    }

    const init = async () => {
      let currentCust: Customer | null = null;
      const latestSession = (await db.sessions.getById(session.id)) || session;
      if (latestSession.customer_id) {
        const found = await db.customers.getById(latestSession.customer_id);
        if (found) {
          currentCust = found;
          setCustomer(found);
          setSendInvoice(!!found.phone);
        }
      } else {
        setCustomer(null);
        setSendInvoice(false);
      }

      // Calculate final bill with resolved customer data
      const freezeTime = stopTime || (session.is_paused && session.paused_at ? session.paused_at : Date.now());
      const totalPausedMs = (session.total_paused_ms || 0) + (session.is_paused && session.paused_at ? Math.max(0, freezeTime - session.paused_at) : 0);
      let calculatedGameCost = 0;
      let usedMins = 0;

      const totalElapsedMs = Math.max(0, freezeTime - Number(session.start_time));
      const effectivePlayedMs = Math.max(0, totalElapsedMs - totalPausedMs);

      if (session.combo_id) {
        calculatedGameCost = session.base_amount || 0;
      } else {
        const customerFreeMinutes = currentCust ? (currentCust.available_minutes || 0) : 0;
        const prepaidMinutes = session.prepaid_duration_mins || 0;
        const totalFreeMinutes = customerFreeMinutes + prepaidMinutes;
        
        const res = calculateSessionGameCost(session, station, rules, freezeTime, totalPausedMs, totalFreeMinutes);
        calculatedGameCost = res.cost;
        usedMins = Math.max(0, Math.min(customerFreeMinutes, res.totalMinutesUsed - prepaidMinutes));
      }

      const extMins = session.extended_minutes || 0;
      if (extMins > 0) {
        const hourlyRate = session.pricing_snapshot?.hourly_rate || station.hourly_rate;
        calculatedGameCost += (extMins / 60) * hourlyRate;
      }

      setMinutesUsed(usedMins);
      setCurrentOrders(session.orders || []);
      const foodCost = (session.orders || []).reduce((sum, o) => sum + (o.price_at_order * o.quantity), 0);
      const totalMins = Math.ceil(effectivePlayedMs / 60000);

      const effectiveGameCost = isManualOverride && manualGameCost !== '' ? Number(manualGameCost) || 0 : calculatedGameCost;
      if (!isManualOverride) {
        setManualGameCost(calculatedGameCost.toFixed(2));
      }

      setBill(prev => ({
        ...prev,
        gameMinutes: totalMins,
        gameTime: effectiveGameCost,
        food: foodCost,
        subtotal: effectiveGameCost + foodCost,
        total: Math.max(0, effectiveGameCost + foodCost - prev.discount)
      }));
    };

    init();
  }, [session, station, rules, isManualOverride, manualGameCost, stopTime, refreshKey]);

  useEffect(() => {
    let spcDiscountPct = 0;
    if (settings && settings.special_discount_days) {
      const today = new Date().getDate();
      if (settings.special_discount_days.includes(today)) {
        spcDiscountPct = settings.special_discount_percent || 0;
      }
    }
    
    const specialDiscountAmt = (bill.subtotal * spcDiscountPct) / 100;
    const customDiscountAmt = (bill.subtotal * customDiscount) / 100;

    // Auto-cap loyalty points if bill.subtotal shrinks (e.g., after removing food items)
    const remainingAfterPct = Math.max(0, bill.subtotal - specialDiscountAmt - customDiscountAmt);
    const maxRedeemablePts = Math.floor(remainingAfterPct * conversionRate);
    const effectivePts = Math.min(pointsToRedeem, maxRedeemablePts);
    if (effectivePts !== pointsToRedeem) {
      setPointsToRedeem(effectivePts);
    }

    const ptsDiscount = effectivePts / conversionRate;
    const totalDiscounts = ptsDiscount + specialDiscountAmt + customDiscountAmt;
    const finalTotal = Math.max(0, bill.subtotal - totalDiscounts);
    
    setBill(prev => ({
      ...prev,
      discount: totalDiscounts,
      specialDiscountAmt,
      customDiscountAmt,
      total: finalTotal
    }));

    // Auto update split amounts if in mixed or group_split mode
    if (paymentModeRef.current === 'mixed') {
      const currentCash = parseFloat(splitCashRef.current) || 0;
      if (currentCash <= finalTotal) {
        setSplitUpi((finalTotal - currentCash).toFixed(2));
      } else {
        setSplitCash(finalTotal.toFixed(2));
        setSplitUpi('0.00');
      }
    } else if (paymentModeRef.current === 'group_split') {
      setGroupShares(prev => distributeEvenShares(prev.length || groupSplitCount, finalTotal, prev, customer));
    }
  }, [pointsToRedeem, conversionRate, bill.subtotal, customDiscount, settings]);

  const handlePaymentModeChange = (mode: PaymentMode) => {
    setPaymentMode(mode);
    if (mode === 'mixed') {
      const half = (bill.total / 2).toFixed(2);
      const otherHalf = (bill.total - parseFloat(half)).toFixed(2);
      setSplitCash(half);
      setSplitUpi(otherHalf);
    } else if (mode === 'group_split') {
      const count = groupSplitCount || Math.max(2, Math.min(4, session?.num_players || 2));
      setGroupSplitCount(count);
      setGroupShares(distributeEvenShares(count, bill.total, groupShares, customer));
    }
  };

  const handleGroupCountChange = (count: number) => {
    setGroupSplitCount(count);
    setGroupShares(distributeEvenShares(count, bill.total, groupShares, customer));
  };

  const handleGroupShareFieldChange = (
    index: number,
    field: keyof GroupPayerShare,
    value: any
  ) => {
    setGroupShares((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleLinkCustomerToShare = (index: number, customerId: string) => {
    if (customerId === 'custom') {
      handleGroupShareFieldChange(index, 'customer_id', null);
      return;
    }
    const found = allCustomers.find((c) => c.id === customerId);
    if (found) {
      setGroupShares((prev) => {
        const next = [...prev];
        next[index] = {
          ...next[index],
          customer_id: found.id,
          customer_name: found.name,
          phone: found.phone ? found.phone.replace('+91 ', '').replace(/\D/g, '') : '',
          send_invoice: Boolean(found.phone),
        };
        return next;
      });
    }
  };

  const handleAutoBalanceShares = () => {
    setGroupShares(distributeEvenShares(groupSplitCount, bill.total, groupShares, customer));
    toast.success('Shares balanced evenly!');
  };

  const handleSplitCashChange = (valStr: string) => {
    setSplitCash(valStr);
    const val = parseFloat(valStr) || 0;
    const rem = Math.max(0, bill.total - val);
    setSplitUpi(rem.toFixed(2));
  };

  const handleSplitUpiChange = (valStr: string) => {
    setSplitUpi(valStr);
    const val = parseFloat(valStr) || 0;
    const rem = Math.max(0, bill.total - val);
    setSplitCash(rem.toFixed(2));
  };

  const handleCheckout = async () => {
    if (!session || !station || loading || isCompletedRef.current) return;
    setLoading(true);
    try {
      // Guard against duplicate/double-submit if session was already completed
      const liveDbSession = await db.sessions.getById(session.id);
      if (!liveDbSession || liveDbSession.status !== 'active') {
        toast.info('This session has already been settled.');
        isCompletedRef.current = true;
        onClose();
        return;
      }
      let finalCash = 0;
      let finalUpi = 0;
      let finalWallet = 0;

      if (paymentMode === 'cash') {
        finalCash = bill.total;
      } else if (paymentMode === 'upi') {
        finalUpi = bill.total;
      } else if (paymentMode === 'wallet') {
        if (customer && customer.wallet_balance >= bill.total) {
          finalWallet = bill.total;
        } else {
          toast.error('Customer does not have enough wallet balance for full payment. Please use Split or Cash/UPI.');
          setLoading(false);
          return;
        }
      } else if (paymentMode === 'mixed') {
        finalCash = Math.max(0, parseFloat(splitCash) || 0);
        finalUpi = Math.max(0, parseFloat(splitUpi) || 0);
        const splitSum = Math.round((finalCash + finalUpi) * 100) / 100;
        const targetTotal = Math.round(bill.total * 100) / 100;

        if (Math.abs(splitSum - targetTotal) > 0.05) {
          toast.error(`Split amounts (Cash ₹${finalCash} + UPI ₹${finalUpi} = ₹${splitSum}) do not match total ₹${bill.total.toFixed(2)}`);
          setLoading(false);
          return;
        }
      } else if (paymentMode === 'group_split') {
        const sumShares = Math.round(
          groupShares.reduce((acc, s) => acc + (Number(s.amount) || 0), 0) * 100
        ) / 100;
        const targetTotal = Math.round(bill.total * 100) / 100;

        if (Math.abs(sumShares - targetTotal) > 0.05) {
          toast.error(
            `Group Split total (₹${sumShares.toFixed(2)}) must equal bill total ₹${bill.total.toFixed(2)}. Click Auto-Balance to fix.`
          );
          setLoading(false);
          return;
        }

        for (const share of groupShares) {
          if (!share.customer_name?.trim()) {
            toast.error('Each player must have a name');
            setLoading(false);
            return;
          }
          if (share.payment_mode === 'wallet') {
            if (!share.customer_id) {
              toast.error(`"${share.customer_name}" is paying via Wallet but has no linked customer profile.`);
              setLoading(false);
              return;
            }
            const cProfile = await db.customers.getById(share.customer_id);
            if (!cProfile || (cProfile.wallet_balance || 0) < share.amount) {
              toast.error(
                `"${share.customer_name}" has insufficient wallet balance (₹${cProfile?.wallet_balance || 0}) for share of ₹${share.amount}`
              );
              setLoading(false);
              return;
            }
          }
        }

        finalCash = groupShares
          .filter((s) => s.payment_mode === 'cash')
          .reduce((acc, s) => acc + (Number(s.amount) || 0), 0);
        finalUpi = groupShares
          .filter((s) => s.payment_mode === 'upi')
          .reduce((acc, s) => acc + (Number(s.amount) || 0), 0);
        finalWallet = groupShares
          .filter((s) => s.payment_mode === 'wallet')
          .reduce((acc, s) => acc + (Number(s.amount) || 0), 0);
      }

      const freezeEnd = stopTime || (session.is_paused && session.paused_at ? session.paused_at : Date.now());

      // 1. Update session
      await db.sessions.update(session.id, {
        status: 'completed',
        end_time: freezeEnd,
        is_paused: false,
        paused_at: null,
        checkout_paused: false,
        total_amount: bill.total,
        base_amount: bill.gameTime,
        food_amount: bill.food,
        orders: currentOrders,
        payment_mode: paymentMode,
        cash_amount: finalCash,
        upi_amount: finalUpi,
        wallet_amount: finalWallet,
        group_shares: paymentMode === 'group_split' ? groupShares : undefined,
        split_breakdown: {
          cash: finalCash,
          upi: finalUpi,
          wallet: finalWallet
        }
      });

      // 2. Update station
      await db.stations.update(station.id, { status: 'free' });

      // 3. Handle Customer tab/wallet/loyalty
      if (paymentMode === 'group_split') {
        for (const share of groupShares) {
          if (share.customer_id) {
            const member = await db.customers.getById(share.customer_id);
            if (member) {
              let newWBal = member.wallet_balance || 0;
              if (share.payment_mode === 'wallet') {
                newWBal = Math.max(0, newWBal - share.amount);
              }
              const ptsEarned =
                settings?.loyalty_enabled !== false
                  ? Math.floor(share.amount / (conversionRate || 10))
                  : 0;
              const newPts = (member.loyalty_points || 0) + ptsEarned;

              await db.transactions.add({
                customer_id: member.id,
                type: 'session_charge',
                amount: share.amount,
                points: ptsEarned,
                note: `Group Split Share (${share.payment_mode.toUpperCase()}) at ${station.name}`,
                session_id: session.id,
              });

              await db.customers.update(member.id, {
                wallet_balance: newWBal,
                loyalty_points: newPts,
                loyalty_points_updated_at: Date.now(),
              });
            }
          }

          // Individual WhatsApp receipt for this player share
          if (share.send_invoice && share.phone && settings) {
            try {
              const ptsEarned =
                settings?.loyalty_enabled !== false
                  ? Math.floor(share.amount / (conversionRate || 10))
                  : 0;
              const invoiceText = generateGroupSplitInvoiceText(
                station,
                settings,
                share,
                bill.total,
                groupShares.length,
                ptsEarned
              );

              await whatsapp.sendInvoice({
                phone: share.phone,
                message: invoiceText,
                eventId: `checkout_groupshare_${session.id}_${share.id}`,
                bypassDailyLimit: true,
              });
            } catch (err) {
              console.error(`Failed to send WhatsApp to player ${share.customer_name}:`, err);
            }
          }
        }
      } else if (customer) {
        let newWalletBalance = customer.wallet_balance || 0;
        let transactionNote = `Session at ${station.name} (${paymentMode.toUpperCase()})`;

        if (paymentMode === 'wallet') {
          newWalletBalance = Math.max(0, customer.wallet_balance - bill.total);
          transactionNote = `Session at ${station.name} (Paid via Wallet ₹${bill.total.toFixed(2)})`;
        } else if (paymentMode === 'mixed') {
          transactionNote = `Session at ${station.name} (Split: ₹${finalCash.toFixed(2)} Cash + ₹${finalUpi.toFixed(2)} UPI)`;
        } else if (paymentMode === 'cash') {
          transactionNote = `Session at ${station.name} (Paid via Cash ₹${bill.total.toFixed(2)})`;
        } else if (paymentMode === 'upi') {
          transactionNote = `Session at ${station.name} (Paid via UPI ₹${bill.total.toFixed(2)})`;
        }
        
        await db.transactions.add({
          customer_id: customer.id,
          type: 'session_charge',
          amount: bill.total,
          points: Math.floor(bill.total / (conversionRate || 10)), 
          note: transactionNote,
          session_id: session.id
        });

        // Deduct redeemed loyalty points and calculate new points
        let newPoints = (customer.loyalty_points || 0) - pointsToRedeem;
        if (settings?.loyalty_enabled !== false) {
          newPoints += Math.floor(bill.total / (conversionRate || 10));
        }

        const newAvailableMinutes = Math.max(0, (customer.available_minutes || 0) - minutesUsed);

        await db.customers.update(customer.id, {
          wallet_balance: newWalletBalance,
          loyalty_points: Math.max(0, newPoints),
          available_minutes: newAvailableMinutes,
          loyalty_points_updated_at: Date.now()
        });
      }

      // 4. Send Invoice via WhatsApp if requested
      if (paymentMode !== 'group_split' && sendInvoice && customer?.phone && settings) {
        try {
          const invoiceText = generateInvoiceText(
            {
              ...session,
              total_amount: bill.total,
              base_amount: bill.gameTime,
              food_amount: bill.food,
              orders: currentOrders,
              payment_mode: paymentMode,
              cash_amount: finalCash,
              upi_amount: finalUpi,
              wallet_amount: finalWallet,
            },
            station,
            settings,
            {
              customerName: customer.name,
              customerPhone: customer.phone,
              pointsEarned: Math.floor(bill.total / (conversionRate || 10)),
              pointsRedeemed: pointsToRedeem,
              loyaltyDiscount: pointsToRedeem / conversionRate,
              specialDiscount: bill.specialDiscountAmt,
              customDiscount: bill.customDiscountAmt,
              gameMinutes: bill.gameMinutes
            }
          );
          
          await whatsapp.sendInvoice({
            phone: customer.phone,
            message: invoiceText,
            eventId: `checkout_${session.id}`,
            bypassDailyLimit: true,
          });
          toast.success('Invoice sent via WhatsApp!');
        } catch (e) {
          console.error("Failed to send WhatsApp invoice:", e);
          toast.error('Could not send WhatsApp invoice, checkout completed.');
        }
      }

      const completedSessionData: Session = {
        ...session,
        status: 'completed',
        end_time: freezeEnd,
        is_paused: false,
        paused_at: null,
        checkout_paused: false,
        total_amount: bill.total,
        base_amount: bill.gameTime,
        food_amount: bill.food,
        orders: currentOrders,
        payment_mode: paymentMode,
        cash_amount: finalCash,
        upi_amount: finalUpi,
        wallet_amount: finalWallet,
        group_shares: paymentMode === 'group_split' ? groupShares : undefined,
        split_breakdown: {
          cash: finalCash,
          upi: finalUpi,
          wallet: finalWallet
        }
      };

      isCompletedRef.current = true;
      toast.success('Session completed successfully!');
      onStop(completedSessionData);
    } catch (e) {
      console.error(e);
      toast.error('Failed to complete checkout');
    } finally {
      setLoading(false);
    }
  };

  const startDate = session?.start_time ? new Date(session.start_time) : new Date();
  const freezeEndMs = stopTime || (session?.is_paused && session?.paused_at ? session.paused_at : Date.now());
  const endDate = new Date(freezeEndMs);
  const currencyStr = settings?.currency_symbol || '₹';

  return (
    <Dialog open={!!session} onOpenChange={(open) => {
      if (!open && !isCompletedRef.current) {
        onClose();
      }
    }}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-4xl p-0 overflow-hidden flex flex-col md:flex-row h-[92vh] max-h-[750px]">
        {/* Left Side: Checkout Form */}
        <div className="flex-1 flex flex-col h-full border-r border-border overflow-y-auto">
          <DialogHeader className="p-4 border-b border-border bg-black/20">
            <DialogTitle className="flex justify-between items-center text-lg">
              <span>Checkout - {station?.name}</span>
              <span className="text-xs font-mono font-normal bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 px-2 py-0.5 rounded">
                {bill.gameMinutes} mins
              </span>
            </DialogTitle>
          </DialogHeader>

          <div className="p-4 space-y-4 flex-1">
            {/* Customer Profile Banner & Quick Typo / Switch */}
            <div className="p-2.5 rounded-lg bg-indigo-950/40 border border-indigo-500/30 flex items-center justify-between shadow-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-full bg-indigo-600/30 border border-indigo-400/40 flex items-center justify-center text-indigo-300 font-bold text-xs uppercase shrink-0">
                  {customer ? customer.name.charAt(0) : 'W'}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-indigo-200 truncate">
                    {customer ? customer.name : 'Walk-in Customer'}
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate">
                    {customer?.phone || 'No phone attached'}
                  </div>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setIsEditCustomerOpen(true)}
                className="h-7 px-2 text-xs border-indigo-500/30 text-indigo-300 hover:text-white hover:bg-indigo-600/20 gap-1.5 shrink-0"
                title="Fix name or phone typo or switch customer before checkout"
              >
                <Pencil className="w-3.5 h-3.5 text-indigo-400" />
                <span>{customer ? 'Fix / Change' : 'Attach Customer'}</span>
              </Button>
            </div>

            {/* Bill Breakdown Summary Cards */}
            <div className="grid grid-cols-2 gap-3 bg-muted/40 p-3 rounded-lg border border-border/50">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Gaming Time:</span>
                  <button 
                    type="button" 
                    onClick={() => setIsManualOverride(!isManualOverride)}
                    className="text-[10px] text-indigo-400 hover:underline"
                  >
                    {isManualOverride ? 'Auto' : 'Edit'}
                  </button>
                </div>
                {isManualOverride ? (
                  <div className="flex items-center gap-1 mt-1">
                    <span className="text-xs text-muted-foreground">{currencyStr}</span>
                    <Input 
                      type="number" 
                      value={manualGameCost} 
                      onChange={(e) => setManualGameCost(e.target.value)}
                      className="h-7 text-xs bg-background"
                      placeholder="0.00"
                    />
                  </div>
                ) : (
                  <div className="font-semibold text-foreground text-sm mt-0.5">{currencyStr} {bill.gameTime.toFixed(2)}</div>
                )}
              </div>

              {currentOrders.length > 0 ? (
                <div className="col-span-2 bg-muted/20 border border-border/40 rounded-lg p-2.5 space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Utensils className="w-3.5 h-3.5 text-amber-400" /> Food &amp; Drinks ({currentOrders.reduce((sum, o) => sum + o.quantity, 0)})
                    </span>
                    <span className="font-bold text-foreground text-sm">{currencyStr} {bill.food.toFixed(2)}</span>
                  </div>
                  <div className="space-y-1.5 pt-1 border-t border-border/30">
                    {currentOrders.map((o) => (
                      <div key={o.item_id} className="flex justify-between items-center gap-2 text-xs bg-background/60 px-2 py-1.5 rounded border border-border/20">
                        <span className="text-foreground font-medium truncate flex-1">
                          {o.name} <span className="text-muted-foreground text-[10px]">({currencyStr}{(o.price_at_order * o.quantity).toFixed(2)})</span>
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <div className="flex items-center gap-1 bg-muted/80 rounded px-1 py-0.5">
                            <button
                              type="button"
                              onClick={() => handleUpdateFoodQty(o.item_id, -1)}
                              className="w-5 h-5 flex items-center justify-center rounded bg-background hover:bg-destructive hover:text-white transition-colors"
                              title={`Decrease ${o.name} quantity`}
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="text-xs font-bold w-4 text-center">{o.quantity}</span>
                            <button
                              type="button"
                              onClick={() => handleUpdateFoodQty(o.item_id, 1)}
                              className="w-5 h-5 flex items-center justify-center rounded bg-background hover:bg-indigo-500 hover:text-white transition-colors"
                              title={`Increase ${o.name} quantity`}
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveFoodItem(o.item_id)}
                            className="text-muted-foreground hover:text-red-400 p-1 hover:bg-red-500/10 rounded transition-colors shrink-0"
                            title={`Remove all ${o.name} from bill`}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-red-400" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <span className="text-xs text-muted-foreground">Food &amp; Drinks:</span>
                  <div className="font-semibold text-foreground text-sm mt-0.5">{currencyStr} 0.00</div>
                </div>
              )}

              {bill.discount > 0 && (
                <div className="col-span-2 flex justify-between items-center text-xs text-emerald-400 border-t border-border/30 pt-1.5 mt-1">
                  <span>Total Discounts:</span>
                  <span>- {currencyStr} {bill.discount.toFixed(2)}</span>
                </div>
              )}

              <div className="col-span-2 flex justify-between items-center text-base font-bold text-foreground border-t border-border/50 pt-2">
                <span>Final Payable:</span>
                <span className="text-emerald-400 text-lg">{currencyStr} {bill.total.toFixed(2)}</span>
              </div>
            </div>

            {/* Loyalty Points Redemption */}
            {customer && customer.loyalty_points > 0 && (
              <div className="space-y-2 bg-indigo-950/20 border border-indigo-500/20 p-3 rounded-lg">
                <div className="flex justify-between items-center">
                  <Label htmlFor="loyalty" className="text-xs font-semibold text-indigo-200 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Redeem Loyalty Points
                  </Label>
                  <span className="text-xs font-bold text-amber-400">{customer.loyalty_points} Pts Available</span>
                </div>
                <div className="flex gap-2">
                  <Input 
                    id="loyalty" 
                    type="number" 
                    min="0" 
                    max={customer.loyalty_points} 
                    value={pointsToRedeem} 
                    onChange={(e) => {
                      const remainingAfterPct = Math.max(0, bill.subtotal - bill.specialDiscountAmt - bill.customDiscountAmt);
                      const maxAllowed = Math.min(customer.loyalty_points, Math.floor(remainingAfterPct * conversionRate));
                      const val = Math.max(0, Math.min(Number(e.target.value) || 0, maxAllowed));
                      setPointsToRedeem(val);
                    }}
                    className="border-white/10 bg-black/40 h-8 text-xs"
                  />
                  <Button 
                    size="sm"
                    variant="secondary" 
                    className="bg-white/10 hover:bg-white/20 border border-white/5 h-8 text-xs" 
                    onClick={() => {
                      const remainingAfterPct = Math.max(0, bill.subtotal - bill.specialDiscountAmt - bill.customDiscountAmt);
                      const maxRedeemableForBill = Math.floor(remainingAfterPct * conversionRate);
                      setPointsToRedeem(Math.min(customer.loyalty_points, maxRedeemableForBill));
                    }}
                  >
                    Max
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">{conversionRate} Points = {currencyStr}1 Discount</p>
              </div>
            )}

            {/* Custom Discount for Regulars */}
            {customer && (
              <div className="space-y-1.5">
                <Label htmlFor="customDiscount" className="text-xs font-semibold text-foreground">Custom Discount for Regulars</Label>
                <Select value={customDiscount.toString()} onValueChange={(v) => setCustomDiscount(Number(v))}>
                  <SelectTrigger id="customDiscount" className="border-border bg-background h-8 text-xs">
                    <SelectValue placeholder="No Discount" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">None (0%)</SelectItem>
                    <SelectItem value="5">5% Off</SelectItem>
                    <SelectItem value="10">10% Off</SelectItem>
                    <SelectItem value="15">15% Off</SelectItem>
                    <SelectItem value="20">20% Off</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Payment Method Selector with Cash vs UPI distinction */}
            <div className="space-y-2 pt-1 border-t border-border">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                <span>Select Payment Mode</span>
                <span className="text-[11px] font-normal text-indigo-400 capitalize">Mode: {paymentMode}</span>
              </Label>
              
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {/* Cash */}
                <button
                  type="button"
                  onClick={() => handlePaymentModeChange('cash')}
                  className={`p-2 rounded-lg border flex flex-col items-center justify-center gap-1 transition-all ${
                    paymentMode === 'cash' 
                      ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300 shadow-sm shadow-emerald-500/20' 
                      : 'bg-background hover:bg-muted/40 border-border text-muted-foreground'
                  }`}
                >
                  <Banknote className="w-4 h-4 text-emerald-400" />
                  <span className="text-xs font-semibold">Cash</span>
                </button>

                {/* UPI */}
                <button
                  type="button"
                  onClick={() => handlePaymentModeChange('upi')}
                  className={`p-2 rounded-lg border flex flex-col items-center justify-center gap-1 transition-all ${
                    paymentMode === 'upi' 
                      ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300 shadow-sm shadow-indigo-500/20' 
                      : 'bg-background hover:bg-muted/40 border-border text-muted-foreground'
                  }`}
                >
                  <QrCode className="w-4 h-4 text-indigo-400" />
                  <span className="text-xs font-semibold">UPI</span>
                </button>

                {/* Wallet */}
                <button
                  type="button"
                  disabled={!customer || (customer.wallet_balance || 0) < bill.total}
                  onClick={() => handlePaymentModeChange('wallet')}
                  className={`p-2 rounded-lg border flex flex-col items-center justify-center gap-1 transition-all ${
                    paymentMode === 'wallet' 
                      ? 'bg-purple-600/20 border-purple-500 text-purple-300 shadow-sm shadow-purple-500/20' 
                      : (!customer || (customer.wallet_balance || 0) < bill.total)
                        ? 'opacity-40 cursor-not-allowed bg-background border-border text-muted-foreground'
                        : 'bg-background hover:bg-muted/40 border-border text-muted-foreground'
                  }`}
                >
                  <Wallet className="w-4 h-4 text-purple-400" />
                  <span className="text-xs font-semibold">Wallet</span>
                  <span className="text-[9px] text-muted-foreground">Bal: {currencyStr}{customer?.wallet_balance || 0}</span>
                </button>

                {/* Split Cash + UPI */}
                <button
                  type="button"
                  onClick={() => handlePaymentModeChange('mixed')}
                  className={`p-2 rounded-lg border flex flex-col items-center justify-center gap-1 transition-all ${
                    paymentMode === 'mixed' 
                      ? 'bg-amber-600/20 border-amber-500 text-amber-300 shadow-sm shadow-amber-500/20' 
                      : 'bg-background hover:bg-muted/40 border-border text-muted-foreground'
                  }`}
                >
                  <Split className="w-4 h-4 text-amber-400" />
                  <span className="text-xs font-semibold">Split (Cash+UPI)</span>
                </button>

                {/* Group Split (2-4 Players) */}
                <button
                  type="button"
                  onClick={() => handlePaymentModeChange('group_split')}
                  className={`p-2 rounded-lg border flex flex-col items-center justify-center gap-1 transition-all ${
                    paymentMode === 'group_split'
                      ? 'bg-cyan-600/20 border-cyan-500 text-cyan-300 shadow-sm shadow-cyan-500/20' 
                      : 'bg-background hover:bg-muted/40 border-border text-muted-foreground'
                  }`}
                >
                  <Users className="w-4 h-4 text-cyan-400" />
                  <span className="text-xs font-semibold">Group Split</span>
                  <span className="text-[9px] text-cyan-300/80">2-4 Players</span>
                </button>
              </div>

              {/* Group Split Builder Details Box */}
              {paymentMode === 'group_split' && (
                <div className="bg-cyan-950/20 border border-cyan-500/30 rounded-lg p-3 space-y-3 mt-2 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-cyan-400" />
                      <span className="text-xs font-bold text-cyan-300">Auto-Split Across Players</span>
                    </div>
                    {/* Player count tabs */}
                    <div className="flex items-center bg-black/40 border border-white/10 rounded-md p-0.5 text-xs">
                      {[2, 3, 4].map(num => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => handleGroupCountChange(num)}
                          className={`px-2.5 py-0.5 rounded text-[11px] font-semibold transition-all ${
                            groupSplitCount === num
                              ? 'bg-cyan-600 text-white shadow-sm'
                              : 'text-muted-foreground hover:text-white'
                          }`}
                        >
                          {num} Players
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Balance checker & auto-balance button */}
                  {(() => {
                    const sum = Math.round(groupShares.reduce((a, s) => a + (Number(s.amount) || 0), 0) * 100) / 100;
                    const diff = Math.round((bill.total - sum) * 100) / 100;
                    const isMatched = Math.abs(diff) < 0.05;

                    return (
                      <div className={`p-2 rounded flex items-center justify-between text-xs ${
                        isMatched
                          ? 'bg-emerald-950/30 border border-emerald-500/30 text-emerald-300'
                          : 'bg-amber-950/30 border border-amber-500/40 text-amber-300'
                      }`}>
                        <span>
                          Split Total: <strong>{currencyStr}{sum.toFixed(2)}</strong> / {currencyStr}{bill.total.toFixed(2)}
                          {!isMatched && <span className="ml-1 text-red-400 font-bold">(Diff: {currencyStr}{diff.toFixed(2)})</span>}
                        </span>
                        {!isMatched && (
                          <button
                            type="button"
                            onClick={handleAutoBalanceShares}
                            className="px-2 py-0.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 rounded text-[10px] font-bold text-amber-300"
                          >
                            ⚡ Auto-Balance
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {/* Player Shares List */}
                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                    {groupShares.map((share, idx) => {
                      const linkedCust = allCustomers.find(c => c.id === share.customer_id);

                      return (
                        <div key={share.id} className="p-2.5 rounded-md bg-black/40 border border-white/10 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-cyan-300 uppercase tracking-wider">
                              Player {idx + 1}
                            </span>
                            {/* Registered Member Dropdown */}
                            <select
                              value={share.customer_id || 'custom'}
                              onChange={(e) => handleLinkCustomerToShare(idx, e.target.value)}
                              className="text-[11px] bg-background border border-white/10 rounded px-1.5 py-0.5 text-foreground max-w-[170px] truncate"
                            >
                              <option value="custom">Custom / Walk-in</option>
                              {allCustomers.map(c => (
                                <option key={c.id} value={c.id}>
                                  {c.name} {c.phone ? `(${c.phone.slice(-4)})` : ''}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div>
                              <Label className="text-[10px] text-muted-foreground">Name</Label>
                              <Input
                                value={share.customer_name}
                                onChange={(e) => handleGroupShareFieldChange(idx, 'customer_name', e.target.value)}
                                className="h-7 text-xs bg-background/60"
                                placeholder={`Player ${idx + 1}`}
                              />
                            </div>
                            <div>
                              <Label className="text-[10px] text-muted-foreground">Phone (WhatsApp)</Label>
                              <Input
                                value={share.phone || ''}
                                maxLength={10}
                                onChange={(e) => handleGroupShareFieldChange(idx, 'phone', e.target.value.replace(/\D/g, ''))}
                                className="h-7 text-xs bg-background/60 font-mono"
                                placeholder="9876543210"
                              />
                            </div>
                            <div>
                              <Label className="text-[10px] text-muted-foreground">Amount ({currencyStr})</Label>
                              <Input
                                type="number"
                                min="0"
                                step="1"
                                value={share.amount}
                                onChange={(e) => handleGroupShareFieldChange(idx, 'amount', parseFloat(e.target.value) || 0)}
                                className="h-7 text-xs bg-background/60 font-mono font-bold text-cyan-300"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            {/* Mode selector */}
                            <div className="flex items-center gap-1">
                              {(['cash', 'upi', 'wallet'] as const).map(m => {
                                const isWalletDisabled = m === 'wallet' && (!linkedCust || (linkedCust.wallet_balance || 0) < share.amount);
                                return (
                                  <button
                                    key={m}
                                    type="button"
                                    disabled={isWalletDisabled}
                                    onClick={() => handleGroupShareFieldChange(idx, 'payment_mode', m)}
                                    className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase border transition-all ${
                                      share.payment_mode === m
                                        ? m === 'cash' ? 'bg-emerald-600/30 border-emerald-500 text-emerald-300'
                                          : m === 'upi' ? 'bg-indigo-600/30 border-indigo-500 text-indigo-300'
                                          : 'bg-purple-600/30 border-purple-500 text-purple-300'
                                        : isWalletDisabled
                                        ? 'opacity-30 cursor-not-allowed bg-transparent border-white/5 text-muted-foreground'
                                        : 'bg-white/5 border-white/10 text-muted-foreground hover:text-white'
                                    }`}
                                  >
                                    {m}
                                    {m === 'wallet' && linkedCust && ` (₹${linkedCust.wallet_balance})`}
                                  </button>
                                );
                              })}
                            </div>

                            {/* WhatsApp invoice toggle */}
                            {share.phone && (
                              <label className="flex items-center gap-1.5 cursor-pointer text-[10px] text-indigo-300">
                                <input
                                  type="checkbox"
                                  checked={share.send_invoice}
                                  onChange={(e) => handleGroupShareFieldChange(idx, 'send_invoice', e.target.checked)}
                                  className="w-3.5 h-3.5 rounded border-white/10 text-indigo-500 cursor-pointer"
                                />
                                <span>WhatsApp Receipt</span>
                              </label>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Split Details Input Box */}
              {paymentMode === 'mixed' && (
                <div className="bg-amber-950/20 border border-amber-500/30 rounded-lg p-3 space-y-3 mt-2 animate-in fade-in duration-200">
                  <div className="text-xs font-bold text-amber-300 flex items-center justify-between">
                    <span>Split Cash & UPI Amounts</span>
                    <span className="text-[11px] font-mono text-muted-foreground">Total: {currencyStr}{bill.total.toFixed(2)}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <Banknote className="w-3.5 h-3.5 text-emerald-400" /> Cash Amount ({currencyStr})
                      </Label>
                      <Input
                        type="number"
                        min="0"
                        max={bill.total}
                        step="1"
                        value={splitCash}
                        onChange={(e) => handleSplitCashChange(e.target.value)}
                        className="h-8 text-xs font-mono bg-background border-emerald-500/30 focus:border-emerald-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <QrCode className="w-3.5 h-3.5 text-indigo-400" /> UPI Amount ({currencyStr})
                      </Label>
                      <Input
                        type="number"
                        min="0"
                        max={bill.total}
                        step="1"
                        value={splitUpi}
                        onChange={(e) => handleSplitUpiChange(e.target.value)}
                        className="h-8 text-xs font-mono bg-background border-indigo-500/30 focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const half = (bill.total / 2).toFixed(2);
                        setSplitCash(half);
                        setSplitUpi((bill.total - parseFloat(half)).toFixed(2));
                      }}
                      className="text-[10px] bg-white/5 hover:bg-white/10 px-2 py-1 rounded border border-white/10 text-muted-foreground"
                    >
                      50% Cash / 50% UPI
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSplitCash('100');
                        setSplitUpi(Math.max(0, bill.total - 100).toFixed(2));
                      }}
                      className="text-[10px] bg-white/5 hover:bg-white/10 px-2 py-1 rounded border border-white/10 text-muted-foreground"
                    >
                      {currencyStr}100 Cash + Remainder UPI
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* WhatsApp Invoice Toggle */}
            {customer && customer.phone && (
              <div className="flex items-center space-x-2.5 pt-2">
                <input 
                  type="checkbox" 
                  id="sendInvoice"
                  checked={sendInvoice} 
                  onChange={(e) => setSendInvoice(e.target.checked)}
                  className="w-4 h-4 rounded border-white/10 bg-black/40 text-indigo-500 focus:ring-indigo-500/50 cursor-pointer"
                />
                <Label htmlFor="sendInvoice" className="cursor-pointer text-xs font-medium text-indigo-200">
                  Send Invoice via WhatsApp now to {customer.phone}
                </Label>
              </div>
            )}
          </div>

          <div className="p-4 border-t border-border mt-auto flex gap-3 bg-black/20">
            <Button variant="outline" onClick={onClose} disabled={loading} className="flex-1 border-white/10 hover:bg-white/5">Cancel</Button>
            <Button onClick={handleCheckout} disabled={loading} className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-500/25">
              {loading ? 'Processing...' : `Complete Checkout (${currencyStr}${bill.total.toFixed(2)})`}
            </Button>
          </div>
        </div>

        {/* Right Side: HTML Receipt Preview */}
        <div className="flex-1 h-full bg-[#f4f4f4] relative hidden md:flex items-center justify-center p-6 overflow-y-auto">
          <div className="bg-white text-black w-full max-w-sm min-h-[460px] shadow-2xl p-5 font-mono text-xs leading-relaxed" style={{ boxShadow: '0 10px 40px rgba(0,0,0,0.4)' }}>
            <h2 className="text-center font-bold text-base mb-3">{settings?.cafe_name || 'INVOICE'}</h2>
            
            <div className="text-[11px] mb-3 space-y-0.5 border-b border-gray-200 pb-2">
              <div>Date: {startDate.toLocaleDateString()}</div>
              <div>Time: {startDate.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} - {endDate.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</div>
              <div>Customer: {customer ? customer.name : 'Walk-in'}</div>
              <div>Phone: {customer ? customer.phone : 'N/A'}</div>
              <div>Station: {station?.name}</div>
            </div>

            <table className="w-full text-[11px] mb-3">
              <thead>
                <tr className="border-b border-black text-[10px] uppercase">
                  <th className="text-left font-bold py-1">Item</th>
                  <th className="text-center font-bold py-1 w-10">Qty</th>
                  <th className="text-right font-bold py-1 w-16">Amt</th>
                </tr>
              </thead>
              <tbody>
                {bill.gameTime > 0 && (
                  <tr>
                    <td className="py-1">Gaming Time ({bill.gameMinutes} mins)</td>
                    <td className="text-center py-1">1</td>
                    <td className="text-right py-1">{currencyStr} {bill.gameTime.toFixed(2)}</td>
                  </tr>
                )}

                {(currentOrders || []).map((o, idx) => (
                  <tr key={idx}>
                    <td className="py-1">{o.name}</td>
                    <td className="text-center py-1">{o.quantity}</td>
                    <td className="text-right py-1">{currencyStr} {(o.price_at_order * o.quantity).toFixed(2)}</td>
                  </tr>
                ))}

                {bill.discount > 0 && (
                  <tr>
                    <td className="py-1 text-gray-600">Loyalty ({pointsToRedeem} pts)</td>
                    <td className="text-center py-1 text-gray-600">1</td>
                    <td className="text-right py-1 text-gray-600">- {currencyStr} {bill.discount.toFixed(2)}</td>
                  </tr>
                )}
                {bill.specialDiscountAmt > 0 && (
                  <tr>
                    <td className="py-1 text-gray-600">Special Discount</td>
                    <td className="text-center py-1 text-gray-600">1</td>
                    <td className="text-right py-1 text-gray-600">- {currencyStr} {bill.specialDiscountAmt.toFixed(2)}</td>
                  </tr>
                )}
                {bill.customDiscountAmt > 0 && (
                  <tr>
                    <td className="py-1 text-gray-600">Custom Discount</td>
                    <td className="text-center py-1 text-gray-600">1</td>
                    <td className="text-right py-1 text-gray-600">- {currencyStr} {bill.customDiscountAmt.toFixed(2)}</td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="border-t-2 border-black pt-2 flex justify-between font-bold text-sm">
              <span>Total:</span>
              <span>{currencyStr} {bill.total.toFixed(2)}</span>
            </div>

            <div className="mt-2 text-[10px] bg-gray-100 p-1.5 rounded text-gray-800">
              <span className="font-bold">Payment: </span>
              {paymentMode === 'cash' && `CASH (${currencyStr}${bill.total.toFixed(2)})`}
              {paymentMode === 'upi' && `UPI / ONLINE (${currencyStr}${bill.total.toFixed(2)})`}
              {paymentMode === 'wallet' && `WALLET (${currencyStr}${bill.total.toFixed(2)})`}
              {paymentMode === 'mixed' && `SPLIT: ${currencyStr}${parseFloat(splitCash || '0').toFixed(2)} Cash + ${currencyStr}${parseFloat(splitUpi || '0').toFixed(2)} UPI`}
              {paymentMode === 'group_split' && (
                <div className="mt-1">
                  <span className="font-semibold block mb-0.5">GROUP SPLIT ({groupShares.length} PLAYERS):</span>
                  {groupShares.map((s, idx) => (
                    <div key={idx} className="flex justify-between text-[9px] py-0.5 border-b border-gray-200 last:border-0">
                      <span>{s.customer_name} ({s.payment_mode.toUpperCase()})</span>
                      <span>{currencyStr} {Number(s.amount).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {settings?.loyalty_enabled !== false && (
              <div className="mt-4 text-center text-xs font-bold text-indigo-900">
                + {Math.floor(bill.total / (conversionRate || 10))} Loyalty Pts!
                {settings?.loyalty_expiry_enabled && (
                  <div className="text-[10px] font-normal mt-0.5 text-gray-500 italic">
                    (Expires in {settings.loyalty_expiry_days || 30} days)
                  </div>
                )}
              </div>
            )}
            
            <div className="mt-3 text-center text-[10px] italic text-gray-500 border-t border-gray-100 pt-2">
              {settings?.invoice_footer_msg || 'Thank you for gaming with us!'}
            </div>
          </div>
        </div>
      </DialogContent>

      <EditSessionCustomerModal
        open={isEditCustomerOpen}
        session={session}
        station={station}
        customer={customer}
        onClose={() => setIsEditCustomerOpen(false)}
        onUpdated={() => {
          setRefreshKey(k => k + 1);
        }}
      />
    </Dialog>
  );
}
