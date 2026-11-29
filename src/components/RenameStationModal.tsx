import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { db } from '../services/db';
import type { Station } from '../types';
import { toast } from 'sonner';

interface RenameStationModalProps {
  station: Station | null;
  open: boolean;
  onClose: () => void;
  onRenamed: () => void;
}

export function RenameStationModal({ station, open, onClose, onRenamed }: RenameStationModalProps) {
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open && station) {
      setName(station.name || '');
    }
  }, [open, station]);

  if (!station) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('Station name cannot be empty');
      return;
    }

    setLoading(true);
    try {
      await db.stations.update(station.id, { name: trimmed });
      toast.success(`Station renamed to "${trimmed}"`);
      onRenamed();
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Failed to rename station');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-sm">
        <DialogHeader>
          <DialogTitle>Rename Station</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="rename-station-input">Station Name</Label>
            <Input
              id="rename-station-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. VIP Console 1"
              autoFocus
              className="bg-background border-border"
            />
            <p className="text-xs text-muted-foreground">
              Type the new name for this station unit. Pricing and history will be preserved.
            </p>
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose} className="border-border">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              {loading ? 'Saving...' : 'Save Name'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
