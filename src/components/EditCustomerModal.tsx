import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { db } from '../services/db';
import type { Customer } from '../types';
import { isValidIndianPhone, formatIndianPhone } from '../lib/utils';
import { getCanonicalPhoneKey, normalizePhoneDisplay } from '../lib/phone';
import { toast } from 'sonner';

interface EditCustomerModalProps {
  open: boolean;
  customer: Customer | null;
  onClose: () => void;
  onUpdated: (updatedCustomer?: Customer) => void;
}

export function EditCustomerModal({ open, customer, onClose, onUpdated }: EditCustomerModalProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (customer) {
      setName(customer.name || '');
      setPhone(customer.phone ? customer.phone.replace('+91 ', '').replace(/\D/g, '') : '');
    } else {
      setName('');
      setPhone('');
    }
  }, [customer, open]);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!customer) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error('Customer name cannot be empty');
      return;
    }

    const trimmedPhone = phone.trim();
    if (trimmedPhone && !isValidIndianPhone(trimmedPhone)) {
      toast.error('Invalid phone number! Must be a 10-digit Indian mobile number starting with 6-9');
      return;
    }

    setLoading(true);
    try {
      const formattedPhone = trimmedPhone ? formatIndianPhone(trimmedPhone) : '';

      // Check for duplicate phone if changed
      if (formattedPhone) {
        const allCustomers = await db.customers.getAll();
        const newKey = getCanonicalPhoneKey(formattedPhone);
        const duplicate = allCustomers.find(
          c => c.id !== customer.id && getCanonicalPhoneKey(c.phone) === newKey
        );

        if (duplicate) {
          toast.error(
            `Phone ${normalizePhoneDisplay(duplicate.phone)} is already used by "${duplicate.name}".`
          );
          setLoading(false);
          return;
        }
      }

      const updatedData: Partial<Customer> = {
        name: trimmedName,
        phone: formattedPhone,
      };

      await db.customers.update(customer.id, updatedData);
      const updatedCustomer: Customer = {
        ...customer,
        ...updatedData,
      };

      toast.success('Customer details updated successfully!');
      onUpdated(updatedCustomer);
      onClose();
    } catch (err) {
      console.error('Failed to update customer:', err);
      toast.error('Failed to update customer details');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-xl">Edit Customer</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="edit-customer-name">Full Name *</Label>
            <Input
              id="edit-customer-name"
              placeholder="e.g. Rahul Sharma"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="border-border bg-background"
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-customer-phone">Phone Number (Optional)</Label>
            <div className="relative flex items-center">
              <span className="absolute left-3 text-muted-foreground text-sm">+91</span>
              <Input
                id="edit-customer-phone"
                placeholder="9876543210"
                value={phone}
                maxLength={10}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, '');
                  if (val.length <= 10) setPhone(val);
                }}
                className="border-border bg-background pl-11"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              Used for automated WhatsApp receipts and review requests.
            </p>
          </div>

          <DialogFooter className="pt-2 gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={loading} className="text-xs">
              Cancel
            </Button>
            <Button type="submit" disabled={loading} className="bg-primary text-primary-foreground text-xs">
              {loading ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
