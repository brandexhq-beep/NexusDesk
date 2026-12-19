import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { db } from '../services/db';
import type { Customer, Session, Station } from '../types';
import { isValidIndianPhone, formatIndianPhone } from '../lib/utils';
import { getCanonicalPhoneKey } from '../lib/phone';
import { fuzzySearch } from '../lib/search';
import { toast } from 'sonner';
import { Search, UserCheck, UserX, Pencil } from 'lucide-react';

interface EditSessionCustomerModalProps {
  open: boolean;
  session: Session | null;
  station: Station | null;
  customer: Customer | null;
  onClose: () => void;
  onUpdated: () => void;
}

export function EditSessionCustomerModal({
  open,
  session,
  station,
  customer,
  onClose,
  onUpdated
}: EditSessionCustomerModalProps) {
  const [activeTab, setActiveTab] = useState<'fix-typo' | 'switch-customer'>('fix-typo');

  // Fix Typo Form
  const [typoName, setTypoName] = useState('');
  const [typoPhone, setTypoPhone] = useState('');
  const [savingTypo, setSavingTypo] = useState(false);

  // Switch Customer Form
  const [allCustomers, setAllCustomers] = useState<Customer[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [savingSwitch, setSavingSwitch] = useState(false);

  // Quick Add inside switch
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [addingCustomer, setAddingCustomer] = useState(false);

  useEffect(() => {
    if (open) {
      if (customer) {
        setTypoName(customer.name || '');
        setTypoPhone(customer.phone ? customer.phone.replace('+91 ', '').replace(/\D/g, '') : '');
        setActiveTab('fix-typo');
        setSelectedCustomerId(customer.id);
      } else {
        setTypoName('');
        setTypoPhone('');
        setActiveTab('switch-customer');
        setSelectedCustomerId('walk-in');
      }

      setIsQuickAddOpen(false);
      setNewCustName('');
      setNewCustPhone('');
      setSearchQuery('');

      db.customers.getAll().then(setAllCustomers);
    }
  }, [open, customer, session]);

  if (!session || !station) return null;

  // 1. Fix Typo in Attached Customer
  const handleSaveTypo = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!customer) return;

    const trimmedName = typoName.trim();
    if (!trimmedName) {
      toast.error('Customer name cannot be empty');
      return;
    }

    const trimmedPhone = typoPhone.trim();
    if (trimmedPhone && !isValidIndianPhone(trimmedPhone)) {
      toast.error('Invalid phone number! Must be a 10-digit Indian mobile number starting with 6-9');
      return;
    }

    setSavingTypo(true);
    try {
      const formattedPhone = trimmedPhone ? formatIndianPhone(trimmedPhone) : '';

      // Check duplicate phone if changed
      if (formattedPhone) {
        const newKey = getCanonicalPhoneKey(formattedPhone);
        const dup = allCustomers.find(
          c => c.id !== customer.id && getCanonicalPhoneKey(c.phone) === newKey
        );
        if (dup) {
          toast.error(`Phone ${formattedPhone} is already registered under "${dup.name}".`);
          setSavingTypo(false);
          return;
        }
      }

      await db.customers.update(customer.id, {
        name: trimmedName,
        phone: formattedPhone
      });

      customer.name = trimmedName;
      customer.phone = formattedPhone;

      toast.success(`Updated customer name to "${trimmedName}"!`);
      onUpdated();
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Failed to update customer details');
    } finally {
      setSavingTypo(false);
    }
  };

  // 2. Switch Customer on Session
  const handleSaveSwitch = async () => {
    setSavingSwitch(true);
    try {
      const targetId = selectedCustomerId === 'walk-in' ? null : selectedCustomerId;
      await db.sessions.update(session.id, {
        customer_id: targetId
      });

      if (targetId) {
        const found = allCustomers.find(c => c.id === targetId);
        toast.success(`Attached "${found?.name || 'Customer'}" to active session!`);
      } else {
        toast.success('Session switched to Walk-in customer!');
      }

      onUpdated();
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Failed to switch customer on session');
    } finally {
      setSavingSwitch(false);
    }
  };

  // Quick Add new customer and attach directly
  const handleQuickAddAndAttach = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newCustName.trim();
    if (!trimmedName) {
      toast.error('Customer name is required');
      return;
    }

    const trimmedPhone = newCustPhone.trim();
    if (trimmedPhone && !isValidIndianPhone(trimmedPhone)) {
      toast.error('Invalid phone number! Must be a 10-digit Indian mobile number starting with 6-9');
      return;
    }

    setAddingCustomer(true);
    try {
      const formattedPhone = trimmedPhone ? formatIndianPhone(trimmedPhone) : '';

      if (formattedPhone) {
        const newKey = getCanonicalPhoneKey(formattedPhone);
        const dup = allCustomers.find(c => getCanonicalPhoneKey(c.phone) === newKey);
        if (dup) {
          toast.error(`Phone is already registered to "${dup.name}". Selected existing profile instead.`);
          setSelectedCustomerId(dup.id);
          setIsQuickAddOpen(false);
          setAddingCustomer(false);
          return;
        }
      }

      const newCust = await db.customers.add({
        name: trimmedName,
        phone: formattedPhone,
        wallet_balance: 0,
        available_minutes: 0,
        loyalty_points: 0
      });

      // Directly update session to this new customer
      await db.sessions.update(session.id, {
        customer_id: newCust.id
      });

      toast.success(`Created & attached "${trimmedName}" to this active session!`);
      onUpdated();
      onClose();
    } catch (err) {
      console.error(err);
      toast.error('Failed to create customer');
    } finally {
      setAddingCustomer(false);
    }
  };

  const filteredCustomers = fuzzySearch(allCustomers, searchQuery, (c) => [
    c.name,
    c.phone
  ]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <Pencil className="w-5 h-5 text-indigo-400" />
            Edit Session Customer - {station.name}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            Fix a wrong name or typo, or switch the player profile without resetting the running timer.
          </p>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full mt-2">
          <TabsList className="grid grid-cols-2 w-full bg-black/40 border border-white/10">
            <TabsTrigger value="fix-typo" disabled={!customer} className="text-xs">
              Fix Name / Phone Typo
            </TabsTrigger>
            <TabsTrigger value="switch-customer" className="text-xs">
              Switch / Assign Profile
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: FIX TYPO IN CURRENT CUSTOMER */}
          <TabsContent value="fix-typo" className="space-y-4 pt-3">
            {customer ? (
              <form onSubmit={handleSaveTypo} className="space-y-3">
                <div className="p-3 rounded-lg bg-indigo-950/30 border border-indigo-500/20 text-xs text-indigo-300">
                  Correcting details for <strong>{customer.name}</strong> will update this active session,
                  future invoices, and their customer profile record.
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="session-typo-name" className="text-xs">Correct Full Name *</Label>
                  <Input
                    id="session-typo-name"
                    value={typoName}
                    onChange={(e) => setTypoName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="border-white/10 bg-background text-sm"
                    autoFocus
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="session-typo-phone" className="text-xs">Phone Number (Optional)</Label>
                  <div className="relative flex items-center">
                    <span className="absolute left-3 text-muted-foreground text-xs">+91</span>
                    <Input
                      id="session-typo-phone"
                      value={typoPhone}
                      maxLength={10}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '');
                        if (val.length <= 10) setTypoPhone(val);
                      }}
                      placeholder="9876543210"
                      className="border-white/10 bg-background pl-10 text-sm"
                    />
                  </div>
                </div>

                <DialogFooter className="pt-2 gap-2 sm:gap-0">
                  <Button type="button" variant="outline" onClick={onClose} disabled={savingTypo} className="text-xs">
                    Cancel
                  </Button>
                  <Button type="submit" disabled={savingTypo} className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs">
                    {savingTypo ? 'Saving...' : 'Save & Update Active Session'}
                  </Button>
                </DialogFooter>
              </form>
            ) : (
              <div className="p-6 text-center text-sm text-muted-foreground">
                This session currently has no customer attached (Walk-in).
                Switch to the "Switch / Assign Profile" tab to link a customer.
              </div>
            )}
          </TabsContent>

          {/* TAB 2: SWITCH / REASSIGN CUSTOMER */}
          <TabsContent value="switch-customer" className="space-y-3 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Select customer to attach to this active station:</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setIsQuickAddOpen(!isQuickAddOpen)}
                className="text-xs text-indigo-300 hover:text-indigo-200 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 h-7 px-2.5"
              >
                {isQuickAddOpen ? 'Cancel' : '+ Quick Add New Customer'}
              </Button>
            </div>

            {/* Inline Quick Add */}
            {isQuickAddOpen && (
              <form onSubmit={handleQuickAddAndAttach} className="p-3 rounded-lg border border-indigo-500/30 bg-indigo-950/20 space-y-2.5">
                <div className="text-xs font-bold text-indigo-300 uppercase tracking-wider">Quick Register New Customer</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px] text-muted-foreground">Full Name *</Label>
                    <Input
                      autoFocus
                      required
                      placeholder="e.g. Aryan Khan"
                      value={newCustName}
                      onChange={(e) => setNewCustName(e.target.value)}
                      className="h-8 text-xs border-white/10 bg-black/40"
                    />
                  </div>
                  <div>
                    <Label className="text-[11px] text-muted-foreground">Phone Number</Label>
                    <Input
                      placeholder="9876543210"
                      value={newCustPhone}
                      maxLength={10}
                      onChange={(e) => setNewCustPhone(e.target.value.replace(/\D/g, ''))}
                      className="h-8 text-xs border-white/10 bg-black/40"
                    />
                  </div>
                </div>
                <Button type="submit" disabled={addingCustomer} size="sm" className="w-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs h-7">
                  {addingCustomer ? 'Registering...' : 'Create & Attach to Session'}
                </Button>
              </form>
            )}

            {/* Walk-in Option */}
            <div
              onClick={() => setSelectedCustomerId('walk-in')}
              className={`p-2.5 rounded-lg border cursor-pointer transition-all flex items-center justify-between ${
                selectedCustomerId === 'walk-in'
                  ? 'bg-indigo-600/20 border-indigo-500 text-indigo-200'
                  : 'bg-black/20 border-white/10 hover:bg-white/5 text-muted-foreground'
              }`}
            >
              <div className="flex items-center gap-2">
                <UserX className="w-4 h-4 text-muted-foreground" />
                <div>
                  <div className="text-xs font-semibold text-foreground">Walk-in Customer</div>
                  <div className="text-[10px] text-muted-foreground">No account or phone number attached</div>
                </div>
              </div>
              {selectedCustomerId === 'walk-in' && <UserCheck className="w-4 h-4 text-indigo-400" />}
            </div>

            {/* Customer Search & List */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search registered members by name or phone..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 text-xs h-8 border-white/10 bg-black/30"
              />
            </div>

            <div className="border border-white/10 rounded-lg bg-black/30 max-h-36 overflow-y-auto divide-y divide-white/5">
              {filteredCustomers.length === 0 ? (
                <div className="p-3 text-center text-xs text-muted-foreground">No matching customers found</div>
              ) : (
                filteredCustomers.map(c => (
                  <div
                    key={c.id}
                    onClick={() => setSelectedCustomerId(c.id)}
                    className={`p-2.5 text-xs cursor-pointer transition-colors flex items-center justify-between ${
                      selectedCustomerId === c.id
                        ? 'bg-indigo-600/25 text-indigo-200 font-medium'
                        : 'hover:bg-white/5 text-foreground'
                    }`}
                  >
                    <div>
                      <div className="font-semibold">{c.name}</div>
                      <div className="text-[10px] text-muted-foreground">{c.phone || 'No phone'}</div>
                    </div>
                    {selectedCustomerId === c.id && <UserCheck className="w-4 h-4 text-indigo-400" />}
                  </div>
                ))
              )}
            </div>

            <DialogFooter className="pt-2 gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={onClose} disabled={savingSwitch} className="text-xs">
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleSaveSwitch}
                disabled={savingSwitch || (customer ? customer.id === selectedCustomerId : selectedCustomerId === 'walk-in')}
                className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs"
              >
                {savingSwitch ? 'Switching...' : 'Confirm Switch'}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
