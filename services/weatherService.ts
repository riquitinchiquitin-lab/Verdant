import { Plant } from '../types';
import { isPlantTree } from '../utils/botanicalCategory';

export interface DailyForecastItem {
  date: string; // YYYY-MM-DD
  weatherCode: number;
  tempMaxC: number;
  tempMinC: number;
  precipitationMm: number;
  precipitationProbPct: number;
  uvIndexMax: number;
  windMaxKmh: number;
  et0Mm: number;
  isPast: boolean;
  isToday: boolean;
}

export interface OutdoorWeatherData {
  latitude: number;
  longitude: number;
  timezone: string;
  fetchedAt: string;
  current: {
    tempC: number;
    feelsLikeC: number;
    humidityPct: number;
    precipitationMm: number;
    rainMm: number;
    weatherCode: number;
    windKmh: number;
    uvIndex: number;
    isDay: boolean;
  };
  past72hRainMm: number;
  next48hRainMm: number;
  next48hRainProbPct: number;
  daily: DailyForecastItem[];
}

export type WateringAdaptationStatus =
  | 'SKIP_RAIN'
  | 'DELAY_RAIN'
  | 'FROST_HOLD'
  | 'INCREASE_WATER'
  | 'NORMAL';

export interface AdaptiveWateringPlan {
  status: WateringAdaptationStatus;
  baseIntervalDays: number;
  adjustedIntervalDays: number;
  adjustmentDays: number; // positive = postpone watering, negative = water sooner
  baseDaysDue: number;
  adjustedDaysDue: number;
  headline: string;
  reason: string;
  reasonKey: string;
  reasonParams: Record<string, string>;
  arboristTip: string;
  arboristTipKey: string;
  past72hRainMm: number;
  next48hRainMm: number;
  next48hRainProbPct: number;
  uvRiskLevel: 'Low' | 'Moderate' | 'High' | 'Very High' | 'Extreme';
}

const clientWeatherCache = new Map<string, { data: OutdoorWeatherData; expiresAt: number }>();

