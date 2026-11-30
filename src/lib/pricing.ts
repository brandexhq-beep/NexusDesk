import type { PricingCategory, PricingRule, PricingSnapshot, Station, Game, Session } from '../types';

export const PS5_PRICING_MATRIX: Record<number, Record<number, number>> = {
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
};

export function calculateDynamicCost(
  startTimeMs: number, 
  endTimeMs: number, 
  station: Station, 
  rules: PricingRule[],
  freeMinutes: number = 0,
  numPlayers: number = 1,
  categoryOrSnapshot?: PricingCategory | PricingSnapshot | null
): { cost: number, minutesUsed: number } {
  let minutesUsed = 0;
  
  const startMins = Math.floor(startTimeMs / 60000);
  const totalDurationMins = Math.ceil((endTimeMs - startTimeMs) / 60000);
  const endMins = startMins + totalDurationMins;

  const graceMins = station.grace_period_minutes || 0;
  if (totalDurationMins <= graceMins) {
    return { cost: 0, minutesUsed: 0 }; // Free within grace period
  }

  // Grace period is free time, start billing after grace period
  const startAfterGraceMins = startMins + graceMins;
  const remainingDurationAfterGrace = endMins - startAfterGraceMins;

  // Fast-forward free minutes from packages/customer credit
  const minsToSkip = Math.min(freeMinutes, remainingDurationAfterGrace);
  let effectiveStartMins = startAfterGraceMins + minsToSkip;
  minutesUsed += minsToSkip;

  const billableMins = endMins - effectiveStartMins;
  if (billableMins <= 0) {
    return { cost: 0, minutesUsed };
  }

  // If a Category or Session Snapshot is provided, calculate exact rate from its matrix
  if (categoryOrSnapshot && categoryOrSnapshot.price_matrix) {
    const matrix = categoryOrSnapshot.price_matrix;
    const availCounts = categoryOrSnapshot.player_counts || [1, 2, 3, 4];
    const maxPlayers = Math.max(...availCounts, 1);
    const players = Math.min(Math.max(1, numPlayers), maxPlayers);

    // Direct match check if exact duration tier is defined in matrix (e.g. 15, 30, 45, 60, 90, 120 mins)
    if (matrix[billableMins]?.[players] !== undefined) {
      return { cost: matrix[billableMins][players], minutesUsed };
    }

    const hours = Math.floor(billableMins / 60);
    const remainingMins = billableMins % 60;

    const hourlyRate = matrix[60]?.[players] ?? categoryOrSnapshot.hourly_rate ?? station.hourly_rate;
    let totalCost = hours * hourlyRate;

    if (remainingMins > 0) {
      if (matrix[remainingMins]?.[players] !== undefined) {
        totalCost += matrix[remainingMins][players];
      } else {
        const sortedDurations = [...(categoryOrSnapshot.durations || [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60])].sort((a, b) => a - b);
        const matchedChunk = sortedDurations.find(d => d >= remainingMins);
        if (matchedChunk !== undefined && matrix[matchedChunk]?.[players] !== undefined) {
          totalCost += matrix[matchedChunk][players];
        } else {
          totalCost += Math.round((remainingMins / 60) * hourlyRate);
        }
      }
    }

    return { cost: totalCost, minutesUsed };
  }

  // Dynamic Sim Racing, VR 30-min Package & Multiplayer Pricing Calculation (Fallback)
  const isMultiplayerType = station.type.startsWith('ps5') || station.type === 'pool' || station.type === 'snooker' || station.type.includes('sim') || station.type.includes('vr') || station.type.includes('multi');
  if (isMultiplayerType || station.player_rates || station.player_rates_30min || station.rate_30min || numPlayers > 1) {
    const players = Math.min(Math.max(1, numPlayers), 4);
    
    // Determine effective hourly rate based on station config or default multipliers (1P: 100%, 2P: 140%, 3P: 180%, 4P: 220%)
    const defaultMultipliers: Record<number, number> = { 1: 1.0, 2: 1.4, 3: 1.8, 4: 2.2 };
    const customHourly = station.player_rates?.[players];
    const custom30Min = station.player_rates_30min?.[players];
    const matrixHourly = PS5_PRICING_MATRIX[60]?.[players];
    
    const effectiveHourly = customHourly 
      ?? (station.type.startsWith('ps5') && matrixHourly ? matrixHourly : Math.round(station.hourly_rate * (defaultMultipliers[players] || 1.0)));

    // Handle flat 30-min rate if total billable time <= 30 mins
    if (billableMins <= 30) {
      if (custom30Min && custom30Min > 0) {
        return { cost: custom30Min, minutesUsed };
      }
      if (station.rate_30min && station.rate_30min > 0 && players === 1) {
        return { cost: station.rate_30min, minutesUsed };
      }
    }

    const hours = Math.floor(billableMins / 60);
    const remainingMins = billableMins % 60;
    
    let totalCost = hours * effectiveHourly;
    
    if (remainingMins > 0) {
      if (remainingMins <= 30 && custom30Min && custom30Min > 0) {
        totalCost += custom30Min;
      } else if (station.rate_30min && remainingMins <= 30 && players === 1) {
        totalCost += station.rate_30min;
      } else if (station.type.startsWith('ps5') && !customHourly) {
        // For standard PS5, look up the 5-min step matrix chunk or pro-rate intermediate minutes
        const chunks = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60];
        const matchedChunk = chunks.find(c => c >= remainingMins) || 60;
        totalCost += PS5_PRICING_MATRIX[matchedChunk]?.[players] || Math.round((remainingMins / 60) * effectiveHourly);
      } else {
        // Pro-rata exact intermediate minutes calculation for pool, snooker & custom stations
        totalCost += Math.round((remainingMins / 60) * effectiveHourly);
      }
    }
    
    return { cost: totalCost, minutesUsed };
  }

  // Calculate chunks of time instead of iterating minute by minute
  let currMins = effectiveStartMins;
  let cost = 0;
  
  while (currMins < endMins) {
    const currentMs = currMins * 60000;
    const date = new Date(currentMs);
    const dayOfWeek = date.getDay();
    const hour = date.getHours();
    const minute = date.getMinutes();
    const timeString = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;

    // Find if any active rule applies for this exact minute (handling overnight spans)
    const activeRule = rules.find(rule => {
      if (!rule.active) return false;
      if (!rule.days.includes(dayOfWeek)) return false;
      if (rule.start_time <= rule.end_time) {
        return timeString >= rule.start_time && timeString < rule.end_time;
      } else {
        // Overnight rule (e.g. 22:00 to 03:00)
        return timeString >= rule.start_time || timeString < rule.end_time;
      }
    });

    let nextChangeMins = endMins;
    
    // Boundary: End of current day
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);
    const endOfDayMins = Math.floor(endOfDay.getTime() / 60000) + 1;
    nextChangeMins = Math.min(nextChangeMins, endOfDayMins);

    if (activeRule) {
      // Boundary: End of active rule
      const [endH, endM] = activeRule.end_time.split(':').map(Number);
      const endOfRuleDate = new Date(date);
      if (activeRule.start_time > activeRule.end_time && timeString >= activeRule.start_time) {
        endOfRuleDate.setDate(endOfRuleDate.getDate() + 1);
      }
      endOfRuleDate.setHours(endH, endM, 0, 0);
      const endOfRuleMins = Math.floor(endOfRuleDate.getTime() / 60000);
      if (endOfRuleMins > currMins) {
        nextChangeMins = Math.min(nextChangeMins, endOfRuleMins);
      }
    } else {
      // Boundary: Start of next applicable rule today
      const futureRulesToday = rules.filter(rule => 
        rule.active && 
        rule.days.includes(dayOfWeek) && 
        rule.start_time > timeString
      );
      
      if (futureRulesToday.length > 0) {
        futureRulesToday.sort((a, b) => a.start_time.localeCompare(b.start_time));
        const nextRule = futureRulesToday[0];
        const [startH, startM] = nextRule.start_time.split(':').map(Number);
        const startOfRuleDate = new Date(date);
        startOfRuleDate.setHours(startH, startM, 0, 0);
        const startOfRuleMins = Math.floor(startOfRuleDate.getTime() / 60000);
        if (startOfRuleMins > currMins) {
          nextChangeMins = Math.min(nextChangeMins, startOfRuleMins);
        }
      }
    }

    // Failsafe to ensure progress
    if (nextChangeMins <= currMins) {
      nextChangeMins = currMins + 1;
    }

    const chunkDurationMins = Math.min(nextChangeMins - currMins, endMins - currMins);
    const hourlyRateForThisChunk = activeRule ? activeRule.fixed_hourly_rate : station.hourly_rate;
    const costPerMinute = hourlyRateForThisChunk / 60;
    
    cost += costPerMinute * chunkDurationMins;
    currMins += chunkDurationMins;
  }

  return { cost, minutesUsed };
}

