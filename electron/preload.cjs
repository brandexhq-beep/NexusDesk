const { contextBridge, ipcRenderer } = require('electron');

function subscribeEvent(channel, listener) {
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  db: {
    stations: {
      getAll:   ()          => ipcRenderer.invoke('db:stations:getAll'),
      update:   (id, data)  => ipcRenderer.invoke('db:stations:update', id, data),
      add:      (station)   => ipcRenderer.invoke('db:stations:add', station),
      delete:   (id)        => ipcRenderer.invoke('db:stations:delete', id),
      bulkAssignCategory: (stationIds, categoryId) => ipcRenderer.invoke('db:stations:bulkAssignCategory', { stationIds, categoryId }),
    },
    customers: {
      getAll:          ()                => ipcRenderer.invoke('db:customers:getAll'),
      getById:         (id)              => ipcRenderer.invoke('db:customers:getById', id),
      add:             (customer)        => ipcRenderer.invoke('db:customers:add', customer),
      update:          (id, data)        => ipcRenderer.invoke('db:customers:update', id, data),
      delete:          (id)              => ipcRenderer.invoke('db:customers:delete', id),
      mergeDuplicates: (payload)         => ipcRenderer.invoke('db:customers:mergeDuplicates', payload),
    },
    sessions: {
      getAll:              ()            => ipcRenderer.invoke('db:sessions:getAll'),
      getActiveByStation:  (stationId)   => ipcRenderer.invoke('db:sessions:getActiveByStation', stationId),
      add:                 (session)     => ipcRenderer.invoke('db:sessions:add', session),
      update:              (id, data)    => ipcRenderer.invoke('db:sessions:update', id, data),
    },
    menu: {
      getAll:   ()          => ipcRenderer.invoke('db:menu:getAll'),
      add:      (item)      => ipcRenderer.invoke('db:menu:add', item),
      update:   (id, data)  => ipcRenderer.invoke('db:menu:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:menu:delete', id),
    },
    transactions: {
      getAll:   ()          => ipcRenderer.invoke('db:transactions:getAll'),
      add:      (tx)        => ipcRenderer.invoke('db:transactions:add', tx),
      update:   (id, data)  => ipcRenderer.invoke('db:transactions:update', id, data),
    },
    settings: {
      get:      ()          => ipcRenderer.invoke('db:settings:get'),
      update:   (data)      => ipcRenderer.invoke('db:settings:update', data),
    },
    pricingCategories: {
      getAll:   ()          => ipcRenderer.invoke('db:pricingCategories:getAll'),
      add:      (item)      => ipcRenderer.invoke('db:pricingCategories:add', item),
      update:   (id, data)  => ipcRenderer.invoke('db:pricingCategories:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:pricingCategories:delete', id),
    },
    auditLogs: {
      getAll:   ()          => ipcRenderer.invoke('db:auditLogs:getAll'),
    },
    pricingRules: {
      getAll:   ()          => ipcRenderer.invoke('db:pricingRules:getAll'),
      add:      (rule)      => ipcRenderer.invoke('db:pricingRules:add', rule),
      update:   (id, data)  => ipcRenderer.invoke('db:pricingRules:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:pricingRules:delete', id),
    },
    reviewRequests: {
      getAll:   ()          => ipcRenderer.invoke('db:reviewRequests:getAll'),
      add:      (request)   => ipcRenderer.invoke('db:reviewRequests:add', request),
      markSent: (id)        => ipcRenderer.invoke('db:reviewRequests:markSent', id),
    },
    templates: {
      getAll:   ()          => ipcRenderer.invoke('db:templates:getAll'),
      add:      (template)  => ipcRenderer.invoke('db:templates:add', template),
      update:   (id, data)  => ipcRenderer.invoke('db:templates:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:templates:delete', id),
    },
    games: {
      getAll:   ()          => ipcRenderer.invoke('db:games:getAll'),
      add:      (game)      => ipcRenderer.invoke('db:games:add', game),
      update:   (id, data)  => ipcRenderer.invoke('db:games:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:games:delete', id),
    },
    expenses: {
      getAll:   ()          => ipcRenderer.invoke('db:expenses:getAll'),
      add:      (expense)   => ipcRenderer.invoke('db:expenses:add', expense),
      update:   (id, data)  => ipcRenderer.invoke('db:expenses:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:expenses:delete', id),
    },
    whatsappQueue: {
      getAll:   ()          => ipcRenderer.invoke('db:whatsappQueue:getAll'),
      add:      (item)      => ipcRenderer.invoke('db:whatsappQueue:add', item),
      update:   (id, data)  => ipcRenderer.invoke('db:whatsappQueue:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:whatsappQueue:delete', id),
      clear:    ()          => ipcRenderer.invoke('db:whatsappQueue:clear'),
      resend:   (id)        => ipcRenderer.invoke('db:whatsappQueue:resend', id),
    },
    whatsappPromotions: {
      getAll:   ()          => ipcRenderer.invoke('db:whatsappPromotions:getAll'),
      add:      (item)      => ipcRenderer.invoke('db:whatsappPromotions:add', item),
      update:   (id, data)  => ipcRenderer.invoke('db:whatsappPromotions:update', id, data),
      delete:   (id)        => ipcRenderer.invoke('db:whatsappPromotions:delete', id),
      cancel:   (id)        => ipcRenderer.invoke('db:whatsappPromotions:cancel', id),
    },
    backup: {
      export:           ()                 => ipcRenderer.invoke('db:backup:export'),
      restore:          (data)             => ipcRenderer.invoke('db:backup:restore', data),
      writeExportFile:  (filePath, data)   => ipcRenderer.invoke('db:backup:writeExportFile', { filePath, data }),
      readImportFile:   (filePath)         => ipcRenderer.invoke('db:backup:readImportFile', filePath),
    },
  },
  whatsapp: {
    getStatus:   ()     => ipcRenderer.invoke('whatsapp:getStatus'),
    sendInvoice: (data) => ipcRenderer.invoke('whatsapp:sendInvoice', data),
    reconnect:   ()     => ipcRenderer.invoke('whatsapp:reconnect'),
    disconnect:  ()     => ipcRenderer.invoke('whatsapp:disconnect'),
    logout:      ()     => ipcRenderer.invoke('whatsapp:logout'),
  },
  auth: {
    login:  (password) => ipcRenderer.invoke('auth:login', password),
    check:  ()         => ipcRenderer.invoke('auth:check'),
    logout: ()         => ipcRenderer.invoke('auth:logout'),
  },
  updater: {
    // Listen for update events from main process (returns unsubscribe function)
    onUpdateChecking:     (cb) => subscribeEvent('update_checking',      () => cb()),
    onUpdateAvailable:    (cb) => subscribeEvent('update_available',     (_, info) => cb(info)),
    onUpdateNotAvailable: (cb) => subscribeEvent('update_not_available', (_, info) => cb(info)),
    onUpdateProgress:     (cb) => subscribeEvent('update_progress',      (_, info) => cb(info)),
    onUpdateDownloaded:   (cb) => subscribeEvent('update_downloaded',    (_, info) => cb(info)),
    onUpdateError:        (cb) => subscribeEvent('update_error',         (_, err) => cb(err)),
    installUpdate: () => ipcRenderer.invoke('updater:installNow'),
    checkForUpdates: () => ipcRenderer.invoke('updater:checkNow'),
    removeListeners: () => {
      ipcRenderer.removeAllListeners('update_checking');
      ipcRenderer.removeAllListeners('update_available');
      ipcRenderer.removeAllListeners('update_not_available');
      ipcRenderer.removeAllListeners('update_downloaded');
      ipcRenderer.removeAllListeners('update_progress');
      ipcRenderer.removeAllListeners('update_error');
    },
  },
  logs: {
    export: () => ipcRenderer.invoke('logs:export'),
  },
  dialog: {
    showSaveDialog:    (filename) => ipcRenderer.invoke('save-backup-dialog', filename),
    showOpenDialog:    ()         => ipcRenderer.invoke('open-restore-dialog'),
  },
});
