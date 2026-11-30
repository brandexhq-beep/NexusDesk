import { useEffect, useState, useMemo } from 'react';
import { db } from '../services/db';
import type { Station, Session, Game, PricingCategory, PricingRule, Customer } from '../types';
import { buildSessionPricingSnapshot, bankSessionRateSegment } from '../lib/pricing';
import { fuzzySearch } from '../lib/search';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowRightLeft, Users, Gamepad2, Search, Check, Sparkles, Lock } from 'lucide-react';
import { toast } from 'sonner';

interface TransferSessionModalProps {
  session: Session | null;
  currentStation: Station | null;
  allStations: Station[];
  onClose: () => void;
  onSuccess: () => void;
}

export function TransferSessionModal({
  session,
  currentStation,
  allStations,
  onClose,
  onSuccess
}: TransferSessionModalProps) {
  const [targetStationId, setTargetStationId] = useState<string>('');
  const [numPlayers, setNumPlayers] = useState<number>(session?.num_players || 1);
  const [selectedGameIds, setSelectedGameIds] = useState<string[]>(session?.game_ids || []);
  const [gameSearch, setGameSearch] = useState<string>('');
  const [showAllGames, setShowAllGames] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState<PricingCategory[]>([]);
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [allGames, setAllGames] = useState<Game[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);

  useEffect(() => {
    db.pricingCategories.getAll().then(setCategories).catch(() => {});
    db.pricingRules.getAll().then(setRules).catch(() => {});
    db.games.getAll().then(list => setAllGames(list.filter(g => g.active))).catch(() => {});
  }, []);

  useEffect(() => {
    if (session) {
      setNumPlayers(session.num_players || 1);
      setSelectedGameIds(session.game_ids || []);
      setTargetStationId('');
      setGameSearch('');
      setShowAllGames(false);
      if (session.customer_id) {
        db.customers.getById(session.customer_id).then(c => setCustomer(c || null)).catch(() => setCustomer(null));
      } else {
        setCustomer(null);
      }
    }
  }, [session]);

  const effectiveStation = useMemo(
    () => allStations.find(s => s.id === targetStationId) || currentStation,
    [allStations, targetStationId, currentStation]
  );

  const stationGames = useMemo(() => {
    if (!effectiveStation) return allGames;
    const installedIds = effectiveStation.installed_games || [];
    if (showAllGames || installedIds.length === 0) return allGames;
    const installed = allGames.filter(g => installedIds.includes(g.id));
    const selectedExtras = allGames.filter(g => selectedGameIds.includes(g.id) && !installedIds.includes(g.id));
    return [...selectedExtras, ...installed];
  }, [allGames, effectiveStation, showAllGames, selectedGameIds]);

  const filteredGames = useMemo(() => {
    if (!gameSearch.trim()) return stationGames;
    return fuzzySearch(allGames, gameSearch, g => [g.name, g.category]);
  }, [allGames, stationGames, gameSearch]);

  if (!session || !currentStation || !effectiveStation) return null;

  const assignedCat = categories.find(c => c.id === effectiveStation.pricing_category_id);
  const availablePlayerCounts: number[] = assignedCat?.player_counts?.length
    ? assignedCat.player_counts
    : (session.pricing_snapshot?.player_counts?.length
        ? session.pricing_snapshot.player_counts
        : (effectiveStation.player_rates
            ? Object.keys(effectiveStation.player_rates).map(Number).sort((a, b) => a - b)
            : [1, 2, 3, 4]));

  const availableTargetStations = allStations.filter(
    s => s.id !== currentStation.id && s.status === 'free'
  );

  const selectedGameObjects = allGames.filter(g => selectedGameIds.includes(g.id));
  const customPricedSelected = selectedGameObjects.find(g => g.has_custom_pricing && g.custom_hourly_rate);
  const updatedSnapshot = buildSessionPricingSnapshot(selectedGameObjects, effectiveStation, assignedCat);

  const oldRate = session.pricing_snapshot?.hourly_rate ?? currentStation.hourly_rate;
  const newRate = updatedSnapshot?.hourly_rate ?? effectiveStation.hourly_rate;
  const oldCatId = session.pricing_snapshot?.category_id ?? currentStation.pricing_category_id;
  const newCatId = updatedSnapshot?.category_id ?? effectiveStation.pricing_category_id;
  const rateOrPlayersChanged =
    !session.combo_id &&
    (numPlayers !== (session.num_players || 1) ||
      oldRate !== newRate ||
      oldCatId !== newCatId ||
      effectiveStation.id !== currentStation.id);

  const totalFreeMinutes = (session.prepaid_duration_mins || 0) + (customer?.available_minutes || 0);
  const previewBank = rateOrPlayersChanged
    ? bankSessionRateSegment(session, currentStation, rules, totalFreeMinutes)
    : null;

  const toggleGame = (gameId: string) => {
    setSelectedGameIds(prev =>
      prev.includes(gameId) ? prev.filter(id => id !== gameId) : [...prev, gameId]
    );
  };

  const buildUpdatePayload = (stationOverride?: string) => {
    const payload: Partial<Session> = {
      num_players: numPlayers,
      game_ids: selectedGameIds,
      pricing_snapshot: updatedSnapshot,
    };

    if (stationOverride) {
      payload.station_id = stationOverride;
    }

    if (rateOrPlayersChanged) {
      const banked = bankSessionRateSegment(session, currentStation, rules, totalFreeMinutes);
      payload.base_amount = banked.base_amount;
      payload.billing_segment_start = banked.billing_segment_start;
      payload.billing_segment_paused_ms = banked.billing_segment_paused_ms;
      payload.billing_free_mins_used = banked.billing_free_mins_used;
      payload.extended_minutes = banked.extended_minutes;
    }

    return payload;
  };

  const handleSaveSessionChanges = async () => {
    setLoading(true);
    try {
      const payload = buildUpdatePayload();
      await db.sessions.update(session.id, payload);

      const gameSummary = selectedGameObjects.length > 0
        ? selectedGameObjects.map(g => g.name).join(', ')
        : 'No game tagged';
      toast.success(
        rateOrPlayersChanged && payload.base_amount !== undefined
          ? `Updated: ${gameSummary} (${numPlayers}P) • ₹${payload.base_amount.toFixed(0)} locked so far`
          : `Updated: ${gameSummary} (${numPlayers}P)`
      );
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || 'Failed to update session');
    } finally {
      setLoading(false);
    }
  };

  const handleTransfer = async () => {
    if (!targetStationId) {
      toast.error('Please select a target station');
      return;
    }

    const targetStation = allStations.find(s => s.id === targetStationId);
    if (!targetStation) return;

    setLoading(true);
    try {
      const payload = buildUpdatePayload(targetStationId);
      await db.sessions.update(session.id, payload);

      await db.stations.update(currentStation.id, { status: 'free' });
      await db.stations.update(targetStationId, { status: 'occupied' });

      toast.success(`Session transferred from ${currentStation.name} to ${targetStation.name}`);
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || 'Failed to transfer session');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={!!session} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto bg-card border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-foreground">
            <Gamepad2 className="w-5 h-5 text-cyan-400" />
            Manage Session — {currentStation.name}
          </DialogTitle>
          <DialogDescription>
            Switch running game, update player count (1P–4P), or move to another station.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* 1. Mid-Session Player Count */}
          {availablePlayerCounts.length > 1 && (
            <div className="space-y-2">
              <Label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
                <Users className="w-3.5 h-3.5 text-cyan-400" />
                Number of Players
              </Label>
              <div className="grid grid-cols-4 gap-2">
                {availablePlayerCounts.map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setNumPlayers(p)}
                    className={`py-2 text-xs rounded-lg font-bold border transition-all ${
                      numPlayers === p
                        ? 'bg-cyan-500 border-cyan-400 text-black shadow-md'
                        : 'bg-black/30 border-white/10 text-muted-foreground hover:text-white hover:border-white/25'
                    }`}
                  >
                    {p} Player{p > 1 ? 's' : ''}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 2. Switch / Change Running Game */}
          <div className="space-y-2 pt-3 border-t border-white/10">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
                <Gamepad2 className="w-3.5 h-3.5 text-indigo-400" />
                Running Game ({selectedGameIds.length} selected)
              </Label>
              <div className="flex items-center gap-2">
                {selectedGameIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedGameIds([])}
                    className="text-[11px] text-muted-foreground hover:text-red-400 underline"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowAllGames(v => !v)}
                  className="text-[11px] text-indigo-400 hover:text-indigo-300 font-medium"
                >
                  {showAllGames ? 'Station Games Only' : 'Show All Games'}
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search games (e.g. WWE, GTA, FC 26)..."
                value={gameSearch}
                onChange={(e) => setGameSearch(e.target.value)}
                className="pl-8 h-8 text-xs bg-black/30 border-white/10"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 max-h-[190px] overflow-y-auto pr-1">
              {filteredGames.map(game => {
                const isSelected = selectedGameIds.includes(game.id);
                return (
                  <button
                    key={game.id}
                    type="button"
                    onClick={() => toggleGame(game.id)}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg text-left text-xs border transition-all ${
                      isSelected
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100 font-semibold'
                        : 'bg-black/25 border-white/10 text-muted-foreground hover:text-white hover:border-white/25'
                    }`}
                  >
                    <span className="truncate">{game.name}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      {game.has_custom_pricing && game.custom_hourly_rate ? (
                        <span className="text-[10px] px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">
                          ₹{game.custom_hourly_rate}
                        </span>
                      ) : null}
                      {isSelected && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                    </span>
                  </button>
                );
              })}
              {filteredGames.length === 0 && (
                <div className="col-span-2 text-center py-4 text-xs text-muted-foreground">
                  No matching games found.
                </div>
              )}
            </div>

            {customPricedSelected && (
              <div className="flex items-center gap-2 text-[11px] bg-amber-500/10 border border-amber-500/30 text-amber-300 px-2.5 py-1.5 rounded-lg">
                <Sparkles className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                <span>
                  Custom rate active for <strong>{customPricedSelected.name}</strong>: ₹{customPricedSelected.custom_hourly_rate}/hr
                </span>
              </div>
            )}

            {rateOrPlayersChanged && previewBank && (
              <div className="flex items-start gap-2 text-[11px] bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 px-2.5 py-2 rounded-lg">
                <Lock className="w-3.5 h-3.5 shrink-0 text-emerald-400 mt-0.5" />
                <span>
                  <strong>Fair Rate Lock:</strong> ₹{previewBank.base_amount.toFixed(2)} accrued so far will stay locked at the previous rate; the new rate ({numPlayers}P • ₹{newRate}/hr) starts from right now.
                </span>
              </div>
            )}
          </div>

          {/* 3. Optional Station Transfer */}
          <div className="space-y-2 pt-3 border-t border-white/10">
            <Label className="text-xs font-semibold flex items-center gap-1.5 text-muted-foreground">
              <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-400" />
              Transfer to Another Station (Optional)
            </Label>
            {availableTargetStations.length === 0 ? (
              <p className="text-xs text-muted-foreground bg-black/20 p-2 rounded border border-white/5">
                No other free stations available right now.
              </p>
            ) : (
              <Select value={targetStationId} onValueChange={setTargetStationId}>
                <SelectTrigger className="bg-background border-border h-9 text-xs">
                  <SelectValue placeholder="Keep on current station (or pick a free unit)..." />
                </SelectTrigger>
                <SelectContent className="bg-card border-border">
                  {availableTargetStations.map(st => (
                    <SelectItem key={st.id} value={st.id}>
                      {st.name} (₹{st.hourly_rate}/hr)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
          <Button
            disabled={loading}
            onClick={handleSaveSessionChanges}
            className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold gap-2 flex-1"
          >
            <Check className="w-4 h-4" /> Save Game &amp; Players
          </Button>
          {availableTargetStations.length > 0 && targetStationId && (
            <Button
              disabled={loading}
              onClick={handleTransfer}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold gap-2 flex-1"
            >
              <ArrowRightLeft className="w-4 h-4" /> Transfer Station
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
