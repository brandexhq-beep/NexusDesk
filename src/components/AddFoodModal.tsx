import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { db } from '../services/db';
import type { Session, MenuItem, SessionOrder } from '../types';
import { Minus, Plus, ShoppingCart, Search, Trash2, Utensils } from 'lucide-react';
import { fuzzySearch } from '../lib/search';
import { toast } from 'sonner';

interface AddFoodModalProps {
  session: Session | null;
  onClose: () => void;
  onAdd: () => void;
}

export function AddFoodModal({ session, onClose, onAdd }: AddFoodModalProps) {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<SessionOrder[]>([]);
  const [originalCart, setOriginalCart] = useState<SessionOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (session) {
      Promise.all([
        db.menu.getAll(),
        db.sessions.getById(session.id)
      ]).then(([menuData, freshSession]) => {
        setItems(menuData.filter(i => i.active && i.category !== 'combo' && i.category !== 'package'));
        const latestOrders = [...((freshSession?.orders ?? session.orders) || [])];
        setCart(latestOrders);
        setOriginalCart(latestOrders);
      });
      setSearchQuery('');
    } else {
      setCart([]);
      setOriginalCart([]);
      setSearchQuery('');
    }
  }, [session]);

  const getAvailableStock = (item: MenuItem) => {
    const cartItem = cart.find(o => o.item_id === item.id);
    const originalItem = originalCart.find(o => o.item_id === item.id);
    
    const initialStock = item.stock_quantity || 0;
    const qtyInCart = cartItem ? cartItem.quantity : 0;
    const qtyInOriginal = originalItem ? originalItem.quantity : 0;
    
    return initialStock - (qtyInCart - qtyInOriginal);
  };

  /** Persist a removal or clearance of already-saved items immediately so closing the overlay never reverts it. */
  const persistRemovalImmediately = async (nextCart: SessionOrder[], removedLabel?: string) => {
    if (!session) return;
    setLoading(true);
    try {
      const allMenuItems = await db.menu.getAll();
      const affectedItemIds = new Set([
        ...originalCart.map(o => o.item_id),
        ...nextCart.map(o => o.item_id)
      ]);

      for (const itemId of affectedItemIds) {
        const oldQty = originalCart.find(o => o.item_id === itemId)?.quantity || 0;
        const newQty = nextCart.find(o => o.item_id === itemId)?.quantity || 0;
        const delta = newQty - oldQty;

        if (delta !== 0) {
          const menuItem = allMenuItems.find(i => i.id === itemId);
          if (menuItem && menuItem.stock_quantity !== undefined) {
            const newStock = Math.max(0, menuItem.stock_quantity - delta);
            await db.menu.update(menuItem.id, { stock_quantity: newStock });
          }
        }
      }

      await db.sessions.update(session.id, { orders: nextCart });
      session.orders = nextCart;
      setOriginalCart([...nextCart]);

      const refreshedMenu = await db.menu.getAll();
      setItems(refreshedMenu.filter(i => i.active && i.category !== 'combo' && i.category !== 'package'));

      onAdd();
      toast.success(removedLabel ? `Removed ${removedLabel} & restored stock` : 'Cleared all food items & restored stock');
    } catch (e) {
      console.error(e);
      toast.error('Failed to remove food item');
    } finally {
      setLoading(false);
    }
  };

  const handleAddItem = (item: MenuItem) => {
    if (getAvailableStock(item) <= 0) return;

    const existing = cart.find(o => o.item_id === item.id);
    if (existing) {
      setCart(cart.map(o => o.item_id === item.id ? { ...o, name: item.name, price_at_order: item.price, quantity: o.quantity + 1 } : o));
    } else {
      setCart([...cart, { item_id: item.id, name: item.name, quantity: 1, price_at_order: item.price }]);
    }
  };

  const updateQuantity = async (itemId: string, delta: number) => {
    const existing = cart.find(o => o.item_id === itemId);
    if (!existing) return;
    
    const itemDef = items.find(i => i.id === itemId);
    if (delta > 0 && itemDef && getAvailableStock(itemDef) <= 0) {
      return;
    }

    const newQty = existing.quantity + delta;
    if (newQty <= 0) {
      const nextCart = cart.filter(o => o.item_id !== itemId);
      setCart(nextCart);
      const wasSaved = originalCart.some(o => o.item_id === itemId);
      if (wasSaved) {
        await persistRemovalImmediately(nextCart, existing.name);
      }
    } else {
      setCart(cart.map(o => o.item_id === itemId ? { ...o, quantity: newQty } : o));
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    const target = cart.find(o => o.item_id === itemId);
    const nextCart = cart.filter(o => o.item_id !== itemId);
    setCart(nextCart);
    const wasSaved = originalCart.some(o => o.item_id === itemId);
    if (wasSaved) {
      await persistRemovalImmediately(nextCart, target?.name);
    }
  };

  const handleClearCart = async () => {
    setCart([]);
    if (originalCart.length > 0) {
      await persistRemovalImmediately([]);
    }
  };

  const hasChanges = (() => {
    if (cart.length !== originalCart.length) return true;
    for (const c of cart) {
      const orig = originalCart.find(o => o.item_id === c.item_id);
      if (!orig || orig.quantity !== c.quantity || orig.price_at_order !== c.price_at_order) return true;
    }
    return false;
  })();

  const handleSave = async () => {
    if (!session) return;
    setLoading(true);
    try {
      const allMenuItems = await db.menu.getAll();
      const affectedItemIds = new Set([
        ...originalCart.map(o => o.item_id),
        ...cart.map(o => o.item_id)
      ]);

      for (const itemId of affectedItemIds) {
        const oldQty = originalCart.find(o => o.item_id === itemId)?.quantity || 0;
        const newQty = cart.find(o => o.item_id === itemId)?.quantity || 0;
        const delta = newQty - oldQty;
        
        if (delta !== 0) {
          const menuItem = allMenuItems.find(i => i.id === itemId);
          if (menuItem && menuItem.stock_quantity !== undefined) {
            const newStock = Math.max(0, menuItem.stock_quantity - delta);
            await db.menu.update(menuItem.id, { stock_quantity: newStock });
          }
        }
      }

      await db.sessions.update(session.id, { orders: cart });
      session.orders = cart;
      toast.success('Food order saved successfully');

      onAdd();
      onClose();
    } catch (e) {
      console.error(e);
      toast.error('Failed to update food order');
    } finally {
      setLoading(false);
    }
  };

  const cartTotal = cart.reduce((sum, item) => sum + (item.price_at_order * item.quantity), 0);

  const filteredItems = fuzzySearch(items, searchQuery, (i) => [
    i.name,
    i.category,
    i.subcategory
  ]);

  return (
    <Dialog open={!!session} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-card text-card-foreground border-border max-w-2xl max-h-[85vh] overflow-hidden flex flex-col p-0">
        <DialogHeader className="p-6 pb-3 border-b border-border bg-muted/20">
          <DialogTitle className="flex items-center gap-2">
            <Utensils className="w-5 h-5 text-indigo-400" />
            Manage Food &amp; Drinks
          </DialogTitle>
        </DialogHeader>
        
        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          {/* Menu Items */}
          <div className="flex-1 overflow-y-auto p-6 border-r border-border min-h-[300px]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-medium text-muted-foreground">Menu Items ({filteredItems.length})</h3>
            </div>

            <div className="relative mb-4">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search food, snacks, cold drinks..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 h-9 text-xs border-border bg-black/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              {filteredItems.map(item => {
                const available = getAvailableStock(item);
                const isOutOfStock = available <= 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleAddItem(item)}
                    disabled={loading || isOutOfStock}
                    className="flex flex-col items-center justify-center p-3 rounded-xl border border-border bg-black/20 hover:bg-indigo-500/10 hover:border-indigo-500/30 transition-all text-center disabled:opacity-50"
                  >
                    <span className="font-medium text-sm text-foreground line-clamp-1">{item.name}</span>
                    <span className="text-indigo-400 font-medium text-xs mt-1">₹ {item.price}</span>
                    <span className={`text-xs mt-1 font-semibold ${isOutOfStock ? 'text-destructive' : 'text-muted-foreground'}`}>
                      {isOutOfStock ? 'Out of Stock' : `Stock: ${available}`}
                    </span>
                  </button>
                );
              })}
              {filteredItems.length === 0 && (
                <div className="col-span-full text-center py-8 text-muted-foreground text-sm">
                  {searchQuery ? 'No matching menu items found.' : 'No active menu items available.'}
                </div>
              )}
            </div>
          </div>

          {/* Cart View */}
          <div className="w-full md:w-[300px] bg-muted/10 flex flex-col">
            <div className="p-4 border-b border-border bg-muted/20 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <ShoppingCart className="w-4 h-4 text-indigo-400" />
                Current Order ({cart.reduce((sum, i) => sum + i.quantity, 0)})
              </h3>
              {cart.length > 0 && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleClearCart}
                  className="text-xs text-red-400 hover:text-red-300 hover:underline flex items-center gap-1 font-medium transition-colors disabled:opacity-50"
                  title="Remove all items from this order immediately"
                >
                  <Trash2 className="w-3 h-3" /> Clear All
                </button>
              )}
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-[200px]">
              {cart.map(order => (
                <div key={order.item_id} className="flex flex-col gap-2 p-3 bg-background rounded-lg border border-border">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-sm font-medium text-foreground line-clamp-1">{order.name}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-sm font-bold text-emerald-500">₹{order.price_at_order * order.quantity}</span>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => handleRemoveItem(order.item_id)}
                        className="text-muted-foreground hover:text-red-500 p-0.5 rounded transition-colors ml-1 disabled:opacity-50"
                        title={`Remove ${order.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">₹{order.price_at_order} each</span>
                    <div className="flex items-center gap-2 bg-muted rounded-md p-1">
                      <button 
                        type="button"
                        disabled={loading}
                        onClick={() => updateQuantity(order.item_id, -1)}
                        className="w-6 h-6 flex items-center justify-center bg-background rounded text-foreground hover:bg-destructive hover:text-destructive-foreground transition-colors disabled:opacity-50"
                        title="Decrease or remove"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="text-sm font-medium w-4 text-center">{order.quantity}</span>
                      <button 
                        type="button"
                        disabled={loading}
                        onClick={() => updateQuantity(order.item_id, 1)}
                        className="w-6 h-6 flex items-center justify-center bg-background rounded text-foreground hover:bg-indigo-500 hover:text-white transition-colors disabled:opacity-50"
                        title="Increase quantity"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}

              {cart.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center text-muted-foreground py-8 opacity-60">
                  <ShoppingCart className="w-8 h-8 mb-2" />
                  <span className="text-sm">No active food items</span>
                  <span className="text-xs text-muted-foreground mt-0.5">Click any menu item to add</span>
                </div>
              )}
            </div>

            <div className="p-4 bg-muted/30 border-t border-border mt-auto">
              <div className="flex justify-between items-center mb-4">
                <span className="text-muted-foreground text-sm">Total</span>
                <span className="text-xl font-bold text-foreground">₹ {cartTotal.toFixed(2)}</span>
              </div>
              <Button 
                onClick={handleSave} 
                disabled={loading || !hasChanges} 
                className="w-full font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {loading 
                  ? 'Saving...' 
                  : hasChanges 
                    ? (originalCart.length > 0 ? 'Save Order Changes' : 'Save Order') 
                    : 'All Changes Saved'}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
