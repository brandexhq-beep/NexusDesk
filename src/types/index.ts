export type StationType = 'ps5' | 'ps5_vr' | 'ps5_simracing' | 'snooker' | 'pc' | string;

export interface Game {
  id: string;
  name: string;
  total_copies: number;
  active: boolean;
  category?: string;
  seed_id?: string;
  has_custom_pricing?: boolean;
  custom_hourly_rate?: number; // e.g. 300 for GTA 6
  custom_rate_30min?: number;  // e.g. 200 for GTA 6
}

export interface ReviewRequest {
  id: string;
  customer_id: string;
  session_id: string;
  scheduled_for: number; // timestamp when it should be sent (e.g. 30 mins after checkout)
  sent: boolean;
  created_at: number;
}

export type StationStatus = 'free' | 'occupied' | 'maintenance' | 'paused';

export interface PricingCategory {
  id: string;
  name: string; // e.g. "PS5", "Sim Racing", "Pool Table", "Snooker Table", "VR Gaming"
  description?: string;
  is_archived?: boolean;
  sort_order?: number;
  durations: number[]; // e.g. [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]
  player_counts: number[]; // e.g. [1, 2, 3, 4]
  // Matrix: mapping duration (in mins) -> player count -> price (in ₹)
  // e.g. { "60": { "1": 200, "2": 280, "3": 380, "4": 450 } }
  price_matrix: Record<number, Record<number, number>>;
  hourly_rate?: number; // fallback hourly rate for single player
  rate_30min?: number;
  created_at?: number;
  updated_at?: number;
}

export interface Station {
  id: string;
  name: string;
  type: StationType;
  hourly_rate: number;
  rate_30min?: number;
  status: StationStatus;
  overtime_block_minutes: number;
  grace_period_minutes: number;
  installed_games?: string[];
  player_rates?: Record<number, number>;
  player_rates_30min?: Record<number, number>;
  sort_order?: number;
  pricing_category_id?: string;
  pricing_mode?: 'category' | 'custom';
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  wallet_balance: number;
  available_minutes: number;
  amount_owed?: number;
  loyalty_points: number;
  loyalty_points_updated_at?: number;
  loyalty_reminder_sent?: boolean;
  created_at: number | Date; // Depending on Firestore timestamp vs JS Date
}

export type PaymentMode = 'cash' | 'upi' | 'wallet' | 'mixed' | 'card' | 'group_split';

export interface GroupPayerShare {
  id: string;
  customer_id?: string | null;
  customer_name: string;
  phone?: string;
  amount: number;
  payment_mode: 'cash' | 'upi' | 'wallet';
  send_invoice?: boolean;
}

export type SessionStatus = 'active' | 'completed';

export interface SessionOrder {
  item_id: string;
  name: string;
  quantity: number;
  price_at_order: number;
}

export interface PricingSnapshot {
  category_id?: string;
  category_name?: string;
  durations: number[];
  player_counts: number[];
  price_matrix: Record<number, Record<number, number>>;
  hourly_rate?: number;
  rate_30min?: number;
  player_rates?: Record<number, number>;
  player_rates_30min?: Record<number, number>;
}

export interface Session {
  id: string;
  station_id: string;
  customer_id: string | null;
  start_time: number | Date;
  end_time: number | Date | null;
  prepaid_duration_mins: number | null;
  combo_id: string | null;
  orders: SessionOrder[];
  base_amount: number;
  overtime_amount: number;
  food_amount: number;
  total_amount: number;
  payment_mode: PaymentMode | null;
  cash_amount?: number;
  upi_amount?: number;
  wallet_amount?: number;
  split_breakdown?: {
    cash?: number;
    upi?: number;
    wallet?: number;
  };
  status: SessionStatus;
  extended_minutes?: number;
  warning_sent?: boolean;
  reminders_sent?: string[];
  game_ids?: string[];
  num_players?: number;
  pricing_snapshot?: PricingSnapshot;
  is_paused?: boolean;
  paused_at?: number | null;
  total_paused_ms?: number;
  checkout_paused?: boolean;
  group_shares?: GroupPayerShare[];
  billing_segment_start?: number;
  billing_segment_paused_ms?: number;
  billing_free_mins_used?: number;
}

export type MenuCategory = 'snack' | 'drink' | 'combo' | 'package';

export interface MessageTemplate {
  id: string;
  name: string;
  content: string;
}

export interface MenuItem {
  id: string;
  name: string;
  price: number;
  category: MenuCategory;
  active: boolean;
  package_minutes?: number; // Only used for 'package' category
  stock_quantity?: number; // Inventory tracking for snack/drink
  low_stock_notified?: boolean;
  player_count?: number; // Optional for packages
  subcategory?: string; // e.g. "PS5 GAMING", "VR GAMING"
  seed_id?: string;
}

export type TransactionType = 'session_payment' | 'food_order' | 'wallet_topup' | 'wallet_deduction' | 'session_charge' | 'food_charge' | 'points_redeemed' | 'points_earned' | 'tab_settled';

export interface Transaction {
  id: string;
  customer_id: string;
  type: TransactionType;
  amount: number;
  points: number;
  timestamp: number | Date;
  note: string;
  session_id?: string;
}

export type ExpenseCategory = 'inventory' | 'maintenance' | 'salary' | 'utilities' | 'marketing' | 'other';

export interface Expense {
  id: string;
  amount: number;
  category: ExpenseCategory;
  note: string;
  timestamp: number | Date;
}

export interface AppSettings {
  cafe_name: string;
  cafe_logo_url?: string;
  currency_symbol: string;
  loyalty_enabled?: boolean;
  loyalty_conversion_rate: number; // e.g. 10 means 10 points = 1 currency unit
  loyalty_expiry_enabled?: boolean;
  loyalty_expiry_days?: number;
  session_start_delay_sec?: number;
  station_layout_version?: number;
  admin_password?: string;
  google_review_url?: string;
  review_delay_mins?: number; // Configurable delay for automated WhatsApp review requests
  special_discount_days?: number[];
  special_discount_percent?: number;
  invoice_footer_msg?: string;
  invoice_qr_type?: 'none' | 'review' | 'upi';
  invoice_upi_id?: string;
  owner_phone?: string;
  low_stock_threshold?: number;
  whatsapp_session_reminders_enabled?: boolean;
  session_reminder_mins_1?: number;
  session_reminder_mins_2?: number;
  session_reminder_end_enabled?: boolean;
  wa_queue_cooldown_sec?: number;
  wa_template_warning_1?: string;
  wa_template_warning_2?: string;
  wa_template_end?: string;
}

export interface PricingRule {
  id: string;
  name: string;
  days: number[]; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  start_time: string; // HH:mm format, e.g., "10:00"
  end_time: string; // HH:mm format, e.g., "16:00"
  fixed_hourly_rate: number;
  active: boolean;
}

export interface AuditLog {
  id: string;
  timestamp: number;
  action: string;
  entity_type: string;
  entity_id?: string;
  details: string;
}
