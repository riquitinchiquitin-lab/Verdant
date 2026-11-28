import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  Sun,
  Cloud,
  CloudRain,
  CloudSun,
  CloudFog,
  CloudSnow,
  CloudLightning,
  Droplets,
  Wind,
  Thermometer,
  Trees,
  MapPin,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Snowflake,
  Sparkles,
} from 'lucide-react';
import { House, Plant } from '../types';
import {
  OutdoorWeatherData,
  fetchOutdoorWeather,
  computeAdaptiveWateringPlan,
  describeWeatherCode,
  getUvRiskLevel,
} from '../services/weatherService';
import { isPlantTree } from '../utils/botanicalCategory';
import { useLanguage } from '../context/LanguageContext';

interface OutdoorWeatherPanelProps {
  plant: Plant;
  house?: House | null;
  externalWeather?: OutdoorWeatherData | null;
  onWeatherLoaded?: (data: OutdoorWeatherData) => void;
  onUpdateHouseCoords?: (houseId: string, lat: number, lng: number) => Promise<void> | void;
}

const WeatherIcon: React.FC<{ code: number; className?: string }> = ({ code, className = 'w-5 h-5' }) => {
  const { kind } = describeWeatherCode(code);
  switch (kind) {
    case 'clear':
      return <Sun className={`${className} text-amber-500`} />;
    case 'partly':
      return <CloudSun className={`${className} text-amber-400`} />;
    case 'cloudy':
      return <Cloud className={`${className} text-slate-400`} />;
    case 'fog':
      return <CloudFog className={`${className} text-slate-400`} />;
    case 'drizzle':
    case 'rain':
      return <CloudRain className={`${className} text-sky-500`} />;
    case 'snow':
      return <CloudSnow className={`${className} text-cyan-400`} />;
    case 'storm':
      return <CloudLightning className={`${className} text-indigo-500`} />;
  }
};

