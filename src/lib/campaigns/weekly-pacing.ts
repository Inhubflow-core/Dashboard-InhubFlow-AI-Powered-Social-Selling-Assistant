// Motor puro (cliente + servidor) para distribuir aleatoriamente la meta semanal
// de lunes a viernes (ej. base 20 -> 100/semana repartidos entre 15 y 25 al día).

export type PacingActionType = "visits" | "connections" | "messages";

export function getIsoWeekKey(date: Date = new Date()): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function hashSeed(seedText: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number): () => number {
  let s = seed || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getWeeklyHumanizedDistribution(params: {
  accountId: string;
  actionType: PacingActionType;
  baseDailyLimit: number;
  date?: Date;
}): {
  weekKey: string;
  weeklyGoal: number;
  days: [number, number, number, number, number];
  labels: ["Lun", "Mar", "Mié", "Jue", "Vie"];
} {
  const date = params.date || new Date();
  const weekKey = getIsoWeekKey(date);
  const cleanAcc = (params.accountId || "default").trim().replace(/^acc-li-/, "") || "default";

  const base = Math.max(1, Math.round(params.baseDailyLimit || 20));
  const weeklyGoal = base * 5;
  const minDay = Math.max(1, Math.floor(base * 0.75));
  const maxDay = Math.max(minDay, Math.ceil(base * 1.25));
  const maxStep = Math.max(1, Math.floor(base * 0.25));

  const days: [number, number, number, number, number] = [base, base, base, base, base];
  const rng = createRng(hashSeed(`${weekKey}::${cleanAcc}::${params.actionType}`));

  if (maxDay > minDay) {
    for (let step = 0; step < 8; step++) {
      const i = Math.floor(rng() * 5);
      let j = Math.floor(rng() * 5);
      if (j === i) j = (i + 1) % 5;

      const possibleTake = days[i] - minDay;
      const possibleGive = maxDay - days[j];
      const maxDelta = Math.min(maxStep, possibleTake, possibleGive);
      if (maxDelta >= 1) {
        const delta = 1 + Math.floor(rng() * maxDelta);
        days[i] -= delta;
        days[j] += delta;
      }
    }

    // Garantizar que si base >= 4 no queden todos iguales (ej. 20-20-20-20-20)
    if (base >= 4 && new Set(days).size === 1) {
      const i = Math.floor(rng() * 5);
      const j = (i + 2) % 5;
      if (days[i] - 1 >= minDay && days[j] + 1 <= maxDay) {
        days[i] -= 1;
        days[j] += 1;
      }
    }
  }

  return {
    weekKey,
    weeklyGoal,
    days,
    labels: ["Lun", "Mar", "Mié", "Jue", "Vie"],
  };
}

export function getEffectiveDailyLimit(params: {
  accountId: string;
  actionType: PacingActionType;
  baseDailyLimit: number;
  randomizeWeekly?: boolean;
  date?: Date;
}): number {
  const base = Math.max(1, Math.round(params.baseDailyLimit || 20));
  if (params.randomizeWeekly === false) {
    return base;
  }

  const date = params.date || new Date();
  const dow = date.getDay(); // 0=Dom, 1=Lun .. 5=Vie, 6=Sab
  if (dow >= 1 && dow <= 5) {
    const dist = getWeeklyHumanizedDistribution({
      accountId: params.accountId,
      actionType: params.actionType,
      baseDailyLimit: base,
      date,
    });
    return dist.days[dow - 1];
  }

  return base;
}
