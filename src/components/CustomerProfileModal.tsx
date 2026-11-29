import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { db, whatsapp } from '../services/db';
import type { Customer, Session, Station, AppSettings } from '../types';
import { SessionDetailsModal } from './SessionDetailsModal';
import { EditPaymentModal } from './EditPaymentModal';
import { isValidIndianPhone, formatIndianPhone } from '../lib/utils';
import { getLoyaltyExpiryInfo, generateLoyaltyNudgeMessage } from '../lib/loyalty';
import { Clock, Send } from 'lucide-react';
import { toast } from 'sonner';

interface CustomerProfileModalProps {
  customer: Customer | null;
  onClose: () => void;
}

export function CustomerProfileModal({ customer, onClose }: CustomerProfileModalProps) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [currency, setCurrency] = useState('₹');
  const [loading, setLoading] = useState(true);
  const [selectedSession, setSelectedSession] = useState<Session | null>(null);
  const [editPaymentSession, setEditPaymentSession] = useState<Session | null>(null);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [sendingNudge, setSendingNudge] = useState(false);

  useEffect(() => {
    if (customer) {
      setLoading(true);
      setEditName(customer.name || '');
      setEditPhone(customer.phone ? customer.phone.replace('+91 ', '').replace(/\D/g, '') : '');
      setIsEditingProfile(false);
      Promise.all([
        db.sessions.getAll(),
        db.stations.getAll(),
        db.settings.get()
      ]).then(([allSessions, allStations, appSettings]) => {
        // Filter sessions for this customer that are finished
        const customerSessions = allSessions
          .filter(s => s.customer_id === customer.id && s.status === 'completed')
          .sort((a, b) => Number(b.start_time) - Number(a.start_time));
        
        setSessions(customerSessions);
        setStations(allStations);
        setSettings(appSettings);
        setCurrency(appSettings.currency_symbol || '₹');
      }).finally(() => setLoading(false));
    } else {
      setSessions([]);
    }
  }, [customer]);

  if (!customer) return null;

  const expiryInfo = getLoyaltyExpiryInfo(customer, settings);

  const handleSendNudge = async () => {
    if (!customer.phone || !settings) return;
    setSendingNudge(true);
    try {
      const text = generateLoyaltyNudgeMessage(customer, settings, expiryInfo);
      await whatsapp.sendInvoice({
        phone: customer.phone,
        message: text,
        eventId: `loyalty_nudge_${customer.id}_${Date.now()}`,
        bypassDailyLimit: true,
      });
      await db.customers.update(customer.id, { loyalty_reminder_sent: true });
      customer.loyalty_reminder_sent = true;
      toast.success(`Expiry reminder sent via WhatsApp to ${customer.phone}!`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to send WhatsApp reminder');
    } finally {
      setSendingNudge(false);
    }
  };

  const handleSaveProfile = async () => {
    const trimmedName = editName.trim();
    if (!trimmedName) {
      toast.error('Customer name cannot be empty');
      return;
    }

    const trimmedPhone = editPhone.trim();
    if (trimmedPhone && !isValidIndianPhone(trimmedPhone)) {
      toast.error('Invalid phone number! Must be a 10-digit Indian mobile number starting with 6-9');
      return;
    }

    setSavingProfile(true);
    try {
      const formatted = trimmedPhone ? formatIndianPhone(trimmedPhone) : '';
      await db.customers.update(customer.id, { name: trimmedName, phone: formatted });
      customer.name = trimmedName;
      customer.phone = formatted;
      setIsEditingProfile(false);
      toast.success('Customer profile updated!');
    } catch (e) {
      console.error(e);
      toast.error('Failed to update customer profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const totalSpend = sessions.reduce((acc, curr) => acc + (curr.total_amount || 0), 0);
  const lastVisit = sessions.length > 0 ? new Date(sessions[0].start_time).toLocaleDateString() : 'Never';

  const getStationName = (s: Session) => {
    if ((s as any).station_name) return (s as any).station_name;
    if ((s as any).stationName) return (s as any).stationName;
    const found = stations.find(st => st.id === s.station_id);
    if (found) return found.name;
    if (s.station_id) return `Station ${s.station_id}`;
    return 'Gaming Session';
  };

  return (
    <Dialog open={!!customer} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-lg">
        <DialogHeader>
          {isEditingProfile ? (
            <div className="space-y-3 pt-1">
              <div className="text-base font-bold text-foreground">Edit Customer Details</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <span className="text-[11px] text-muted-foreground block mb-1">Full Name *</span>
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="h-8 text-xs bg-background/50 border-white/10"
                    placeholder="Customer Name"
                  />
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block mb-1">Phone Number</span>
                  <div className="relative flex items-center">
                    <span className="absolute left-2.5 text-muted-foreground text-xs">+91</span>
                    <Input
                      value={editPhone}
                      maxLength={10}
                      onChange={(e) => setEditPhone(e.target.value.replace(/\D/g, ''))}
                      className="pl-9 h-8 text-xs bg-background/50 border-white/10"
                      placeholder="9876543210"
                    />
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setIsEditingProfile(false)} className="h-7 text-xs">
                  Cancel
                </Button>
                <Button size="sm" onClick={handleSaveProfile} disabled={savingProfile} className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700">
                  {savingProfile ? 'Saving...' : 'Save Profile'}
                </Button>
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-2">
                <DialogTitle className="text-2xl truncate">{customer.name}'s Profile</DialogTitle>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditName(customer.name || '');
                    setEditPhone(customer.phone ? customer.phone.replace('+91 ', '').replace(/\D/g, '') : '');
                    setIsEditingProfile(true);
                  }}
                  className="h-7 px-2 text-xs border-indigo-500/30 text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/10 shrink-0"
                >
                  ✏️ Edit Profile
                </Button>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <p className="text-sm text-muted-foreground">{customer.phone || 'No phone number'}</p>
              </div>
            </div>
          )}
        </DialogHeader>

        {/* Loyalty Points Expiry Warning & Quick WhatsApp Nudge */}
        {expiryInfo.isEnabled && (customer.loyalty_points || 0) > 0 && (
          <div className={`p-3 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 my-3 ${
            expiryInfo.isExpiringSoon
              ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
              : expiryInfo.isExpired
              ? 'bg-red-950/30 border-red-500/30 text-red-300'
              : 'bg-black/20 border-white/5 text-muted-foreground'
          }`}>
            <div className="flex items-center gap-2.5">
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                expiryInfo.isExpiringSoon ? 'bg-amber-500/20 text-amber-400' : 'bg-white/10 text-muted-foreground'
              }`}>
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-foreground">
                  {customer.loyalty_points} Loyalty Points (Worth {currency} {expiryInfo.pointsValueCurrency.toFixed(2)})
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {expiryInfo.isExpiringSoon ? (
                    <span className="text-amber-400 font-bold">⚠️ Expiring in {expiryInfo.daysRemaining} days!</span>
                  ) : expiryInfo.isExpired ? (
                    <span className="text-red-400 font-bold">Points expired</span>
                  ) : (
                    <span>Valid for {expiryInfo.daysRemaining} more days</span>
                  )}
                </div>
              </div>
            </div>

            {customer.phone && expiryInfo.isExpiringSoon && (
              <Button
                size="sm"
                disabled={sendingNudge}
                onClick={handleSendNudge}
                className="h-7 text-xs bg-amber-500 hover:bg-amber-400 text-black font-semibold gap-1.5 self-end sm:self-auto shrink-0 shadow-sm"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingNudge ? 'Sending...' : 'Send WhatsApp Nudge'}
              </Button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 my-4">
          <div className="bg-black/20 border border-white/5 p-4 rounded-xl text-center">
            <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Lifetime Spend</p>
            <p className="text-2xl font-bold text-emerald-400">{currency} {totalSpend.toFixed(2)}</p>
          </div>
          <div className="bg-black/20 border border-white/5 p-4 rounded-xl text-center">
            <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Last Visit</p>
            <p className="text-2xl font-bold text-indigo-400">{lastVisit}</p>
          </div>
        </div>

        <div className="space-y-3">
          <h3 className="font-semibold text-lg border-b border-white/10 pb-2">Session History</h3>
          
          <div className="max-h-64 overflow-y-auto space-y-2 pr-2">
            {loading ? (
              <p className="text-center text-muted-foreground py-4">Loading history...</p>
            ) : sessions.length === 0 ? (
              <p className="text-center text-muted-foreground py-4">No completed sessions found.</p>
            ) : (
              sessions.map(s => {
                const startMs = new Date(s.start_time).getTime();
                const endMs = s.end_time ? new Date(s.end_time).getTime() : Date.now();
                const durationMins = Math.max(1, Math.round((endMs - startMs) / 60000));
                
                return (
                  <div 
                    key={s.id} 
                    onClick={() => setSelectedSession(s)}
                    className="flex items-center justify-between p-3 border border-white/5 rounded-lg bg-black/10 hover:bg-black/30 transition-colors cursor-pointer"
                  >
                    <div>
                      <div className="font-medium">{getStationName(s)}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {new Date(s.start_time).toLocaleDateString()} at {new Date(s.start_time).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-emerald-400">{currency} {s.total_amount?.toFixed(2)}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{durationMins} mins</div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter className="mt-2">
          <Button onClick={onClose} variant="outline" className="w-full">Close Profile</Button>
        </DialogFooter>
      </DialogContent>
      <SessionDetailsModal 
        session={selectedSession} 
        station={stations.find(st => st.id === selectedSession?.station_id)}
        onClose={() => setSelectedSession(null)} 
        onEditPayment={(s) => setEditPaymentSession(s)}
      />
      <EditPaymentModal
        session={editPaymentSession}
        open={!!editPaymentSession}
        onClose={() => setEditPaymentSession(null)}
        onUpdated={async () => {
          if (customer) {
            const all = await db.sessions.getAll();
            setSessions(all.filter(s => s.customer_id === customer.id && s.status === 'completed').reverse());
          }
        }}
      />
    </Dialog>
  );
}