export const OutdoorWeatherPanel: React.FC<OutdoorWeatherPanelProps> = ({
  plant,
  house,
  externalWeather,
  onWeatherLoaded,
  onUpdateHouseCoords,
}) => {
  const { lv } = useLanguage();
  const isTree = isPlantTree(plant);
  const locationName = lv(plant.room as any) || 'Outdoors';

  const [weather, setWeather] = useState<OutdoorWeatherData | null>(externalWeather || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackCoords, setFallbackCoords] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (externalWeather) setWeather(externalWeather);
  }, [externalWeather]);

  const activeLat = house?.latitude ?? fallbackCoords?.lat ?? null;
  const activeLng = house?.longitude ?? fallbackCoords?.lng ?? null;

  const loadWeather = useCallback(async (lat: number, lng: number) => {
    setLoading(true);
    setError(null);
    const data = await fetchOutdoorWeather(lat, lng);
    if (data) {
      setWeather(data);
      onWeatherLoaded?.(data);
    } else {
      setError('Unable to reach weather telemetry service.');
    }
    setLoading(false);
  }, [onWeatherLoaded]);

  useEffect(() => {
    if (activeLat != null && activeLng != null) {
      loadWeather(activeLat, activeLng);
    }
  }, [activeLat, activeLng, loadWeather]);

  const handleDetectGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Browser geolocation is unavailable. Add coordinates to your Property in Locations.');
      return;
    }
    setLoading(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lng = Number(pos.coords.longitude.toFixed(4));
        setFallbackCoords({ lat, lng });
        if (house?.id && onUpdateHouseCoords) {
          try {
            await onUpdateHouseCoords(house.id, lat, lng);
          } catch {
            // Non-blocking if user lacks house edit rights
          }
        }
        await loadWeather(lat, lng);
      },
      () => {
        setLoading(false);
        setError('Location permission denied. Set latitude/longitude on the Property in Locations.');
      },
      { timeout: 8000 }
    );
  };

  const plan = useMemo(() => {
    if (!weather) return null;
    return computeAdaptiveWateringPlan(plant, weather);
  }, [plant, weather]);

  const forecastDays = useMemo(() => {
    if (!weather) return [];
    return weather.daily.filter(d => !d.isPast).slice(0, 5);
  }, [weather]);

  const sunExposureLabel = plant.sunExposure === 'FULL_SUN'
    ? 'Full Sun'
    : plant.sunExposure === 'PARTIAL_SHADE'
      ? 'Partial Shade'
      : plant.sunExposure === 'FULL_SHADE'
        ? 'Full Shade'
        : null;

  const statusStyles = {
    SKIP_RAIN: {
      container: 'bg-sky-500/12 border-sky-500/35 text-sky-900 dark:text-sky-100',
      badge: 'bg-sky-500/20 text-sky-700 dark:text-sky-300',
      icon: <CloudRain className="w-5 h-5 text-sky-500 shrink-0" />,
    },
    DELAY_RAIN: {
      container: 'bg-teal-500/12 border-teal-500/35 text-teal-900 dark:text-teal-100',
      badge: 'bg-teal-500/20 text-teal-700 dark:text-teal-300',
      icon: <Droplets className="w-5 h-5 text-teal-500 shrink-0" />,
    },
    FROST_HOLD: {
      container: 'bg-indigo-500/12 border-indigo-500/35 text-indigo-900 dark:text-indigo-100',
      badge: 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300',
      icon: <Snowflake className="w-5 h-5 text-indigo-500 shrink-0" />,
    },
    INCREASE_WATER: {
      container: 'bg-amber-500/12 border-amber-500/35 text-amber-900 dark:text-amber-100',
      badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
      icon: <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />,
    },
    NORMAL: {
      container: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-100',
      badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
      icon: <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />,
    },
  };

  return (
    <section className="bg-md-surface-container rounded-[26px] p-5 sm:p-6 border border-md-outline-variant/25 space-y-4 shadow-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <Trees className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-md-on-surface tracking-tight">
                Outdoor Environment & Adaptive Watering
              </h3>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                <MapPin className="w-3 h-3" />
                {locationName}
              </span>
              {sunExposureLabel && (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center gap-1">
                  <Sun className="w-3 h-3" />
                  {sunExposureLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-md-on-surface-variant">
              Live microclimate telemetry, UV index, precipitation forecast & {isTree ? 'arboricultural' : 'outdoor'} irrigation adaptation
            </p>
          </div>
        </div>

        {activeLat != null && activeLng != null && (
          <button
            type="button"
            onClick={() => loadWeather(activeLat, activeLng)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-md-surface-container-high text-md-on-surface hover:bg-md-surface-container-highest transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        )}
      </div>

      {/* Missing Coordinates State */}
      {activeLat == null || activeLng == null ? (
        <div className="p-4 rounded-2xl bg-md-surface-container-low border border-dashed border-md-outline-variant/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-bold text-md-on-surface">
              Property GPS coordinates needed for live outdoor weather
            </p>
            <p className="text-xs text-md-on-surface-variant">
              Detect your local coordinates to load real-time temperature, UV light, rainfall forecasts, and automatic watering adjustments.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDetectGps}
            disabled={loading}
            className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold bg-md-primary text-md-on-primary hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            <MapPin className="w-3.5 h-3.5" />
            {loading ? 'Locating...' : 'Detect Location'}
          </button>
        </div>
      ) : error ? (
        <div className="p-4 rounded-2xl bg-md-error-container/40 border border-md-error/30 text-xs text-md-on-error-container">
          {error}
        </div>
      ) : loading && !weather ? (
        <div className="p-6 rounded-2xl bg-md-surface-container-low text-center text-xs text-md-on-surface-variant animate-pulse">
          Loading live outdoor weather & precipitation forecast...
        </div>
      ) : weather && plan ? (
        <div className="space-y-4">
          {/* Live Telemetry Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {/* Temperature */}
            <div className="p-3.5 rounded-2xl bg-md-surface-container-low border border-md-outline-variant/20 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-md-on-surface-variant">
                <span className="flex items-center gap-1"><Thermometer className="w-3.5 h-3.5 text-rose-500" /> Temp</span>
                <WeatherIcon code={weather.current.weatherCode} className="w-4 h-4" />
              </div>
              <p className="text-lg font-black text-md-on-surface leading-tight">
                {Math.round(weather.current.tempC)}°C
              </p>
              <p className="text-[11px] text-md-on-surface-variant truncate">
                Feels {Math.round(weather.current.feelsLikeC)}°C · {describeWeatherCode(weather.current.weatherCode).label}
              </p>
            </div>

            {/* UV Light */}
            <div className="p-3.5 rounded-2xl bg-md-surface-container-low border border-md-outline-variant/20 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-md-on-surface-variant">
                <span className="flex items-center gap-1"><Sun className="w-3.5 h-3.5 text-amber-500" /> UV Index</span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  {getUvRiskLevel(weather.current.uvIndex)}
                </span>
              </div>
              <p className="text-lg font-black text-md-on-surface leading-tight">
                {weather.current.uvIndex.toFixed(1)}
              </p>
              <p className="text-[11px] text-md-on-surface-variant">
                Peak today: {(forecastDays[0]?.uvIndexMax ?? weather.current.uvIndex).toFixed(1)}
              </p>
            </div>

            {/* Precipitation */}
            <div className="p-3.5 rounded-2xl bg-md-surface-container-low border border-md-outline-variant/20 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-md-on-surface-variant">
                <span className="flex items-center gap-1"><CloudRain className="w-3.5 h-3.5 text-sky-500" /> Rain</span>
                <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400">
                  {weather.next48hRainProbPct}%
                </span>
              </div>
              <p className="text-lg font-black text-md-on-surface leading-tight">
                {weather.next48hRainMm} mm
              </p>
              <p className="text-[11px] text-md-on-surface-variant">
                Next 48h · {weather.past72hRainMm} mm past 72h
              </p>
            </div>

            {/* Humidity & Wind */}
            <div className="p-3.5 rounded-2xl bg-md-surface-container-low border border-md-outline-variant/20 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-md-on-surface-variant">
                <span className="flex items-center gap-1"><Wind className="w-3.5 h-3.5 text-teal-500" /> Air & Wind</span>
              </div>
              <p className="text-lg font-black text-md-on-surface leading-tight">
                {Math.round(weather.current.humidityPct)}% RH
              </p>
              <p className="text-[11px] text-md-on-surface-variant">
                Wind {Math.round(weather.current.windKmh)} km/h
              </p>
            </div>
          </div>

          {/* Adaptive Watering Schedule Banner */}
          <div className={`p-4 rounded-2xl border space-y-2 ${statusStyles[plan.status].container}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {statusStyles[plan.status].icon}
                <span className="text-sm font-bold tracking-tight">{plan.headline}</span>
              </div>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${statusStyles[plan.status].badge}`}>
                {plan.adjustmentDays === 0
                  ? `Every ${plan.baseIntervalDays}d`
                  : `Base ${plan.baseIntervalDays}d → Adapted ${plan.adjustedIntervalDays}d`}
              </span>
            </div>
            <p className="text-xs leading-relaxed opacity-90">{plan.reason}</p>
            <div className="pt-2 border-t border-current/10 flex items-start gap-1.5 text-[11px] opacity-85">
              <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{plan.arboristTip}</span>
            </div>
          </div>

          {/* 5-Day Forecast Strip */}
          {forecastDays.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-md-on-surface-variant px-1">
                5-Day Forecast & Precipitation Outlook
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {forecastDays.map((day) => {
                  const dayLabel = day.isToday
                    ? 'Today'
                    : new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
                  return (
                    <div
                      key={day.date}
                      className={`p-3 rounded-2xl border text-center space-y-1 ${
                        day.isToday
                          ? 'bg-md-primary-container/25 border-md-primary/30'
                          : 'bg-md-surface-container-low border-md-outline-variant/20'
                      }`}
                    >
                      <p className="text-[11px] font-bold text-md-on-surface">{dayLabel}</p>
                      <div className="flex justify-center py-0.5">
                        <WeatherIcon code={day.weatherCode} className="w-5 h-5" />
                      </div>
                      <p className="text-xs font-bold text-md-on-surface">
                        {Math.round(day.tempMaxC)}° <span className="text-md-on-surface-variant font-normal">/ {Math.round(day.tempMinC)}°</span>
                      </p>
                      <div className="flex items-center justify-center gap-2 text-[10px] text-md-on-surface-variant">
                        <span className="text-sky-600 dark:text-sky-400 font-semibold">
                          {day.precipitationMm.toFixed(1)}mm
                        </span>
                        <span>UV {day.uvIndexMax.toFixed(0)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
};