/**
 * Build a pricing snapshot for a session given the selected games, station, and optional category.
 * Prioritizes custom game pricing (e.g., GTA 6) over station/category defaults.
 */
export function buildSessionPricingSnapshot(
  selectedGames: Game[],
  station: Station,
  assignedCat?: PricingCategory | null
): PricingSnapshot | undefined {
  const customGame = selectedGames.find(g => g.has_custom_pricing && g.custom_hourly_rate);
  if (customGame) {
    const customHourly = customGame.custom_hourly_rate || station.hourly_rate;
    const custom30Min = customGame.custom_rate_30min || Math.round(customHourly * 0.6);

    const customMatrix: Record<number, Record<number, number>> = {
      5:  { 1: Math.round(customHourly * (5 / 60)),  2: Math.round(customHourly * (5 / 60) * 1.4),  3: Math.round(customHourly * (5 / 60) * 1.8),  4: Math.round(customHourly * (5 / 60) * 2.2) },
      10: { 1: Math.round(customHourly * (10 / 60)), 2: Math.round(customHourly * (10 / 60) * 1.4), 3: Math.round(customHourly * (10 / 60) * 1.8), 4: Math.round(customHourly * (10 / 60) * 2.2) },
      15: { 1: Math.round(customHourly * (15 / 60)), 2: Math.round(customHourly * (15 / 60) * 1.4), 3: Math.round(customHourly * (15 / 60) * 1.8), 4: Math.round(customHourly * (15 / 60) * 2.2) },
      20: { 1: Math.round(customHourly * (20 / 60)), 2: Math.round(customHourly * (20 / 60) * 1.4), 3: Math.round(customHourly * (20 / 60) * 1.8), 4: Math.round(customHourly * (20 / 60) * 2.2) },
      25: { 1: Math.round(customHourly * (25 / 60)), 2: Math.round(customHourly * (25 / 60) * 1.4), 3: Math.round(customHourly * (25 / 60) * 1.8), 4: Math.round(customHourly * (25 / 60) * 2.2) },
      30: { 1: custom30Min,                          2: Math.round(custom30Min * 1.4),                 3: Math.round(custom30Min * 1.8),                 4: Math.round(custom30Min * 2.2) },
      35: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (5 / 30)),  2: Math.round((custom30Min + (customHourly - custom30Min) * (5 / 30)) * 1.4),  3: Math.round((custom30Min + (customHourly - custom30Min) * (5 / 30)) * 1.8),  4: Math.round((custom30Min + (customHourly - custom30Min) * (5 / 30)) * 2.2) },
      40: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (10 / 30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (10 / 30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (10 / 30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (10 / 30)) * 2.2) },
      45: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (15 / 30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (15 / 30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (15 / 30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (15 / 30)) * 2.2) },
      50: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (20 / 30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (20 / 30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (20 / 30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (20 / 30)) * 2.2) },
      55: { 1: Math.round(custom30Min + (customHourly - custom30Min) * (25 / 30)), 2: Math.round((custom30Min + (customHourly - custom30Min) * (25 / 30)) * 1.4), 3: Math.round((custom30Min + (customHourly - custom30Min) * (25 / 30)) * 1.8), 4: Math.round((custom30Min + (customHourly - custom30Min) * (25 / 30)) * 2.2) },
      60: { 1: customHourly,                         2: Math.round(customHourly * 1.4),                3: Math.round(customHourly * 1.8),                4: Math.round(customHourly * 2.2) },
    };

    return {
      category_id: `game-${customGame.id}`,
      category_name: `${customGame.name} Special Rate`,
      durations: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
      player_counts: [1, 2, 3, 4],
      price_matrix: customMatrix,
      hourly_rate: customHourly,
      rate_30min: custom30Min,
    };
  }

  if (assignedCat) {
    return {
      category_id: assignedCat.id,
      category_name: assignedCat.name,
      durations: assignedCat.durations,
      player_counts: assignedCat.player_counts,
      price_matrix: assignedCat.price_matrix,
      hourly_rate: assignedCat.hourly_rate,
    };
  }

  if (station.player_rates) {
    return {
      durations: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
      player_counts: [1, 2, 3, 4],
      price_matrix: { 60: station.player_rates },
      hourly_rate: station.hourly_rate,
    };
  }

  return undefined;
}

