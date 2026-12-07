const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { app, ipcMain } = require('electron');
const crypto = require('crypto');

let db;

// ─── JSON Store Helper ────────────────────────────────────────────────────────
// Must be declared before initDatabase so seed functions can use it.
const jsonStore = {
  getAll: (table) => {
    return db.prepare(`SELECT data FROM ${table}`).all().map(row => JSON.parse(row.data));
  },
  getById: (table, id) => {
    const row = db.prepare(`SELECT data FROM ${table} WHERE id = ?`).get(id);
    return row ? JSON.parse(row.data) : null;
  },
  add: (table, item) => {
    db.prepare(`INSERT INTO ${table} (id, data) VALUES (?, ?)`).run(item.id, JSON.stringify(item));
    return item;
  },
  update: (table, id, itemPartial) => {
    const current = jsonStore.getById(table, id);
    if (current) {
      const updated = { ...current, ...itemPartial };
      db.prepare(`UPDATE ${table} SET data = ? WHERE id = ?`).run(JSON.stringify(updated), id);
      return updated;
    }
  },
  delete: (table, id) => {
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  },
  getSettings: () => {
    if (!db) return {};
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings');
    return row ? JSON.parse(row.value) : {};
  }
};

// ─── Sara Gaming Zone Seed ────────────────────────────────────────────────────
// Idempotent: only inserts records whose seed_id does not yet exist.
// Runs once at startup only when the cafe name matches.
// Does NOT overwrite user edits and will NOT recreate deleted records.
function runSaraGamingSeed() {
  const seedMenu = [
    // GAMING SERVICES (Packages)
    { seed_id: 'ps5-solo-1hr',        name: 'Solo',              category: 'package', subcategory: 'PS5 GAMING',   package_minutes: 60,  price: 200, player_count: 1, active: true },
    { seed_id: 'ps5-multi-2-1hr',     name: 'Multi (2)',         category: 'package', subcategory: 'PS5 GAMING',   package_minutes: 60,  price: 280, player_count: 2, active: true },
    { seed_id: 'ps5-multi-3-1hr',     name: 'Multi (3)',         category: 'package', subcategory: 'PS5 GAMING',   package_minutes: 60,  price: 380, player_count: 3, active: true },
    { seed_id: 'ps5-multi-4-1hr',     name: 'Multi (4)',         category: 'package', subcategory: 'PS5 GAMING',   package_minutes: 60,  price: 450, player_count: 4, active: true },
    { seed_id: 'vr-standard-30min',   name: 'Standard (30 Min)', category: 'package', subcategory: 'VR GAMING',    package_minutes: 30,  price: 200, player_count: 1, active: true },
    { seed_id: 'vr-standard-1hr',     name: 'Standard',          category: 'package', subcategory: 'VR GAMING',    package_minutes: 60,  price: 300, player_count: 1, active: true },
    { seed_id: 'sim-racing-30min',    name: 'Standard (30 Min)', category: 'package', subcategory: 'SIM RACING',   package_minutes: 30,  price: 200, player_count: 1, active: true },
    { seed_id: 'sim-racing-1hr',      name: 'Standard',          category: 'package', subcategory: 'SIM RACING',   package_minutes: 60,  price: 300, player_count: 1, active: true },
    { seed_id: 'snooker-pair-1hr',    name: 'Pair',              category: 'package', subcategory: 'SNOOKER',      package_minutes: 60,  price: 200, player_count: 2, active: true },
    { seed_id: 'snooker-group-1hr',   name: 'Group',             category: 'package', subcategory: 'SNOOKER',      package_minutes: 60,  price: 300, player_count: 4, active: true },
    { seed_id: 'pool-pair-1hr',       name: 'Pair',              category: 'package', subcategory: 'POOL TABLE',   package_minutes: 60,  price: 180, player_count: 2, active: true },
    { seed_id: 'pool-group-1hr',      name: 'Group',             category: 'package', subcategory: 'POOL TABLE',   package_minutes: 60,  price: 250, player_count: 4, active: true },
    { seed_id: 'board-games-pair-1hr',name: 'Pair',              category: 'package', subcategory: 'BOARD GAMES',  package_minutes: 60,  price: 150, player_count: 2, active: true },
    { seed_id: 'board-games-group-1hr',name:'Group',             category: 'package', subcategory: 'BOARD GAMES',  package_minutes: 60,  price: 250, player_count: 4, active: true },

    // FOOD MENU
    { seed_id: 'food-french-fries',        name: 'French Fries',       category: 'snack', subcategory: 'FRIES / SNACKS',    price: 80,  stock_quantity: 100, active: true },
    { seed_id: 'food-peri-peri-fries',     name: 'Peri Peri Fries',    category: 'snack', subcategory: 'FRIES / SNACKS',    price: 100, stock_quantity: 100, active: true },
    { seed_id: 'food-potato-wedges',       name: 'Potato Wedges',      category: 'snack', subcategory: 'FRIES / SNACKS',    price: 80,  stock_quantity: 100, active: true },
    { seed_id: 'food-corn-soup',           name: 'Corn Soup',          category: 'snack', subcategory: 'SOUPS',             price: 80,  stock_quantity: 100, active: true },
    { seed_id: 'food-veg-samosa',          name: 'Veg Samosa',         category: 'snack', subcategory: 'VEG SNACKS',        price: 80,  stock_quantity: 100, active: true },
    { seed_id: 'food-veg-spring-roll',     name: 'Veg Spring Roll',    category: 'snack', subcategory: 'VEG SNACKS',        price: 80,  stock_quantity: 100, active: true },
    { seed_id: 'food-veg-cheese-nuggets',  name: 'Veg Cheese Nuggets', category: 'snack', subcategory: 'VEG SNACKS',        price: 80,  stock_quantity: 100, active: true },
    { seed_id: 'food-chicken-samosa',      name: 'Chicken Samosa',     category: 'snack', subcategory: 'NON-VEG SNACKS',   price: 120, stock_quantity: 100, active: true },
    { seed_id: 'food-chicken-spring-roll', name: 'Chicken Spring Roll',category: 'snack', subcategory: 'NON-VEG SNACKS',   price: 120, stock_quantity: 100, active: true },
    { seed_id: 'food-chicken-nuggets',     name: 'Chicken Nuggets',    category: 'snack', subcategory: 'NON-VEG SNACKS',   price: 120, stock_quantity: 100, active: true },
    { seed_id: 'food-chicken-popcorn',     name: 'Chicken Popcorn',    category: 'snack', subcategory: 'NON-VEG SNACKS',   price: 120, stock_quantity: 100, active: true },
    { seed_id: 'food-chicken-fingers',     name: 'Chicken Fingers',    category: 'snack', subcategory: 'NON-VEG SNACKS',   price: 120, stock_quantity: 100, active: true },
    { seed_id: 'food-masala-omelette',     name: 'Masala Omelette',    category: 'snack', subcategory: 'EGG',               price: 50,  stock_quantity: 100, active: true },
    { seed_id: 'food-veg-maggie',          name: 'Veg Maggie',         category: 'snack', subcategory: 'MAGGIE / NOODLES',  price: 50,  stock_quantity: 100, active: true },
    { seed_id: 'food-egg-maggie',          name: 'Egg Maggie',         category: 'snack', subcategory: 'MAGGIE / NOODLES',  price: 70,  stock_quantity: 100, active: true },
  ];

  const seedGames = [
    { seed_id: 'game-asphalt-legends',             name: 'Asphalt Legends',              category: 'MULTIPLAYER',  total_copies: 3, active: true },
    { seed_id: 'game-mortal-kombat-1',             name: 'Mortal Kombat 1',              category: 'MULTIPLAYER',  total_copies: 1, active: true },
    { seed_id: 'game-mortal-kombat-2',             name: 'Mortal Kombat 2',              category: 'MULTIPLAYER',  total_copies: 2, active: true },
    { seed_id: 'game-fc-26',                       name: 'FC 26',                        category: 'MULTIPLAYER',  total_copies: 2, active: true },
    { seed_id: 'game-wwe-2k26',                    name: 'WWE 2K26',                     category: 'MULTIPLAYER',  total_copies: 3, active: true },
    { seed_id: 'game-split-fiction',               name: 'Split Fiction',                category: 'MULTIPLAYER',  total_copies: 3, active: true },
    { seed_id: 'game-sackboy',                     name: 'Sackboy',                      category: 'MULTIPLAYER',  total_copies: 1, active: true },
    { seed_id: 'game-gran-turismo-7',              name: 'Gran Turismo 7',               category: 'MULTIPLAYER',  total_copies: 2, active: true },
    { seed_id: 'game-it-takes-two',                name: 'It Takes Two',                 category: 'MULTIPLAYER',  total_copies: 1, active: true },
    { seed_id: 'game-unravel-two',                 name: 'Unravel Two',                  category: 'MULTIPLAYER',  total_copies: 1, active: true },
    { seed_id: 'game-a-way-out',                   name: 'A Way Out',                    category: 'MULTIPLAYER',  total_copies: 1, active: true },
    { seed_id: 'game-motogp',                      name: 'MotoGP',                       category: 'MULTIPLAYER',  total_copies: 1, active: true },
    { seed_id: 'game-gta-5',                       name: 'GTA 5',                        category: 'SINGLE PLAYER',total_copies: 3, active: true },
    { seed_id: 'game-gta-6',                       name: 'GTA 6',                        category: 'ACTION / ADVENTURE',total_copies: 2, active: true, has_custom_pricing: true, custom_hourly_rate: 300, custom_rate_30min: 200 },
    { seed_id: 'game-ghost-of-yotei',              name: 'Ghost of Yōtei',               category: 'SINGLE PLAYER',total_copies: 2, active: true },
    { seed_id: 'game-uncharted',                   name: 'Uncharted',                    category: 'SINGLE PLAYER',total_copies: 1, active: true },
    { seed_id: 'game-god-of-war-ragnarok',         name: 'God of War',                   category: 'SINGLE PLAYER',total_copies: 2, active: true },
    { seed_id: 'game-spider-man-2',                name: 'Spider-Man 2',                 category: 'SINGLE PLAYER',total_copies: 2, active: true },
    { seed_id: 'game-horizon-call-of-the-mountain',name: 'Horizon Call of the Mountain', category: 'VR GAMES',     total_copies: 1, active: true },
    { seed_id: 'game-forza-horizon-5',             name: 'Forza Horizon 5',              category: 'SIM RACING',   total_copies: 1, active: true },
    { seed_id: 'game-assetto-corsa',               name: 'Assetto Corsa Competizione',   category: 'SIM RACING',   total_copies: 1, active: true },
    { seed_id: 'game-asphalt-legends-sim',         name: 'Asphalt Legends',              category: 'SIM RACING',   total_copies: 1, active: true },
    { seed_id: 'game-dirt-5',                      name: 'Dirt 5',                       category: 'SIM RACING',   total_copies: 1, active: true },
  ];

  const existingMenu  = jsonStore.getAll('menu');
  let existingGames   = jsonStore.getAll('games');

  // Load persistent applied seeds history to prevent zombie reappearance of deleted items
  const appliedRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('applied_seed_ids');
  let appliedSeedIds = appliedRow ? JSON.parse(appliedRow.value) : null;
  const isFirstRun = !appliedSeedIds;

  if (isFirstRun) {
    appliedSeedIds = [];
    existingMenu.forEach(m => m.seed_id && appliedSeedIds.push(m.seed_id));
    existingGames.forEach(g => g.seed_id && appliedSeedIds.push(g.seed_id));
  }

  const appliedSet = new Set(appliedSeedIds);

  for (const item of seedMenu) {
    if (!appliedSet.has(item.seed_id)) {
      item.id = crypto.randomUUID();
      jsonStore.add('menu', item);
      appliedSet.add(item.seed_id);
    }
  }

  for (const game of seedGames) {
    if (!appliedSet.has(game.seed_id)) {
      game.id = crypto.randomUUID();
      jsonStore.add('games', game);
      appliedSet.add(game.seed_id);
    }
  }

  // Persist applied seeds record
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('applied_seed_ids', JSON.stringify([...appliedSet]));

  // Refresh existingGames after adding
  existingGames = jsonStore.getAll('games');
  const getGameIdBySeedOrName = (seedId, fallbackName) => {
    const found = existingGames.find(g => g.seed_id === seedId || (fallbackName && g.name.toLowerCase() === fallbackName.toLowerCase()));
    return found ? found.id : null;
  };

  // Build matrix game IDs
  const u3GameSeeds = [
    'game-wwe-2k26',
    'game-asphalt-legends',
    'game-split-fiction',
    'game-gta-5',
    'game-god-of-war-ragnarok',
    'game-spider-man-2',
    'game-ghost-of-yotei',
    'game-mortal-kombat-2',
    'game-fc-26',
    'game-unravel-two' // Unique
  ];

  const u4GameSeeds = [
    'game-wwe-2k26',
    'game-asphalt-legends',
    'game-split-fiction',
    'game-gta-5',
    'game-god-of-war-ragnarok',
    'game-spider-man-2',
    'game-ghost-of-yotei',
    'game-gran-turismo-7',
    'game-it-takes-two', // Unique
    'game-uncharted' // Unique
  ];

  const u5GameSeeds = [
    'game-wwe-2k26',
    'game-asphalt-legends',
    'game-split-fiction',
    'game-gta-5',
    'game-gran-turismo-7',
    'game-mortal-kombat-2',
    'game-fc-26',
    'game-mortal-kombat-1', // Unique
    'game-a-way-out', // Unique
    'game-motogp' // Unique
  ];

  const resolveIds = (seedList) => seedList.map(s => getGameIdBySeedOrName(s)).filter(Boolean);

  const ps5Rates = { 1: 200, 2: 280, 3: 380, 4: 450 };
  const existingStations = jsonStore.getAll('stations');

  // Seed default Unit 4 and Unit 5 if missing
  const unit4Exists = existingStations.some(s => s.name?.toLowerCase().includes('unit 4'));
  const unit5Exists = existingStations.some(s => s.name?.toLowerCase().includes('unit 5'));

  if (!unit4Exists) {
    jsonStore.add('stations', {
      id: crypto.randomUUID(),
      name: 'PS5 Unit 4',
      type: 'ps5',
      hourly_rate: 200,
      status: 'free',
      overtime_block_minutes: 15,
      grace_period_minutes: 5,
      player_rates: ps5Rates,
      installed_games: resolveIds(u4GameSeeds),
      sort_order: 4
    });
  }

  if (!unit5Exists) {
    jsonStore.add('stations', {
      id: crypto.randomUUID(),
      name: 'PS5 Unit 5',
      type: 'ps5',
      hourly_rate: 200,
      status: 'free',
      overtime_block_minutes: 15,
      grace_period_minutes: 5,
      player_rates: ps5Rates,
      installed_games: resolveIds(u5GameSeeds),
      sort_order: 5
    });
  }

  // Ensure default stations have logical sort_order and games installed
  const currentStations = jsonStore.getAll('stations');
  for (const st of currentStations) {
    const nameLower = (st.name || '').toLowerCase();
    const updates = {};

    // Auto-assign logical sort_order if missing or default 0
    if (st.sort_order === undefined || st.sort_order === null) {
      if (nameLower.includes('unit 1') || st.id === '1') updates.sort_order = 1;
      else if (nameLower.includes('unit 2') || st.id === '2') updates.sort_order = 2;
      else if (nameLower.includes('unit 3') || st.id === '3') updates.sort_order = 3;
      else if (nameLower.includes('unit 4')) updates.sort_order = 4;
      else if (nameLower.includes('unit 5')) updates.sort_order = 5;
      else if (nameLower.includes('sim racing') || st.id === '4') updates.sort_order = 6;
      else if (nameLower.includes('snooker 1') || st.id === '5') updates.sort_order = 7;
      else if (nameLower.includes('snooker 2') || st.id === '6') updates.sort_order = 8;
    }

    // Only backfill if installed_games is null/empty, preserving user customization
    if (!st.installed_games || st.installed_games.length === 0) {
      let updatedInstalled = null;

      if (nameLower.includes('unit 3') || (st.id === '3' && st.type.startsWith('ps5'))) {
        updatedInstalled = resolveIds(u3GameSeeds);
      } else if (nameLower.includes('unit 4') || (st.id === '4' && st.type.startsWith('ps5'))) {
        updatedInstalled = resolveIds(u4GameSeeds);
      } else if (nameLower.includes('unit 5') || (st.id === '5' && st.type.startsWith('ps5'))) {
        updatedInstalled = resolveIds(u5GameSeeds);
      } else if (nameLower.includes('unit 1') || st.id === '1') {
        updatedInstalled = resolveIds([
          'game-wwe-2k26',
          'game-asphalt-legends',
          'game-split-fiction',
          'game-gta-5',
          'game-fc-26',
          'game-mortal-kombat-2'
        ]);
      } else if (nameLower.includes('unit 2') || st.id === '2') {
        updatedInstalled = resolveIds([
          'game-wwe-2k26',
          'game-asphalt-legends',
          'game-split-fiction',
          'game-gta-5',
          'game-fc-26',
          'game-mortal-kombat-2'
        ]);
      }

      if (updatedInstalled && updatedInstalled.length > 0) {
        updates.installed_games = updatedInstalled;
      }
    }

    if (Object.keys(updates).length > 0) {
      jsonStore.update('stations', st.id, updates);
    }
  }

  console.log('[Seed] Sara Gaming Zone data check complete.');
}

