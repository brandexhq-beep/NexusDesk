import { useState, useEffect, useMemo } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { db } from '../services/db';
import type { Customer } from '../types';
import { isValidIndianPhone, formatIndianPhone } from '../lib/utils';
import { getCanonicalPhoneKey, normalizePhoneDisplay } from '../lib/phone';
import { toast } from 'sonner';

interface AddCustomerModalProps {
  open: boolean;
  onClose: () => void;
  onAdd: () => void;
}

export function AddCustomerModal({ open, onClose, onAdd }: AddCustomerModalProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [allCustomers, setAllCustomers] = useState<Customer[]>([]);

  useEffect(() => {
    if (open) {
      db.customers.getAll().then(setAllCustomers);
      setName('');
      setPhone('');
    }
  }, [open]);

  const existingCustomer = useMemo(() => {
    if (!phone || phone.length < 10) return null;
    const key = getCanonicalPhoneKey(phone);
    return allCustomers.find(c => getCanonicalPhoneKey(c.phone) === key) || null;
  }, [phone, allCustomers]);

  const handleAdd = async () => {
    if (!name.trim()) {
      toast.error('Please enter customer full name');
      return;
    }
    if (!isValidIndianPhone(phone)) {
      toast.error('Invalid phone number! Must be a 10-digit Indian mobile number starting with 6-9');
      return;
    }

    setLoading(true);
    try {
      const newKey = getCanonicalPhoneKey(phone);
      const existing = allCustomers.find(c => getCanonicalPhoneKey(c.phone) === newKey);

      if (existing) {
        toast.error(`A customer with phone ${normalizePhoneDisplay(existing.phone)} already exists ("${existing.name}"). Avoid creating duplicates.`);
        setLoading(false);
        return;
      }

      await db.customers.add({
        name: name.trim(),
        phone: formatIndianPhone(phone),
        wallet_balance: 0,
        available_minutes: 0,
        loyalty_points: 0,
      });
      setName('');
      setPhone('');
      toast.success('Customer added successfully!');
      onAdd();
      onClose();
    } catch (e) {
      console.error(e);
      toast.error('Failed to add customer');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-sm">
        <DialogHeader>
          <DialogTitle>Add Customer</DialogTitle>
        </DialogHeader>
        
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="name">Full Name</Label>
            <Input 
              id="name" 
              placeholder="e.g. John Doe" 
              value={name} 
              onChange={(e) => setName(e.target.value)}
              className="border-border bg-background"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone">Phone Number</Label>
            <div className="relative flex items-center">
              <span className="absolute left-3 text-muted-foreground text-sm">+91</span>
              <Input 
                id="phone" 
                placeholder="9876543210" 
                value={phone} 
                maxLength={10}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, '');
                  if (val.length <= 10) setPhone(val);
                }}
                className={`border-border bg-background pl-10 ${existingCustomer ? 'border-amber-500/50' : ''}`}
              />
            </div>

            {existingCustomer && (
              <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-950/20 text-xs text-amber-300 space-y-1">
                <div className="font-semibold flex items-center gap-1">
                  ⚠️ Customer Already Exists
                </div>
                <p className="text-[11px] text-muted-foreground">
                  <span className="font-bold text-foreground font-mono">{existingCustomer.name}</span> is already registered with this mobile number ({normalizePhoneDisplay(existingCustomer.phone)}).
                </p>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={loading} className="border-border">Cancel</Button>
          <Button onClick={handleAdd} disabled={loading || !!existingCustomer} className="bg-primary text-primary-foreground hover:bg-primary/90">
            {loading ? 'Adding...' : 'Add Customer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