export function describeWeatherCode(code: number): { label: string; kind: 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm' } {
  if (code === 0) return { label: 'Clear Sky', kind: 'clear' };
  if (code === 1 || code === 2) return { label: 'Partly Cloudy', kind: 'partly' };
  if (code === 3) return { label: 'Overcast', kind: 'cloudy' };
  if (code === 45 || code === 48) return { label: 'Fog', kind: 'fog' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', kind: 'drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { label: 'Rain', kind: 'rain' };
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return { label: 'Snow', kind: 'snow' };
  if (code >= 95) return { label: 'Thunderstorm', kind: 'storm' };
  return { label: 'Variable', kind: 'partly' };
}

export function getUvRiskLevel(uv: number): 'Low' | 'Moderate' | 'High' | 'Very High' | 'Extreme' {
  if (uv >= 11) return 'Extreme';
  if (uv >= 8) return 'Very High';
  if (uv >= 6) return 'High';
  if (uv >= 3) return 'Moderate';
  return 'Low';
}

function parseOpenMeteoResponse(raw: any): OutdoorWeatherData {
  const todayStr = new Date().toISOString().split('T')[0];
  const times: string[] = raw?.daily?.time || [];
  const daily: DailyForecastItem[] = times.map((date: string, idx: number) => ({
    date,
    weatherCode: Number(raw.daily.weather_code?.[idx] ?? 0),
    tempMaxC: Number(raw.daily.temperature_2m_max?.[idx] ?? 20),
    tempMinC: Number(raw.daily.temperature_2m_min?.[idx] ?? 10),
    precipitationMm: Number(raw.daily.precipitation_sum?.[idx] ?? 0),
    precipitationProbPct: Number(raw.daily.precipitation_probability_max?.[idx] ?? 0),
    uvIndexMax: Number(raw.daily.uv_index_max?.[idx] ?? 0),
    windMaxKmh: Number(raw.daily.wind_speed_10m_max?.[idx] ?? 0),
    et0Mm: Number(raw.daily.et0_fao_evapotranspiration?.[idx] ?? 0),
    isPast: date < todayStr,
    isToday: date === todayStr,
  }));

  const pastDays = daily.filter(d => d.isPast);
  const upcoming48h = daily.filter(d => !d.isPast).slice(0, 2);

  const past72hRainMm = Number(
    pastDays.reduce((sum, d) => sum + (Number.isFinite(d.precipitationMm) ? d.precipitationMm : 0), 0).toFixed(1)
  );
  const next48hRainMm = Number(
    upcoming48h.reduce((sum, d) => sum + (Number.isFinite(d.precipitationMm) ? d.precipitationMm : 0), 0).toFixed(1)
  );
  const next48hRainProbPct = upcoming48h.reduce(
    (max, d) => Math.max(max, Number.isFinite(d.precipitationProbPct) ? d.precipitationProbPct : 0),
    0
  );

  const cur = raw?.current || {};
  return {
    latitude: Number(raw?.latitude ?? 0),
    longitude: Number(raw?.longitude ?? 0),
    timezone: String(raw?.timezone || 'UTC'),
    fetchedAt: new Date().toISOString(),
    current: {
      tempC: Number(cur.temperature_2m ?? 20),
      feelsLikeC: Number(cur.apparent_temperature ?? cur.temperature_2m ?? 20),
      humidityPct: Number(cur.relative_humidity_2m ?? 50),
      precipitationMm: Number(cur.precipitation ?? 0),
      rainMm: Number(cur.rain ?? 0),
      weatherCode: Number(cur.weather_code ?? 0),
      windKmh: Number(cur.wind_speed_10m ?? 0),
      uvIndex: Number(cur.uv_index ?? 0),
      isDay: cur.is_day !== 0,
    },
    past72hRainMm,
    next48hRainMm,
    next48hRainProbPct,
    daily,
  };
}

const inFlightWeatherRequests = new Map<string, Promise<OutdoorWeatherData | null>>();

export async function fetchOutdoorWeather(lat: number, lng: number): Promise<OutdoorWeatherData | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = clientWeatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const existing = inFlightWeatherRequests.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const token = typeof localStorage !== 'undefined' ? localStorage.getItem('verdant_auth_token') : null;
      const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      let res = await fetch(`/api/weather?lat=${encodeURIComponent(lat.toFixed(4))}&lng=${encodeURIComponent(lng.toFixed(4))}`, {
        headers: authHeaders,
      });
      if (!res.ok) {
        // Fallback to direct Open-Meteo call if local proxy isn't reachable
        const params = new URLSearchParams({
          latitude: lat.toFixed(4),
          longitude: lng.toFixed(4),
          current: 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m,uv_index,is_day',
          daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,uv_index_max,wind_speed_10m_max,et0_fao_evapotranspiration',
          past_days: '3',
          forecast_days: '7',
          timezone: 'auto'
        });
        res = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`);
      }
      if (!res.ok) return null;
      const raw = await res.json();
      const parsed = parseOpenMeteoResponse(raw);
      clientWeatherCache.set(key, { data: parsed, expiresAt: Date.now() + 25 * 60 * 1000 });
      return parsed;
    } catch {
      return null;
    } finally {
      inFlightWeatherRequests.delete(key);
    }
  })();

  inFlightWeatherRequests.set(key, promise);
  return promise;
}

export function computeAdaptiveWateringPlan(
  plant: Plant,
  weather: OutdoorWeatherData,
  baseDaysDueOverride?: number
): AdaptiveWateringPlan {
  const isTree = isPlantTree(plant);
  const baseIntervalDays = plant.wateringInterval || (isTree ? 10 : 7);

  let baseDaysDue = baseDaysDueOverride;
  if (baseDaysDue === undefined) {
    if (!plant.lastWatered) {
      baseDaysDue = 0;
    } else {
      const lastDate = new Date(plant.lastWatered).getTime();
      baseDaysDue = Math.ceil((lastDate + baseIntervalDays * 86400000 - Date.now()) / 86400000);
    }
  }

  const today = weather.daily.find(d => d.isToday) || weather.daily.find(d => !d.isPast) || weather.daily[0];
  const todayMaxC = today?.tempMaxC ?? weather.current.tempC;
  const todayMinC = today?.tempMinC ?? weather.current.tempC;
  const todayUvMax = Math.max(today?.uvIndexMax ?? 0, weather.current.uvIndex);
  const todayEt0 = today?.et0Mm ?? 0;
  const uvRiskLevel = getUvRiskLevel(todayUvMax);

  const { past72hRainMm, next48hRainMm, next48hRainProbPct } = weather;
  const isFullSun = plant.sunExposure === 'FULL_SUN';

  let status: WateringAdaptationStatus = 'NORMAL';
  let adjustmentDays = 0;
  let headline = 'On Schedule';
  let reason = `Current outdoor weather (${Math.round(weather.current.tempC)}°C, UV ${todayUvMax.toFixed(1)}) matches standard watering cadence.`;
  let reasonKey = 'reason_normal';
  let reasonParams: Record<string, string> = {
    temp: String(Math.round(weather.current.tempC)),
    uv: todayUvMax.toFixed(1),
  };
  let arboristTip = isTree
    ? 'Apply slow, deep irrigation around the canopy drip line rather than directly against the trunk.'
    : 'Water at the root zone early in the morning to minimize evaporation.';
  let arboristTipKey = isTree ? 'tip_normal_tree' : 'tip_normal_plant';

  // 1. Frost / Freeze Hold
  if (weather.current.tempC <= 2 || todayMinC <= 1) {
    status = 'FROST_HOLD';
    adjustmentDays = isTree ? 5 : 3;
    headline = 'Frost Hold — Pause Watering';
    reason = `Low temperatures (${Math.round(todayMinC)}°C) detected. Pausing irrigation prevents root-zone freezing and bark cracking.`;
    reasonKey = 'reason_frost';
    reasonParams = { temp: String(Math.round(todayMinC)) };
    arboristTip = isTree
      ? 'Maintain a 5–8 cm organic mulch ring over the root flare to insulate woody roots during cold snaps.'
      : 'Move container specimens to shelter or cover with frost cloth overnight.';
    arboristTipKey = isTree ? 'tip_frost_tree' : 'tip_frost_plant';
  }
  // 2. Heavy Recent or Imminent Rain -> Skip Watering
  else if (past72hRainMm >= 15 || (next48hRainMm >= 12 && next48hRainProbPct >= 55) || weather.current.rainMm >= 3) {
    status = 'SKIP_RAIN';
    adjustmentDays = isTree ? 5 : 3;
    headline = `Skip Watering (+${adjustmentDays}d Rain Delay)`;
    if (past72hRainMm >= 15) {
      reason = `${past72hRainMm} mm of rain fell over the past 72 hours, deeply saturating the soil profile.`;
      reasonKey = 'reason_rain_past';
      reasonParams = { mm: String(past72hRainMm) };
    } else {
      reason = `${next48hRainMm} mm of rain forecast in the next 48 hours (${next48hRainProbPct}% chance).`;
      reasonKey = 'reason_rain_forecast';
      reasonParams = { mm: String(next48hRainMm), prob: String(next48hRainProbPct) };
    }
    arboristTip = isTree
      ? 'Natural rainfall deeply recharges tree root zones; let topsoil drain to maintain oxygen around feeder roots.'
      : 'Ensure outdoor drainage holes and garden beds are clear to prevent waterlogging.';
    arboristTipKey = isTree ? 'tip_skip_rain_tree' : 'tip_skip_rain_plant';
  }
  // 3. Moderate Rain -> Delay Watering
  else if (past72hRainMm >= 6 || (next48hRainMm >= 5 && next48hRainProbPct >= 50)) {
    status = 'DELAY_RAIN';
    adjustmentDays = isTree ? 3 : 2;
    headline = `Rain Delay (+${adjustmentDays}d)`;
    if (past72hRainMm >= 6) {
      reason = `Recent rainfall (${past72hRainMm} mm in 72h) reduced immediate irrigation demand.`;
      reasonKey = 'reason_rain_mod_past';
      reasonParams = { mm: String(past72hRainMm) };
    } else {
      reason = `Moderate precipitation (${next48hRainMm} mm, ${next48hRainProbPct}% chance) expected within 48 hours.`;
      reasonKey = 'reason_rain_mod_forecast';
      reasonParams = { mm: String(next48hRainMm), prob: String(next48hRainProbPct) };
    }
    arboristTip = isTree
      ? 'Check soil moisture 10–15 cm deep at the drip line before resuming supplemental watering.'
      : 'Check top 5 cm of soil after showers pass before watering.';
    arboristTipKey = isTree ? 'tip_delay_rain_tree' : 'tip_delay_rain_plant';
  }
  // 4. Heatwave / Very High UV / High Evapotranspiration -> Water Sooner
  else if (todayMaxC >= 32 || (todayUvMax >= 8 && todayEt0 >= 5) || (todayMaxC >= 29 && isFullSun && past72hRainMm < 2 && next48hRainMm < 2)) {
    status = 'INCREASE_WATER';
    adjustmentDays = -Math.max(1, Math.round(baseIntervalDays * (isTree ? 0.25 : 0.35)));
    headline = `Heat & UV Boost (${adjustmentDays}d Sooner)`;
    reason = `High heat (${Math.round(todayMaxC)}°C), ${uvRiskLevel.toLowerCase()} UV (${todayUvMax.toFixed(1)}), and ET₀ ${todayEt0.toFixed(1)} mm/day accelerate transpiration with dry skies ahead.`;
    reasonKey = 'reason_heat_uv';
    reasonParams = { temp: String(Math.round(todayMaxC)), uv: todayUvMax.toFixed(1), et0: todayEt0.toFixed(1) };
    arboristTip = isTree
      ? 'Deep-soak the canopy drip line at dawn (5–7 AM) so roots absorb water before peak midday UV stress.'
      : 'Water thoroughly in early morning; avoid wetting foliage during peak UV hours.';
    arboristTipKey = isTree ? 'tip_heat_tree' : 'tip_heat_plant';
  }

  const adjustedIntervalDays = Math.max(1, baseIntervalDays + adjustmentDays);

  // If significant natural rainfall occurred recently (past 72h) or is falling right now,
  // treat the most recent rainy day as a natural watering event so outdoor trees aren't marked overdue.
  let adjustedDaysDue = baseDaysDue + adjustmentDays;
  const recentRainDay = [...weather.daily]
    .filter(d => (d.isPast || d.isToday) && d.precipitationMm >= 5)
    .sort((a, b) => b.date.localeCompare(a.date))[0];

  if (status === 'SKIP_RAIN' || status === 'DELAY_RAIN') {
    if (weather.current.rainMm >= 3) {
      // Actively raining right now — reset countdown to full adapted interval
      adjustedDaysDue = adjustedIntervalDays;
    } else if (recentRainDay && past72hRainMm >= 6) {
      const rainMs = new Date(`${recentRainDay.date}T12:00:00`).getTime();
      const manualMs = plant.lastWatered ? new Date(plant.lastWatered).getTime() : 0;
      const effectiveLastWaterMs = Math.max(rainMs, manualMs);
      const daysFromRain = Math.ceil((effectiveLastWaterMs + adjustedIntervalDays * 86400000 - Date.now()) / 86400000);
      adjustedDaysDue = Math.max(1, daysFromRain);
    } else {
      // Rain is imminent in the next 48h — postpone from today rather than showing overdue
      adjustedDaysDue = Math.max(adjustmentDays, adjustedDaysDue);
    }
  } else if (status === 'FROST_HOLD') {
    adjustedDaysDue = Math.max(adjustmentDays, adjustedDaysDue);
  }

  return {
    status,
    baseIntervalDays,
    adjustedIntervalDays,
    adjustmentDays,
    baseDaysDue,
    adjustedDaysDue,
    headline,
    reason,
    reasonKey,
    reasonParams,
    arboristTip,
    arboristTipKey,
    past72hRainMm,
    next48hRainMm,
    next48hRainProbPct,
    uvRiskLevel,
  };
}
