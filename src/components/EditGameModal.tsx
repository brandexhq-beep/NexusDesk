import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { db } from '../services/db';
import type { Game, Station } from '../types';
import { toast } from 'sonner';

interface EditGameModalProps {
  game: Game | null;
  open: boolean;
  onClose: () => void;
  onUpdate: () => void;
}

export function EditGameModal({ game, open, onClose, onUpdate }: EditGameModalProps) {
  const [name, setName] = useState('');
  const [copies, setCopies] = useState('1');
  const [category, setCategory] = useState('');
  const [active, setActive] = useState(true);
  const [hasCustomPricing, setHasCustomPricing] = useState(false);
  const [customHourlyRate, setCustomHourlyRate] = useState('300');
  const [customRate30min, setCustomRate30min] = useState('200');
  const [loading, setLoading] = useState(false);
  const [stations, setStations] = useState<Station[]>([]);
  const [selectedStationIds, setSelectedStationIds] = useState<string[]>([]);

  useEffect(() => {
    if (open && game) {
      setName(game.name || '');
      setCopies(String(game.total_copies || 1));
      setCategory(game.category || '');
      setActive(game.active !== false);
      setHasCustomPricing(Boolean(game.has_custom_pricing));
      setCustomHourlyRate(game.custom_hourly_rate ? String(game.custom_hourly_rate) : '300');
      setCustomRate30min(game.custom_rate_30min ? String(game.custom_rate_30min) : '200');

      db.stations.getAll().then((allStations) => {
        setStations(allStations);
        const installed = allStations
          .filter((st) => {
            const list = st.installed_games || [];
            return list.includes(game.id) || (game.seed_id && list.includes(game.seed_id));
          })
          .map((st) => st.id);
        setSelectedStationIds(installed);
      });
    }
  }, [open, game]);

  if (!game) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error('Game name is required');
      return;
    }

    setLoading(true);
    try {
      const payload: Partial<Game> = {
        name: trimmedName,
        total_copies: parseInt(copies, 10) || 1,
        category: category.trim() || undefined,
        active,
        has_custom_pricing: hasCustomPricing,
        custom_hourly_rate: hasCustomPricing ? (parseFloat(customHourlyRate) || 0) : undefined,
        custom_rate_30min: hasCustomPricing ? (parseFloat(customRate30min) || 0) : undefined,
      };

      await db.games.update(game.id, payload);

      // Update station assignments
      for (const st of stations) {
        const isSelected = selectedStationIds.includes(st.id);
        const currentList = st.installed_games || [];
        const isCurrentlyInstalled = currentList.includes(game.id) || (game.seed_id && currentList.includes(game.seed_id));

        if (isSelected && !isCurrentlyInstalled) {
          await db.stations.update(st.id, { installed_games: [...currentList, game.id] });
        } else if (!isSelected && isCurrentlyInstalled) {
          const filtered = currentList.filter((id) => id !== game.id && id !== game.seed_id);
          await db.stations.update(st.id, { installed_games: filtered });
        }
      }

      toast.success(`Updated "${trimmedName}" successfully!`);
      onUpdate();
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Failed to update game details');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border sm:max-w-[440px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Game: {game.name}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="edit-name">Game Name</Label>
            <Input
              id="edit-name"
              placeholder="e.g. GTA 6"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="bg-background border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-category">Category (Optional)</Label>
            <Input
              id="edit-category"
              placeholder="e.g. SINGLE PLAYER or ACTION"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="bg-background border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-copies">Total Physical Copies</Label>
            <Input
              id="edit-copies"
              type="number"
              min="1"
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
              required
              className="bg-background border-border"
            />
          </div>

          {/* Custom Game Pricing Section */}
          <div className="p-3.5 border border-amber-500/30 rounded-lg bg-amber-950/20 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <Label className="text-sm font-semibold text-amber-300 cursor-pointer" htmlFor="edit-pricing-toggle">
                  Custom Game Pricing (Optional)
                </Label>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Charge premium rates when this game is selected (e.g. GTA 6).
                </p>
              </div>
              <input
                id="edit-pricing-toggle"
                type="checkbox"
                checked={hasCustomPricing}
                onChange={(e) => setHasCustomPricing(e.target.checked)}
                className="w-4 h-4 accent-amber-500 bg-background border-border rounded cursor-pointer"
              />
            </div>

            {hasCustomPricing && (
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-amber-500/20">
                <div className="space-y-1">
                  <Label className="text-xs text-amber-200">1 Hour Rate (₹)</Label>
                  <Input
                    type="number"
                    min="1"
                    placeholder="300"
                    value={customHourlyRate}
                    onChange={(e) => setCustomHourlyRate(e.target.value)}
                    className="h-8 text-xs bg-background border-amber-500/40"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-amber-200">30-Min Rate (₹)</Label>
                  <Input
                    type="number"
                    min="1"
                    placeholder="200"
                    value={customRate30min}
                    onChange={(e) => setCustomRate30min(e.target.value)}
                    className="h-8 text-xs bg-background border-amber-500/40"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Installed Stations */}
          <div className="space-y-2">
            <Label>Installed on Stations</Label>
            <div className="grid grid-cols-2 gap-2 border border-white/10 rounded-lg p-2.5 bg-black/20 max-h-32 overflow-y-auto">
              {stations.map((st) => (
                <label key={st.id} className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={selectedStationIds.includes(st.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedStationIds((prev) => [...prev, st.id]);
                      } else {
                        setSelectedStationIds((prev) => prev.filter((id) => id !== st.id));
                      }
                    }}
                    className="w-3.5 h-3.5 accent-indigo-600 rounded bg-background border-border cursor-pointer"
                  />
                  <span className="truncate">{st.name}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Active Status */}
          <div className="flex items-center justify-between p-3 border border-border rounded-lg bg-background/50">
            <div className="space-y-0.5">
              <Label className="text-sm cursor-pointer" htmlFor="edit-active-status">Active Status</Label>
              <div className="text-xs text-muted-foreground">
                When active, players and staff can select this game for sessions.
              </div>
            </div>
            <input
              id="edit-active-status"
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="w-4 h-4 accent-indigo-600 bg-background border-border rounded cursor-pointer"
            />
          </div>

          <DialogFooter className="pt-3">
            <Button type="button" variant="outline" onClick={onClose} className="border-border">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              {loading ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