// ─── Database Initialiser ─────────────────────────────────────────────────────
function autoBackup(dbInstance) {
  try {
    const backupDir = path.join(app.getPath('userData'), 'backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    // Keep last 7 days of backups
    const files = fs.readdirSync(backupDir).filter(f => f.startsWith('database-') && f.endsWith('.sqlite'));
    if (files.length >= 7) {
      files.sort(); // Oldest first due to ISO date format
      const toDelete = files.slice(0, files.length - 6);
      for (const f of toDelete) {
        fs.unlinkSync(path.join(backupDir, f));
      }
    }

    const today = new Date().toISOString().split('T')[0];
    const backupFile = path.join(backupDir, `database-${today}.sqlite`);
    const tmpBackupFile = `${backupFile}.tmp`;

    // Only backup if we haven't already backed up today
    if (!fs.existsSync(backupFile)) {
      if (fs.existsSync(tmpBackupFile)) {
        fs.rmSync(tmpBackupFile, { force: true });
      }
      dbInstance.backup(tmpBackupFile)
        .then(() => {
          fs.renameSync(tmpBackupFile, backupFile);
          console.log(`[Database] Auto-backup created: ${backupFile}`);
        })
        .catch((err) => {
          try { fs.rmSync(tmpBackupFile, { force: true }); } catch {}
          console.error('[Database] Auto-backup failed:', err);
        });
    }
  } catch (err) {
    console.error('[Database] Auto-backup failed:', err);
  }
}

function initDatabase() {
  const dbPath = path.join(app.getPath('userData'), 'database.sqlite');
  db = new Database(dbPath);
  
  // Enable WAL mode for better concurrency and crash resistance
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  autoBackup(db);

  // Initialize Tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS stations (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS menu (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS pricing_rules (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS pricing_categories (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS review_requests (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS whatsapp_queue (
      id TEXT PRIMARY KEY,
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS whatsapp_promotions (
      id TEXT PRIMARY KEY,
      data TEXT
    );
  `);

  // Seed initial settings if empty
  const settingsCount = db.prepare('SELECT COUNT(*) as count FROM settings').get();
  if (settingsCount.count === 0) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('app_settings', JSON.stringify({
      cafe_name: 'Sara Gaming Zone',
      currency_symbol: '₹',
      loyalty_conversion_rate: 10,
      loyalty_expiry_enabled: false,
      loyalty_expiry_days: 30,
      admin_password: 'admin',
      google_review_url: 'https://g.page/r/YOUR_UNIQUE_LINK/review',
      review_delay_mins: 30,
      station_layout_version: 2
    }));
  }

  // Seed initial stations if empty
  const stationsCount = db.prepare('SELECT COUNT(*) as count FROM stations').get();
  if (stationsCount.count === 0) {
    const ps5Rates = { 1: 200, 2: 280, 3: 380, 4: 450 };
    const initialStations = [
      { id: '1', name: 'PS5 Unit 1', type: 'ps5', hourly_rate: 200, status: 'free', overtime_block_minutes: 15, grace_period_minutes: 5, player_rates: ps5Rates, sort_order: 1 },
      { id: '2', name: 'PS5 Unit 2', type: 'ps5', hourly_rate: 200, status: 'free', overtime_block_minutes: 15, grace_period_minutes: 5, player_rates: ps5Rates, sort_order: 2 },
      { id: '3', name: 'PS5 Unit 3', type: 'ps5', hourly_rate: 200, status: 'free', overtime_block_minutes: 15, grace_period_minutes: 5, player_rates: ps5Rates, sort_order: 3 },
      { id: '4', name: 'Sim Racing',  type: 'ps5_simracing', hourly_rate: 300, status: 'free', overtime_block_minutes: 15, grace_period_minutes: 5, sort_order: 6 },
      { id: '5', name: 'Snooker 1',  type: 'snooker', hourly_rate: 150, status: 'free', overtime_block_minutes: 15, grace_period_minutes: 5, sort_order: 7 },
      { id: '6', name: 'Snooker 2',  type: 'snooker', hourly_rate: 150, status: 'free', overtime_block_minutes: 15, grace_period_minutes: 5, sort_order: 8 },
    ];
    for (const station of initialStations) {
      db.prepare('INSERT INTO stations (id, data) VALUES (?, ?)').run(station.id, JSON.stringify(station));
    }
  }

  // Run the Sara Gaming Zone idempotent seed
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings');
    if (row) {
      const settings = JSON.parse(row.value);
      if (
        settings.cafe_name === 'Sara Gaming Zone' ||
        settings.cafe_name === 'SARA GAMING ZONE'
      ) {
        runSaraGamingSeed();
      }
    }
  } catch (err) {
    console.error('[Seed] Failed to run Sara Gaming Zone seed:', err.message);
  }

  // Run startup reconciliation: align station status with active sessions
  try {
    const allStations = jsonStore.getAll('stations');
    const allSessions = jsonStore.getAll('sessions');
    const activeSessions = allSessions.filter(s => s.status === 'active');

    for (const st of allStations) {
      const activeSession = activeSessions.find(s => s.station_id === st.id);
      if (activeSession) {
        const targetStatus = activeSession.is_paused ? 'paused' : 'occupied';
        if (st.status !== targetStatus) {
          console.log(`[Reconciliation] Station "${st.name}" has active session (paused: ${Boolean(activeSession.is_paused)}). Repairing → "${targetStatus}".`);
          jsonStore.update('stations', st.id, { status: targetStatus });
        }
      } else if (st.status === 'occupied' || st.status === 'paused') {
        console.log(`[Reconciliation] Station "${st.name}" marked "${st.status}" but has no active session. Repairing → "free".`);
        jsonStore.update('stations', st.id, { status: 'free' });
      }
    }
  } catch (err) {
    console.error('[Reconciliation] Station status reconciliation failed:', err.message);
  }
}

// ─── IPC Handlers ─────────────────────────────────────────────────────────────
function setupIpcHandlers() {
  initDatabase();

  const handleSafe = (channel, handler) => {
    ipcMain.handle(channel, async (...args) => {
      try {
        return await handler(...args);
      } catch (err) {
        console.error(`[DB Error] ${channel}:`, err);
        throw err; // Bubbles up to frontend safely
      }
    });
  };

  // STATIONS
  handleSafe('db:stations:getAll',    ()          => jsonStore.getAll('stations'));
  handleSafe('db:stations:add',       (_, item)   => jsonStore.add('stations', item));
  handleSafe('db:stations:update',    (_, id, d)  => jsonStore.update('stations', id, d));
  handleSafe('db:stations:delete',    (_, id)     => jsonStore.delete('stations', id));

  // CUSTOMERS
  handleSafe('db:customers:getAll',   ()          => jsonStore.getAll('customers'));
  handleSafe('db:customers:getById',  (_, id)     => jsonStore.getById('customers', id));
  handleSafe('db:customers:add',      (_, item)   => jsonStore.add('customers', item));
  handleSafe('db:customers:update',   (_, id, d)  => jsonStore.update('customers', id, d));
  handleSafe('db:customers:delete',   (_, id)     => jsonStore.delete('customers', id));
  handleSafe('db:customers:mergeDuplicates', (_, { targetCustomerId, duplicateCustomerIds, mergedData }) => {
    const mergeTx = db.transaction(() => {
      // 1. Update target customer
      jsonStore.update('customers', targetCustomerId, mergedData);

      // 2. Re-link sessions
      const sessions = jsonStore.getAll('sessions');
      for (const s of sessions) {
        if (duplicateCustomerIds.includes(s.customer_id)) {
          jsonStore.update('sessions', s.id, { customer_id: targetCustomerId });
        }
      }

      // 3. Re-link transactions
      const transactions = jsonStore.getAll('transactions');
      for (const t of transactions) {
        if (duplicateCustomerIds.includes(t.customer_id)) {
          jsonStore.update('transactions', t.id, { customer_id: targetCustomerId });
        }
      }

      // 4. Re-link review requests
      const reviewRequests = jsonStore.getAll('review_requests');
      for (const r of reviewRequests) {
        if (duplicateCustomerIds.includes(r.customer_id)) {
          jsonStore.update('review_requests', r.id, { customer_id: targetCustomerId });
        }
      }

      // 5. Delete duplicates
      for (const dupId of duplicateCustomerIds) {
        jsonStore.delete('customers', dupId);
      }

      // 6. Audit log
      try {
        const logId = crypto.randomUUID();
        const logData = {
          id: logId,
          timestamp: Date.now(),
          action: 'CUSTOMER_MERGE_DUPLICATES',
          entity_type: 'customer',
          entity_id: targetCustomerId,
          details: `Merged ${duplicateCustomerIds.length} duplicate contact(s) into customer ID ${targetCustomerId}. Combined Points: ${mergedData.loyalty_points || 0}, Wallet: ₹${mergedData.wallet_balance || 0}`
        };
        db.prepare('INSERT INTO audit_logs (id, data) VALUES (?, ?)').run(logId, JSON.stringify(logData));
      } catch {}

      return { success: true, count: duplicateCustomerIds.length };
    });

    return mergeTx();
  });

  // SESSIONS (Atomic Transactional Start & Stop)
  handleSafe('db:sessions:getAll',    ()          => jsonStore.getAll('sessions'));
  handleSafe('db:sessions:add',       (_, item)   => {
    // Atomic Transaction: Ensure station is free and no active session exists
    const startTx = db.transaction((sessionItem) => {
      const activeSessions = jsonStore.getAll('sessions').filter(s => s.station_id === sessionItem.station_id && s.status === 'active');
      if (activeSessions.length > 0) {
        throw new Error(`Station already has an active session (Session ID: ${activeSessions[0].id}). Cannot create duplicate session.`);
      }
      // Insert session
      jsonStore.add('sessions', sessionItem);
      // Mark station occupied atomically
      jsonStore.update('stations', sessionItem.station_id, { status: 'occupied' });
      return sessionItem;
    });

    return startTx(item);
  });
  handleSafe('db:sessions:update',    (_, id, d)  => jsonStore.update('sessions', id, d));
  handleSafe('db:sessions:getActiveByStation', (_, stationId) => {
    const sessions = jsonStore.getAll('sessions');
    return sessions.find(s => s.station_id === stationId && s.status === 'active');
  });

  // MENU
  handleSafe('db:menu:getAll',        ()          => jsonStore.getAll('menu'));
  handleSafe('db:menu:add',           (_, item)   => jsonStore.add('menu', item));
  handleSafe('db:menu:update',        (_, id, d)  => jsonStore.update('menu', id, d));
  handleSafe('db:menu:delete',        (_, id)     => jsonStore.delete('menu', id));

  // TRANSACTIONS
  handleSafe('db:transactions:getAll',()          => jsonStore.getAll('transactions'));
  handleSafe('db:transactions:add',   (_, item)   => jsonStore.add('transactions', item));
  handleSafe('db:transactions:update',(_, id, d)  => jsonStore.update('transactions', id, d));

  // SETTINGS
  handleSafe('db:settings:get', () => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings');
    return row ? JSON.parse(row.value) : {};
  });
  handleSafe('db:settings:update', (_, data) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings');
    const current = row ? JSON.parse(row.value) : {};
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify({ ...current, ...data }), 'app_settings');
  });

  
  // Seed pricing categories if empty
  const categoriesCount = db.prepare('SELECT COUNT(*) as count FROM pricing_categories').get();
  if (categoriesCount.count === 0) {
    const defaultCategories = [
      {
        id: 'cat-ps5',
        name: 'PS5',
        description: 'PlayStation 5 Console Gaming',
        sort_order: 1,
        durations: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
        player_counts: [1, 2, 3, 4],
        price_matrix: {
          5: { 1: 16, 2: 23, 3: 32, 4: 37 },
          10: { 1: 32, 2: 46, 3: 64, 4: 74 },
          15: { 1: 50, 2: 70, 3: 95, 4: 111 },
          20: { 1: 66, 2: 93, 3: 127, 4: 150 },
          25: { 1: 82, 2: 116, 3: 158, 4: 187 },
          30: { 1: 100, 2: 140, 3: 190, 4: 224 },
          35: { 1: 116, 2: 163, 3: 222, 4: 261 },
          40: { 1: 132, 2: 186, 3: 253, 4: 300 },
          45: { 1: 150, 2: 210, 3: 285, 4: 337 },
          50: { 1: 164, 2: 233, 3: 317, 4: 374 },
          55: { 1: 180, 2: 256, 3: 348, 4: 411 },
          60: { 1: 200, 2: 280, 3: 380, 4: 450 }
        },
        hourly_rate: 200
      },
      {
        id: 'cat-simracing',
        name: 'Sim Racing',
        description: 'Cockpit Racing Simulator',
        sort_order: 2,
        durations: [30, 60],
        player_counts: [1, 2],
        price_matrix: {
          30: { 1: 180, 2: 250 },
          60: { 1: 300, 2: 400 }
        },
        hourly_rate: 300
      },
      {
        id: 'cat-vr',
        name: 'VR Gaming',
        description: 'Virtual Reality Gaming Headset',
        sort_order: 3,
        durations: [15, 30, 60],
        player_counts: [1, 2],
        price_matrix: {
          15: { 1: 80, 2: 120 },
          30: { 1: 150, 2: 220 },
          60: { 1: 250, 2: 350 }
        },
        hourly_rate: 250
      },
      {
        id: 'cat-pool',
        name: 'Pool Table',
        description: 'Standard Pool Table',
        sort_order: 4,
        durations: [30, 60],
        player_counts: [1, 2, 3, 4],
        price_matrix: {
          30: { 1: 100, 2: 100, 3: 130, 4: 150 },
          60: { 1: 180, 2: 180, 3: 220, 4: 250 }
        },
        hourly_rate: 180
      },
      {
        id: 'cat-snooker',
        name: 'Snooker Table',
        description: 'Tournament Snooker Table',
        sort_order: 5,
        durations: [30, 60],
        player_counts: [1, 2, 3, 4],
        price_matrix: {
          30: { 1: 100, 2: 100, 3: 150, 4: 200 },
          60: { 1: 200, 2: 200, 3: 250, 4: 300 }
        },
        hourly_rate: 200
      }
    ];
    for (const cat of defaultCategories) {
      jsonStore.add('pricing_categories', cat);
    }
  }

  // Auto-assign category to any station missing pricing_category_id
  const currentStations = jsonStore.getAll('stations');
  for (const st of currentStations) {
    if (!st.pricing_category_id) {
      let catId = 'cat-ps5';
      const t = (st.type || '').toLowerCase();
      if (t.includes('sim')) catId = 'cat-simracing';
      else if (t.includes('vr')) catId = 'cat-vr';
      else if (t.includes('pool')) catId = 'cat-pool';
      else if (t.includes('snooker')) catId = 'cat-snooker';
      jsonStore.update('stations', st.id, { pricing_category_id: catId, pricing_mode: st.pricing_mode || 'category' });
    }
  }

  
  // PRICING CATEGORIES
  handleSafe('db:pricingCategories:getAll', () => jsonStore.getAll('pricing_categories'));
  handleSafe('db:pricingCategories:add', (_, item) => {
    const cat = jsonStore.add('pricing_categories', item);
    const logId = crypto.randomUUID();
    jsonStore.add('audit_logs', {
      id: logId,
      timestamp: Date.now(),
      action: 'PRICING_CATEGORY_CREATED',
      entity_type: 'pricing_category',
      entity_id: cat.id,
      details: `Created pricing category ${cat.name}`
    });
    return cat;
  });
  handleSafe('db:pricingCategories:update', (_, id, d) => {
    jsonStore.update('pricing_categories', id, d);
    const logId = crypto.randomUUID();
    jsonStore.add('audit_logs', {
      id: logId,
      timestamp: Date.now(),
      action: 'PRICING_CATEGORY_UPDATED',
      entity_type: 'pricing_category',
      entity_id: id,
      details: `Updated pricing category ${id}`
    });
  });
  handleSafe('db:pricingCategories:delete', (_, id) => {
    jsonStore.delete('pricing_categories', id);
    const logId = crypto.randomUUID();
    jsonStore.add('audit_logs', {
      id: logId,
      timestamp: Date.now(),
      action: 'PRICING_CATEGORY_DELETED',
      entity_type: 'pricing_category',
      entity_id: id,
      details: `Deleted pricing category ${id}`
    });
  });

  // BULK STATION ASSIGNMENT (Transactional)
  handleSafe('db:stations:bulkAssignCategory', (_, { stationIds, categoryId }) => {
    if (!Array.isArray(stationIds) || !categoryId) {
      throw new Error('Invalid params for bulk station assignment');
    }
    const bulkTx = db.transaction((ids, catId) => {
      for (const id of ids) {
        const st = jsonStore.getById('stations', id);
        if (st) {
          jsonStore.update('stations', id, { pricing_category_id: catId, pricing_mode: 'category' });
        }
      }
      const logId = crypto.randomUUID();
      const logData = {
        id: logId,
        timestamp: Date.now(),
        action: 'STATION_CATEGORY_BULK_ASSIGNED',
        entity_type: 'station',
        details: `Assigned ${ids.length} stations to category ${catId}`
      };
      db.prepare('INSERT INTO audit_logs (id, data) VALUES (?, ?)').run(logId, JSON.stringify(logData));
    });
    bulkTx(stationIds, categoryId);
    return { success: true, count: stationIds.length };
  });

  // AUDIT LOGS
  handleSafe('db:auditLogs:getAll', () => jsonStore.getAll('audit_logs'));

  // PRICING RULES
  handleSafe('db:pricingRules:getAll',    ()          => jsonStore.getAll('pricing_rules'));
  handleSafe('db:pricingRules:add',       (_, item)   => jsonStore.add('pricing_rules', item));
  handleSafe('db:pricingRules:update',    (_, id, d)  => jsonStore.update('pricing_rules', id, d));
  handleSafe('db:pricingRules:delete',    (_, id)     => jsonStore.delete('pricing_rules', id));

  // REVIEW REQUESTS
  handleSafe('db:reviewRequests:getAll',  ()          => jsonStore.getAll('review_requests'));
  handleSafe('db:reviewRequests:add',     (_, item)   => jsonStore.add('review_requests', item));
  handleSafe('db:reviewRequests:markSent',(_, id)     => jsonStore.update('review_requests', id, { sent: true }));

  // TEMPLATES
  handleSafe('db:templates:getAll',   ()          => jsonStore.getAll('templates'));
  handleSafe('db:templates:add',      (_, item)   => jsonStore.add('templates', item));
  handleSafe('db:templates:update',   (_, id, d)  => jsonStore.update('templates', id, d));
  handleSafe('db:templates:delete',   (_, id)     => jsonStore.delete('templates', id));

  // GAMES
  handleSafe('db:games:getAll',       ()          => jsonStore.getAll('games'));
  handleSafe('db:games:add',          (_, item)   => jsonStore.add('games', item));
  handleSafe('db:games:update',       (_, id, d)  => jsonStore.update('games', id, d));
  handleSafe('db:games:delete',       (_, id)     => jsonStore.delete('games', id));

  // EXPENSES
  handleSafe('db:expenses:getAll',    ()          => jsonStore.getAll('expenses'));
  handleSafe('db:expenses:add',       (_, item)   => jsonStore.add('expenses', item));
  handleSafe('db:expenses:update',    (_, id, d)  => jsonStore.update('expenses', id, d));
  handleSafe('db:expenses:delete',    (_, id)     => jsonStore.delete('expenses', id));

  // WHATSAPP QUEUE
  handleSafe('db:whatsappQueue:getAll',   ()         => jsonStore.getAll('whatsapp_queue'));
  handleSafe('db:whatsappQueue:add',      (_, item)  => jsonStore.add('whatsapp_queue', item));
  handleSafe('db:whatsappQueue:update',   (_, id, d) => jsonStore.update('whatsapp_queue', id, d));
  handleSafe('db:whatsappQueue:delete',   (_, id)    => jsonStore.delete('whatsapp_queue', id));
  handleSafe('db:whatsappQueue:clear',    ()         => { db.prepare('DELETE FROM whatsapp_queue').run(); });
  // Resend: reset a failed/sent item back to pending with 0 retries
  handleSafe('db:whatsappQueue:resend',   (_, id)    => {
    jsonStore.update('whatsapp_queue', id, { status: 'pending', retryCount: 0, completedAt: null, error: null });
  });

  // WHATSAPP PROMOTIONS
  handleSafe('db:whatsappPromotions:getAll',   ()         => jsonStore.getAll('whatsapp_promotions'));
  handleSafe('db:whatsappPromotions:add',      (_, item)  => jsonStore.add('whatsapp_promotions', item));
  handleSafe('db:whatsappPromotions:update',   (_, id, d) => jsonStore.update('whatsapp_promotions', id, d));
  handleSafe('db:whatsappPromotions:delete',   (_, id)    => jsonStore.delete('whatsapp_promotions', id));
  // Cancel a scheduled promotion before it fires
  handleSafe('db:whatsappPromotions:cancel',   (_, id)    => {
    jsonStore.update('whatsapp_promotions', id, { status: 'cancelled', cancelledAt: Date.now() });
  });

  // BACKUP & RESTORE
  handleSafe('db:backup:export', () => {
    return {
      version: 1,
      appName: 'Sara Gaming Zone',
      exportedAt: new Date().toISOString(),
      timestamp: Date.now(),
      settings: db.prepare('SELECT key, value FROM settings').all(),
      stations: jsonStore.getAll('stations'),
      customers: jsonStore.getAll('customers'),
      sessions: jsonStore.getAll('sessions'),
      menu: jsonStore.getAll('menu'),
      transactions: jsonStore.getAll('transactions'),
      pricing_rules: jsonStore.getAll('pricing_rules'),
      review_requests: jsonStore.getAll('review_requests'),
      templates: jsonStore.getAll('templates'),
      games: jsonStore.getAll('games'),
      expenses: jsonStore.getAll('expenses'),
      whatsapp_promotions: jsonStore.getAll('whatsapp_promotions'),
      pricing_categories: jsonStore.getAll('pricing_categories'),
      audit_logs: jsonStore.getAll('audit_logs'),
    };
  });

  handleSafe('db:backup:restore', (_, backupData) => {
    if (!backupData || typeof backupData !== 'object') {
      throw new Error('Invalid backup data format.');
    }

    const restoreTx = db.transaction((data) => {
      // Restore settings if provided
      if (Array.isArray(data.settings)) {
        db.prepare('DELETE FROM settings').run();
        const insertSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
        for (const s of data.settings) {
          if (s.key && s.value) insertSetting.run(s.key, s.value);
        }
      } else if (data.settings && typeof data.settings === 'object') {
        db.prepare('DELETE FROM settings').run();
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('app_settings', JSON.stringify(data.settings));
      }

      // Helper to restore jsonStore tables
      const restoreTable = (tableName, items) => {
        if (!Array.isArray(items)) return;
        db.prepare(`DELETE FROM ${tableName}`).run();
        const insertStmt = db.prepare(`INSERT INTO ${tableName} (id, data) VALUES (?, ?)`);
        for (const item of items) {
          if (item && item.id) {
            insertStmt.run(String(item.id), JSON.stringify(item));
          }
        }
      };

      restoreTable('stations', data.stations);
      restoreTable('customers', data.customers);
      restoreTable('sessions', data.sessions);
      restoreTable('menu', data.menu);
      restoreTable('transactions', data.transactions);
      restoreTable('pricing_rules', data.pricing_rules || data.pricingRules);
      restoreTable('review_requests', data.review_requests || data.reviewRequests);
      restoreTable('templates', data.templates);
      restoreTable('games', data.games);
      restoreTable('expenses', data.expenses);
      restoreTable('whatsapp_promotions', data.whatsapp_promotions || data.whatsappPromotions);
      restoreTable('pricing_categories', data.pricing_categories || data.pricingCategories);
      restoreTable('audit_logs', data.audit_logs || data.auditLogs);
    });

    restoreTx(backupData);
    return { success: true, restoredAt: new Date().toISOString() };
  });

  // AUTH
  let isAuth = false;
  ipcMain.handle('auth:login', (_, password) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('app_settings');
    const settings = row ? JSON.parse(row.value) : {};
    const correctPassword = settings.admin_password || 'admin';
    if (password === correctPassword) { isAuth = true; return true; }
    return false;
  });
  ipcMain.handle('auth:check',  () => isAuth);
  ipcMain.handle('auth:logout', () => { isAuth = false; return true; });
}

function closeDatabase() {
  if (db) {
    try {
      db.close();
      console.log('[Database] Connection closed gracefully.');
    } catch (err) {
      console.error('[Database] Error closing connection:', err);
    }
  }
}

module.exports = { setupIpcHandlers, jsonStore, closeDatabase };