/**
 * Calculate total game cost for an active/stopping session, honoring any prior
 * banked segments (`base_amount`, `billing_segment_start`, `billing_segment_paused_ms`).
 */
export function calculateSessionGameCost(
  session: Session,
  station: Station,
  rules: PricingRule[],
  effectiveNowMs: number,
  totalPausedMs: number,
  totalFreeMinutes: number
): {
  cost: number;
  segmentCost: number;
  segmentMinutesUsed: number;
  totalMinutesUsed: number;
} {
  if (session.combo_id) {
    return {
      cost: session.base_amount || 0,
      segmentCost: 0,
      segmentMinutesUsed: 0,
      totalMinutesUsed: session.billing_free_mins_used || 0,
    };
  }

  const segStart = session.billing_segment_start ?? Number(session.start_time);
  const segPausedBaseline = session.billing_segment_paused_ms ?? 0;
  const segPausedMs = Math.max(0, totalPausedMs - segPausedBaseline);
  const effectiveSegPlayedMs = Math.max(0, effectiveNowMs - segStart - segPausedMs);
  const effectiveSegEndTime = segStart + effectiveSegPlayedMs;

  const priorFreeUsed = session.billing_free_mins_used || 0;
  const remainingFreeMins = Math.max(0, totalFreeMinutes - priorFreeUsed);

  // Grace period applies only to the initial segment from start_time
  const effectiveStation = session.billing_segment_start
    ? { ...station, grace_period_minutes: 0 }
    : station;

  const res = calculateDynamicCost(
    segStart,
    effectiveSegEndTime,
    effectiveStation,
    rules,
    remainingFreeMins,
    session.num_players,
    session.pricing_snapshot
  );

  return {
    cost: (session.base_amount || 0) + res.cost,
    segmentCost: res.cost,
    segmentMinutesUsed: res.minutesUsed,
    totalMinutesUsed: priorFreeUsed + res.minutesUsed,
  };
}

