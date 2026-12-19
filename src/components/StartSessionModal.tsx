import { useState, useEffect, useMemo, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { db } from '../services/db';
import type { Station, Customer, MenuItem, Game } from '../types';
import { calculateDynamicCost } from '../lib/pricing';
import { fuzzySearch } from '../lib/search';
import { isValidIndianPhone, formatIndianPhone } from '../lib/utils';
import { getCanonicalPhoneKey, normalizePhoneDisplay } from '../lib/phone';
import { toast } from 'sonner';

interface StartSessionModalProps {
  station: Station | null;
  onClose: () => void;
  onStart: () => void;
}

export function StartSessionModal({ station, onClose, onStart }: StartSessionModalProps) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [combos, setCombos] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<import('../types').PricingCategory[]>([]);
  
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('walk-in');
  const [selectedComboId, setSelectedComboId] = useState<string>('none');
  const [isPrepaid, setIsPrepaid] = useState(false);
  const [prepaidHours, setPrepaidHours] = useState('0');
  const [prepaidMinutes, setPrepaidMinutes] = useState('0');
  const [loading, setLoading] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [delaySecs, setDelaySecs] = useState<number>(0);
  const [games, setGames] = useState<{game: Game, available: number}[]>([]);
  const [selectedGameIds, setSelectedGameIds] = useState<string[]>([]);
  const [numPlayers, setNumPlayers] = useState<number>(1);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (station) {
      setSelectedCustomerId('walk-in');
      setSelectedComboId('none');
      setIsPrepaid(false);
      setPrepaidHours('0');
      setPrepaidMinutes('0');
      setSelectedGameIds([]);
      setSearchQuery('');
      setIsCreatingCustomer(false);
      setNewCustName('');
      setNewCustPhone('');
      db.customers.getAll().then(setCustomers);
      db.menu.getAll().then(items => {
        setCombos(items.filter(i => i.category === 'combo' && i.active));
      });
      db.pricingCategories.getAll().then(setCategories);
      db.settings.get().then(settings => {
        setDelaySecs(settings.session_start_delay_sec || 0);
      });
      Promise.all([db.games.getAll(), db.sessions.getAll()]).then(([allGames, allSessions]) => {
        const activeSessions = allSessions.filter(s => s.status === 'active');
        
        let stationGames: Game[] = [];
        const installed = station.installed_games || [];
        const activeGames = allGames.filter(g => g.active !== false);

        if (installed.length > 0) {
          stationGames = activeGames.filter(g => 
            installed.includes(g.id) || 
            (g.seed_id && installed.includes(g.seed_id)) ||
            installed.some(instId => instId.toLowerCase() === g.name.toLowerCase())
          );
        } else {
          // If station has no games installed or empty installed_games
          stationGames = [];
        }

        const availableGames = stationGames.map(game => {
          const inUse = activeSessions.reduce((count, s) => {
            return count + (s.game_ids?.includes(game.id) ? 1 : 0);
          }, 0);
          return { game, available: Math.max(0, game.total_copies - inUse) };
        });
        setGames(availableGames);
      });
    } else {
      setCountdown(null);
    }
  }, [station]);

  const assignedCat = categories.find(c => c.id === station?.pricing_category_id);
  const availablePlayerCounts: number[] = useMemo(() => {
    if (assignedCat?.player_counts?.length) return assignedCat.player_counts;
    if (station?.player_rates) return Object.keys(station.player_rates).map(Number).sort((a, b) => a - b);
    return station?.type.startsWith('ps5') || station?.type === 'pool' || station?.type === 'snooker' || station?.type.includes('multi')
      ? [1, 2, 3, 4]
      : [1];
  }, [assignedCat, station]);

  useEffect(() => {
    if (availablePlayerCounts.length > 0 && !availablePlayerCounts.includes(numPlayers)) {
      setNumPlayers(availablePlayerCounts[0]);
    }
  }, [availablePlayerCounts, numPlayers]);

  const executeStart = async () => {
    if (!station) return;
    try {
      // Check if station already has an active session
      const existingSession = await db.sessions.getActiveByStation(station.id);
      if (existingSession) {
        toast.error(`Station "${station.name}" already has an active session in progress.`);
        onStart();
        onClose();
        return;
      }

      const selectedCombo = combos.find(c => c.id === selectedComboId);
      const assignedCat = categories.find(c => c.id === station.pricing_category_id);

      // Check if selected game has custom pricing
      const selectedGameObj = games.find(g => selectedGameIds.includes(g.game.id))?.game;
      const hasCustomGamePrice = Boolean(selectedGameObj?.has_custom_pricing && selectedGameObj.custom_hourly_rate);

      let pricing_snapshot: import('../types').PricingSnapshot | undefined;

      if (hasCustomGamePrice && selectedGameObj) {
        const customHourly = selectedGameObj.custom_hourly_rate || station.hourly_rate;
        const custom30Min = selectedGameObj.custom_rate_30min || Math.round(customHourly * 0.6);

        const customMatrix: Record<number, Record<number, number>> = {
          5:  { 1: Math.round(customHourly * (5/60)), 2: Math.round(customHourly * (5/60) * 1.4), 3: Math.round(customHourly * (5/60) * 1.8), 4: Math.round(customHourly * (5/60) * 2.2) },
          10: { 1: Math.round(customHourly * (10/60)), 2: Math.round(customHourly * (10/60) * 1.4), 3: Math.round(customHourly * (10/60) * 1.8), 4: Math.round(customHourly * (10/60) * 2.2) },
          15: { 1: Math.round(customHourly * (15/60)), 2: Math.round(customHourly * (15/60) * 1.4), 3: Math.round(customHourly * (15/60) * 1.8), 4: Math.round(customHourly * (15/60) * 2.2) },
          20: { 1: Math.round(customHourly * (20/60)), 2: Math.round(customHourly * (20/60) * 1.4), 3: Math.round(customHourly * (20/60) * 1.8), 4: Math.round(customHourly * (20/60) * 2.2) },
          25: { 1: Math.round(customHourly * (25/60)), 2: Math.round(customHourly * (25/60) * 1.4), 3: Math.round(customHourly * (25/60) * 1.8), 4: Math.round(customHourly * (25/60) * 2.2) },
          30: { 1: custom30Min, 2: Math.round(custom30Min * 1.4), 3: Math.round(custom30Min * 1.8), 4: Math.round(custom30Min * 2.2) },
          35: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (5/30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (5/30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (5/30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (5/30)) * 2.2) },
          40: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (10/30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (10/30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (10/30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (10/30)) * 2.2) },
          45: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (15/30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (15/30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (15/30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (15/30)) * 2.2) },
          50: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (20/30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (20/30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (20/30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (20/30)) * 2.2) },
          55: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (25/30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (25/30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (25/30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (25/30)) * 2.2) },
          60: { 1: customHourly, 2: Math.round(customHourly * 1.4), 3: Math.round(customHourly * 1.8), 4: Math.round(customHourly * 2.2) },
        };

        pricing_snapshot = {
          category_id: `game-${selectedGameObj.id}`,
          category_name: `${selectedGameObj.name} Special Rate`,
          durations: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
          player_counts: [1, 2, 3, 4],
          price_matrix: customMatrix,
          hourly_rate: customHourly,
          rate_30min: custom30Min,
        };
      } else if (assignedCat) {
        pricing_snapshot = {
          category_id: assignedCat.id,
          category_name: assignedCat.name,
          durations: assignedCat.durations,
          player_counts: assignedCat.player_counts,
          price_matrix: assignedCat.price_matrix,
          hourly_rate: assignedCat.hourly_rate,
        };
      } else if (station.player_rates) {
        pricing_snapshot = {
          durations: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
          player_counts: [1, 2, 3, 4],
          price_matrix: { 60: station.player_rates },
          hourly_rate: station.hourly_rate,
        };
      }
      
      const prepaidDuration = isPrepaid ? (parseInt(prepaidHours) || 0) * 60 + (parseInt(prepaidMinutes) || 0) : null;
      let baseAmount = selectedCombo ? selectedCombo.price : 0;
      if (!selectedCombo && prepaidDuration) {
        const { cost } = calculateDynamicCost(0, prepaidDuration * 60000, station, [], 0, numPlayers, pricing_snapshot || assignedCat);
        baseAmount = cost;
      }
      
      await db.sessions.add({
        station_id: station.id,
        customer_id: selectedCustomerId === 'walk-in' ? null : selectedCustomerId,
        start_time: Date.now(),
        end_time: null,
        prepaid_duration_mins: prepaidDuration,
        combo_id: selectedCombo ? selectedCombo.id : null,
        orders: [],
        base_amount: baseAmount,
        overtime_amount: 0,
        food_amount: 0,
        total_amount: 0,
        payment_mode: null,
        status: 'active',
        game_ids: selectedGameIds,
        num_players: availablePlayerCounts.length > 1 ? numPlayers : (availablePlayerCounts[0] || 1),
        pricing_snapshot
      });

      await db.stations.update(station.id, { status: 'occupied' });
      onStart();
      onClose();
      setSelectedGameIds([]);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
      setCountdown(null);
    }
  };

  const handleStart = async () => {
    setLoading(true);
    if (delaySecs > 0) {
      let current = delaySecs;
      setCountdown(current);
      
      const interval = setInterval(() => {
        current -= 1;
        if (current <= 0) {
          clearInterval(interval);
          executeStart();
        } else {
          setCountdown(current);
        }
      }, 1000);
    } else {
      executeStart();
    }
  };

  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [addingCustomerLoading, setAddingCustomerLoading] = useState(false);
  const newCustNameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isCreatingCustomer) {
      const t = window.setTimeout(() => newCustNameRef.current?.focus(), 0);
      return () => window.clearTimeout(t);
    }
  }, [isCreatingCustomer]);

  const openQuickAddFromSearch = () => {
    const q = searchQuery.trim();
    const digitsOnly = q.replace(/\D/g, '');
    if (digitsOnly.length >= 6 && /^\+?[\d\s-]+$/.test(q)) {
      setNewCustPhone(digitsOnly.slice(-10));
      setNewCustName('');
    } else if (q) {
      setNewCustName(q);
      setNewCustPhone('');
    }
    setIsCreatingCustomer(true);
  };

  const matchingQuickAddCustomer = useMemo(() => {
    const digits = newCustPhone.replace(/\D/g, '');
    if (digits.length < 10) return null;
    const key = getCanonicalPhoneKey(newCustPhone);
    return customers.find(c => getCanonicalPhoneKey(c.phone) === key) || null;
  }, [newCustPhone, customers]);

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) {
      toast.error('Please enter customer full name');
      return;
    }
    const trimmedPhone = newCustPhone.trim();
    if (trimmedPhone && !isValidIndianPhone(trimmedPhone)) {
      toast.error('Invalid phone number! Must be a 10-digit Indian mobile number starting with 6-9');
      return;
    }

    setAddingCustomerLoading(true);
    try {
      const formattedPhone = trimmedPhone ? formatIndianPhone(trimmedPhone) : '';

      // Check if customer already exists
      if (formattedPhone) {
        const newKey = getCanonicalPhoneKey(formattedPhone);
        const existing = customers.find(c => getCanonicalPhoneKey(c.phone) === newKey);
        if (existing) {
          toast.info(`Customer "${existing.name}" already exists with this phone. Selected existing profile.`);
          setSelectedCustomerId(existing.id);
          setIsCreatingCustomer(false);
          setNewCustName('');
          setNewCustPhone('');
          setAddingCustomerLoading(false);
          return;
        }
      }

      const newCust = await db.customers.add({
        name: newCustName.trim(),
        phone: formattedPhone,
        wallet_balance: 0,
        available_minutes: 0,
        loyalty_points: 0
      });

      const updatedCusts = await db.customers.getAll();
      setCustomers(updatedCusts);
      setSelectedCustomerId(newCust.id);
      setIsCreatingCustomer(false);
      setNewCustName('');
      setNewCustPhone('');
      toast.success('Customer created & selected!');
    } catch (err) {
      console.error('Failed to quick add customer:', err);
      toast.error('Failed to add customer');
    } finally {
      setAddingCustomerLoading(false);
    }
  };

  const filteredCustomers = fuzzySearch(customers, searchQuery, (c) => [
    c.name,
    c.phone
  ]);

  return (
    <Dialog open={!!station} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Start Session: {station?.name}</DialogTitle>
        </DialogHeader>
        
        {countdown !== null ? (
          <div className="flex flex-col items-center justify-center py-12 space-y-4">
            <div className="w-24 h-24 rounded-full border-4 border-indigo-500/30 border-t-indigo-500 animate-spin flex items-center justify-center relative">
              <span className="absolute text-3xl font-black text-indigo-400 animate-pulse" style={{ animationDuration: '1s' }}>
                {countdown}
              </span>
            </div>
            <p className="text-xl font-bold uppercase tracking-widest text-indigo-300">Starting Session...</p>
          </div>
        ) : (
          <div className="space-y-6 py-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-semibold text-foreground">Select Customer</Label>
                <button
                  type="button"
                  onClick={() => setIsCreatingCustomer((prev) => !prev)}
                  className="text-xs px-2.5 py-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                >
                  {isCreatingCustomer ? 'Cancel' : '+ Quick Add New Customer'}
                </button>
              </div>

              {/* Inline Quick Add Customer Form */}
              {isCreatingCustomer && (
                <form onSubmit={handleQuickAddCustomer} className="p-3.5 rounded-lg border border-indigo-500/30 bg-indigo-950/20 space-y-3">
                  <div className="text-xs font-bold text-indigo-300 uppercase tracking-wider">Add New Customer Profile</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <Label className="text-[11px] text-muted-foreground">Customer Name *</Label>
                      <Input
                        ref={newCustNameRef}
                        required
                        placeholder="e.g. Rahul Sharma"
                        value={newCustName}
                        onChange={(e) => setNewCustName(e.target.value)}
                        className="h-8 text-xs border-white/10 bg-black/40"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px] text-muted-foreground">Phone Number</Label>
                      <Input
                        placeholder="e.g. 9876543210"
                        value={newCustPhone}
                        onChange={(e) => setNewCustPhone(e.target.value)}
                        className={`h-8 text-xs border-white/10 bg-black/40 ${matchingQuickAddCustomer ? 'border-amber-500/50 text-amber-300' : ''}`}
                      />
                    </div>
                  </div>

                  {matchingQuickAddCustomer && (
                    <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
                      ℹ️ Existing customer <strong className="text-white">{matchingQuickAddCustomer.name}</strong> ({normalizePhoneDisplay(matchingQuickAddCustomer.phone)}) found. Saving will attach their profile!
                    </div>
                  )}

                  <Button type="submit" disabled={addingCustomerLoading} size="sm" className="w-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs h-8">
                    {addingCustomerLoading ? 'Saving...' : matchingQuickAddCustomer ? `Attach Existing Profile (${matchingQuickAddCustomer.name})` : 'Save & Select Customer'}
                  </Button>
                </form>
              )}

              {/* Distinct Walk-in Button */}
              <button 
                type="button"
                onClick={() => setSelectedCustomerId('walk-in')}
                className={`w-full text-left px-4 py-3 rounded-lg border transition-all ${
                  selectedCustomerId === 'walk-in' 
                    ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-300' 
                    : 'bg-black/20 border-white/10 text-muted-foreground hover:bg-black/40 hover:border-white/20'
                }`}
              >
                <div className="font-medium text-base">Walk-in Customer</div>
                <div className="text-xs opacity-70">No profile attached to this session</div>
              </button>

              <div className="relative mt-4">
                <Input 
                  placeholder="Or search registered customer by name/phone..." 
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="border-white/10 bg-black/20 text-sm"
                />
              </div>
              
              <div className="border border-white/5 rounded-lg bg-black/20 max-h-32 overflow-y-auto mt-2">
                {filteredCustomers.map(c => (
                  <div 
                    key={c.id} 
                    className={`p-3 text-sm cursor-pointer transition-colors border-b border-white/5 last:border-0 ${
                      selectedCustomerId === c.id 
                        ? 'bg-indigo-500/20 text-indigo-300 font-medium' 
                        : 'hover:bg-white/5 text-foreground'
                    }`}
                    onClick={() => setSelectedCustomerId(c.id)}
                  >
                    <div className="flex justify-between items-center">
                      <span>{c.name}</span>
                      <span className={`text-xs ${selectedCustomerId === c.id ? 'text-indigo-400/70' : 'text-muted-foreground'}`}>{c.phone}</span>
                    </div>
                  </div>
                ))}
                {searchQuery && filteredCustomers.length === 0 && (
                  <div className="p-4 text-center space-y-2">
                    <div className="text-sm text-muted-foreground">No matching customers found.</div>
                    <button
                      type="button"
                      onClick={openQuickAddFromSearch}
                      className="text-xs px-3 py-1.5 rounded-md bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 font-semibold transition-colors cursor-pointer"
                    >
                      + Quick Add &ldquo;{searchQuery.trim()}&rdquo;
                    </button>
                  </div>
                )}
              </div>
            </div>

          <div className="flex items-center justify-between border border-border p-3 rounded-md bg-background/50">
            <div className="space-y-0.5">
              <Label>Prepaid Session</Label>
              <p className="text-[10px] text-muted-foreground">Fixed duration instead of open tab</p>
            </div>
            <input 
              type="checkbox"
              checked={isPrepaid}
              onChange={(e) => setIsPrepaid(e.target.checked)}
              className="w-4 h-4 accent-indigo-600 bg-background border-border rounded cursor-pointer"
            />
          </div>

          {isPrepaid && (
            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-border">
              <div className="space-y-2">
                <Label>Hours</Label>
                <Input 
                  type="number" min="0" 
                  value={prepaidHours} onChange={(e) => setPrepaidHours(e.target.value)} 
                  className="bg-background border-border"
                />
              </div>
              <div className="space-y-2">
                <Label>Minutes</Label>
                <Input 
                  type="number" min="0" max="59" 
                  value={prepaidMinutes} onChange={(e) => setPrepaidMinutes(e.target.value)} 
                  className="bg-background border-border"
                />
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="combo">Select Combo (Optional)</Label>
            <Select value={selectedComboId} onValueChange={setSelectedComboId}>
              <SelectTrigger id="combo" className="border-border">
                <SelectValue placeholder="No Combo (Standard Hourly Rate)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Standard Hourly Rate (₹ {station?.hourly_rate}/hr)</SelectItem>
                {combos.map(combo => (
                  <SelectItem key={combo.id} value={combo.id}>
                    {combo.name} - ₹ {combo.price}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          
          {availablePlayerCounts.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="players">Number of Players</Label>
              <Select value={numPlayers.toString()} onValueChange={(v) => setNumPlayers(parseInt(v))}>
                <SelectTrigger id="players" className="border-border">
                  <SelectValue placeholder="Select Players" />
                </SelectTrigger>
                <SelectContent>
                  {availablePlayerCounts.map(count => (
                    <SelectItem key={count} value={count.toString()}>
                      {count} {count === 1 ? 'Player' : 'Players'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          
          <div className="space-y-2 pt-2 border-t border-white/10">
            <div className="flex justify-between items-center">
              <div className="space-y-0.5">
                <Label className="text-sm font-medium text-foreground">Select Game (Optional)</Label>
                <p className="text-[11px] text-muted-foreground">Select what game will be played on this unit</p>
              </div>
              {selectedGameIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedGameIds([])}
                  className="text-[11px] text-indigo-400 hover:text-indigo-300 font-medium"
                >
                  Clear ({selectedGameIds.length})
                </button>
              )}
            </div>

            {games.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1.5 bg-black/30 rounded-lg border border-white/10">
                {games.map(g => {
                  const isSelected = selectedGameIds.includes(g.game.id);
                  const isAvailable = g.available > 0 || isSelected;
                  
                  return (
                    <button
                      key={g.game.id}
                      type="button"
                      disabled={!isAvailable}
                      onClick={() => {
                        if (isSelected) {
                          setSelectedGameIds(prev => prev.filter(id => id !== g.game.id));
                        } else {
                          setSelectedGameIds([g.game.id]); // Single-click to select active game
                        }
                      }}
                      className={`relative text-left p-2.5 rounded-lg border transition-all flex flex-col justify-between gap-1.5 ${
                        isSelected 
                          ? 'bg-indigo-600/30 border-indigo-500 shadow-md shadow-indigo-500/20 text-white' 
                          : isAvailable 
                            ? 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10 hover:border-white/20 hover:text-white'
                            : 'opacity-40 bg-black/20 border-transparent cursor-not-allowed text-zinc-500'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <span className="font-semibold text-xs leading-snug line-clamp-2">{g.game.name}</span>
                        {isSelected && (
                          <span className="w-2 h-2 rounded-full bg-indigo-400 shrink-0 mt-1 shadow-sm shadow-indigo-400" />
                        )}
                      </div>
                      
                      <div className="flex items-center justify-between text-[10px]">
                        <span className={isSelected ? 'text-indigo-200' : 'text-zinc-400'}>
                          {isSelected ? 'Selected' : (isAvailable ? 'Available' : 'In Use')}
                        </span>
                        <div className="flex items-center gap-1">
                          {g.game.has_custom_pricing && g.game.custom_hourly_rate ? (
                            <span className="text-[9px] px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono font-bold">
                              ₹{g.game.custom_hourly_rate}/h
                            </span>
                          ) : null}
                          {g.game.category && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/5 uppercase tracking-wider font-mono opacity-70">
                              {g.game.category.toLowerCase().includes('multi') ? 'MP' : 'SP'}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-black/20 border border-white/5 text-center text-xs text-muted-foreground">
                No games installed on this station. You can configure installed games under Station Settings.
              </div>
            )}

            {/* Custom Game Pricing Banner */}
            {(() => {
              const customGame = games.find(g => selectedGameIds.includes(g.game.id) && g.game.has_custom_pricing)?.game;
              if (!customGame) return null;
              return (
                <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                  <span className="font-semibold text-amber-300 flex items-center gap-1.5">
                    ⚡ Premium Game Pricing: {customGame.name}
                  </span>
                  <span className="font-mono font-bold text-amber-200">
                    ₹{customGame.custom_hourly_rate}/hr {customGame.custom_rate_30min ? `(₹${customGame.custom_rate_30min} / 30m)` : ''}
                  </span>
                </div>
              );
            })()}
          </div>
        </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={loading} className="border-border">Cancel</Button>
          <Button onClick={handleStart} disabled={loading || countdown !== null} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            {loading && countdown === null ? 'Starting...' : 'Start Session'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