/**
 * Freeze and bank the current rate segment's accrued cost before switching game,
 * player count, or station mid-session so earlier playtime is billed at the old rate.
 */
export function bankSessionRateSegment(
  session: Session,
  currentStation: Station,
  rules: PricingRule[],
  totalFreeMinutes: number,
  switchNowMs: number = Date.now()
): {
  base_amount: number;
  billing_segment_start: number;
  billing_segment_paused_ms: number;
  billing_free_mins_used: number;
  extended_minutes: number;
  bankedSegmentCost: number;
} {
  const extMins = session.extended_minutes || 0;
  const oldHourly = session.pricing_snapshot?.hourly_rate || currentStation.hourly_rate;
  const extCost = extMins > 0 ? (extMins / 60) * oldHourly : 0;

  if (session.combo_id) {
    return {
      base_amount: Math.round(((session.base_amount || 0) + extCost) * 100) / 100,
      billing_segment_start: session.billing_segment_start ?? Number(session.start_time),
      billing_segment_paused_ms: session.billing_segment_paused_ms ?? 0,
      billing_free_mins_used: session.billing_free_mins_used || 0,
      extended_minutes: 0,
      bankedSegmentCost: Math.round(extCost * 100) / 100,
    };
  }

  const effectiveNow = session.is_paused && session.paused_at ? session.paused_at : switchNowMs;
  const totalPausedMs = session.total_paused_ms || 0;
  const calc = calculateSessionGameCost(
    session,
    currentStation,
    rules,
    effectiveNow,
    totalPausedMs,
    totalFreeMinutes
  );

  return {
    base_amount: Math.round((calc.cost + extCost) * 100) / 100,
    billing_segment_start: effectiveNow,
    billing_segment_paused_ms: totalPausedMs,
    billing_free_mins_used: calc.totalMinutesUsed,
    extended_minutes: 0,
    bankedSegmentCost: Math.round((calc.segmentCost + extCost) * 100) / 100,
  };
}
