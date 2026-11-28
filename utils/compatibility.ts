import { House, Plant, SoilType } from '../types';

export interface CompatibilityReport {
  overall: 'COMPATIBLE' | 'CONDITIONAL' | 'INCOMPATIBLE' | 'UNKNOWN';
  climateStatus: 'OUTDOOR_COMPATIBLE' | 'OVERWINTER_INDOORS' | 'INDOOR_ONLY' | 'UNKNOWN';
  climateTitle: string;
  climateDetail: string;
  soilStatus: 'IDEAL' | 'AMEND_NEEDED' | 'CONTAINER_RECOMMENDED' | 'UNKNOWN';
  soilTitle: string;
  soilDetail: string;
}

export const SOIL_LABELS: Record<SoilType, string> = {
  LOAM: 'Loam (Balanced)',
  CLAY: 'Clay (Heavy / Moisture-Retentive)',
  SANDY: 'Sandy (Fast-Draining)',
  SILT: 'Silt (Fertile / Fine)',
  PEATY: 'Peaty (Acidic / Organic)',
  CHALKY: 'Chalky (Alkaline / Stony)',
  POTTING_MIX: 'Potting Mix / Container',
};

type TranslateFn = (key: string, params?: Record<string, string>) => string;

export const getLocalizedSoilLabel = (soilType: SoilType, t?: TranslateFn): string => {
  if (t) {
    const key = `soil_${soilType}`;
    const translated = t(key);
    if (translated && translated !== key) return translated;
  }
  return SOIL_LABELS[soilType] || soilType;
};

const parseZoneNum = (z?: string | null): number | null => {
  if (!z) return null;
  const match = String(z).trim().match(/(\d+)\s*([ab])?/i);
  if (!match) return null;
  const base = parseInt(match[1], 10);
  if (isNaN(base)) return null;
  const sub = match[2]?.toLowerCase() === 'b' ? 0.5 : 0;
  return base + sub;
};

export const checkPlantCompatibility = (
  plant: Plant,
  house?: House | null,
  t?: TranslateFn
): CompatibilityReport => {
  const tr = (key: string, fallback: string, params?: Record<string, string>) => {
    if (t) return t(key, params);
    let out = fallback;
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), v);
      });
    }
    return out;
  };

  if (!house) {
    return {
      overall: 'UNKNOWN',
      climateStatus: 'UNKNOWN',
      climateTitle: tr('compat_no_house_title', 'No Property Selected'),
      climateDetail: tr('compat_no_house_detail', 'Select or configure a House with an address to check local hardiness zone compatibility.'),
      soilStatus: 'UNKNOWN',
      soilTitle: tr('compat_no_soil_title', 'No Soil Profile'),
      soilDetail: tr('compat_no_soil_detail', 'Configure a local soil type on your House to check ground and container compatibility.'),
    };
  }

  // 1. CLIMATE / HARDINESS ZONE CHECK
  let climateStatus: CompatibilityReport['climateStatus'] = 'UNKNOWN';
  let climateTitle = tr('compat_zone_unavail_title', 'Zone Data Unavailable');
  let climateDetail = tr('compat_zone_unavail_detail', 'Add an address to this House to auto-detect its USDA Hardiness Zone.');

  const houseZone = house.hardinessZoneNum ?? parseZoneNum(house.hardinessZone);
  const plantMinZone = parseZoneNum(plant.hardinessZoneMin);
  const plantMaxZone = parseZoneNum(plant.hardinessZoneMax);

  if (houseZone !== null) {
    const zoneStr = String(house.hardinessZone || houseZone);
    if (plantMinZone !== null) {
      const effectiveMax = plantMaxZone ?? 13.5;
      if (houseZone >= plantMinZone && houseZone <= effectiveMax) {
        climateStatus = 'OUTDOOR_COMPATIBLE';
        climateTitle = tr('compat_zone_ok_title', 'Compatible with Zone {zone}', { zone: zoneStr });
        climateDetail = tr(
          'compat_zone_ok_detail',
          "Your area falls within this specimen's hardiness range (Zones {min}–{max}). Suitable for outdoor planting.",
          { min: String(plant.hardinessZoneMin), max: String(plant.hardinessZoneMax || '13') }
        );
      } else if (houseZone >= plantMinZone - 1.5 && houseZone < plantMinZone) {
        climateStatus = 'OVERWINTER_INDOORS';
        climateTitle = tr('compat_zone_border_title', 'Borderline for Zone {zone}', { zone: zoneStr });
        climateDetail = tr(
          'compat_zone_border_detail',
          'Winters are slightly colder than its hardy minimum (Zone {min}). Grow in a movable container or provide winter frost protection.',
          { min: String(plant.hardinessZoneMin) }
        );
      } else if (houseZone < plantMinZone - 1.5) {
        climateStatus = 'INDOOR_ONLY';
        climateTitle = tr('compat_zone_cold_title', 'Too Cold Outdoors (Zone {zone})', { zone: zoneStr });
        climateDetail = tr(
          'compat_zone_cold_detail',
          'Hardy down to Zone {min}. Keep indoors or in a heated greenhouse during winter.',
          { min: String(plant.hardinessZoneMin) }
        );
      } else {
        climateStatus = 'OVERWINTER_INDOORS';
        climateTitle = tr('compat_zone_warm_title', 'Warmer Climate (Zone {zone})', { zone: zoneStr });
        climateDetail = tr(
          'compat_zone_warm_detail',
          'Your area is warmer than its typical range (up to Zone {max}). Provide afternoon shade and extra summer hydration.',
          { max: String(plant.hardinessZoneMax) }
        );
      }
    } else if (typeof plant.minTemp === 'number' && typeof house.minWinterTempC === 'number') {
      if (house.minWinterTempC >= plant.minTemp) {
        climateStatus = 'OUTDOOR_COMPATIBLE';
        climateTitle = tr('compat_zone_ok_title', 'Compatible with Zone {zone}', { zone: zoneStr });
        climateDetail = tr(
          'compat_temp_ok_detail',
          "Average winter lows ({low}°C) stay above this specimen's minimum tolerance ({min}°C).",
          { low: String(house.minWinterTempC), min: String(plant.minTemp) }
        );
      } else {
        climateStatus = 'INDOOR_ONLY';
        climateTitle = tr('compat_temp_cold_title', 'Indoor / Frost-Protected Required');
        climateDetail = tr(
          'compat_temp_cold_detail',
          "Local winter lows ({low}°C) drop below this specimen's minimum ({min}°C).",
          { low: String(house.minWinterTempC), min: String(plant.minTemp) }
        );
      }
    } else {
      climateTitle = tr('compat_house_zone_title', 'House Zone: {zone}', { zone: zoneStr });
      climateDetail = tr(
        'compat_house_zone_detail',
        'This specimen does not have USDA hardiness bounds recorded yet; compare against its minimum temperature in Tech Specs.'
      );
    }
  }

  // 2. SOIL COMPATIBILITY CHECK
  let soilStatus: CompatibilityReport['soilStatus'] = 'UNKNOWN';
  let soilTitle = tr('compat_soil_unconf_title', 'Soil Type Not Configured');
  let soilDetail = tr('compat_soil_unconf_detail', 'Set your House soil type in Management → Houses to check ground & amendment compatibility.');

  if (house.soilType) {
    const soilText = (plant.soilComposition || [])
      .map(s => (s.component?.en || '').toLowerCase())
      .join(' ');
    const prefersFastDrainage =
      Boolean(plant.droughtTolerant) ||
      soilText.includes('perlite') ||
      soilText.includes('pumice') ||
      soilText.includes('sand') ||
      soilText.includes('bark') ||
      (plant.groundHumidityScale !== null && plant.groundHumidityScale !== undefined && plant.groundHumidityScale <= 4);

    const prefersAcidic = typeof plant.maxPh === 'number' && plant.maxPh < 6.5;
    const prefersAlkaline = typeof plant.minPh === 'number' && plant.minPh > 7.2;

    switch (house.soilType) {
      case 'POTTING_MIX':
        soilStatus = 'IDEAL';
        soilTitle = tr('compat_soil_potting_title', 'Container / Potting Mix Ready');
        soilDetail = tr('compat_soil_potting_detail', 'Container culture lets you match the exact Soil Recipe ratios and pH.');
        break;
      case 'LOAM':
        if (prefersAcidic) {
          soilStatus = 'AMEND_NEEDED';
          soilTitle = tr('compat_soil_loam_acid_title', 'Loam (Needs Acidifying Amendment)');
          soilDetail = tr(
            'compat_soil_loam_acid_detail',
            'Loam has great structure, but this specimen prefers acidic pH ({min}–{max}). Amend with pine bark or peat.',
            { min: String(plant.minPh ?? '?'), max: String(plant.maxPh) }
          );
        } else {
          soilStatus = 'IDEAL';
          soilTitle = tr('compat_soil_loam_ok_title', 'Ideal Loam Soil');
          soilDetail = tr('compat_soil_loam_ok_detail', 'Balanced drainage and nutrient retention suit this specimen well.');
        }
        break;
      case 'CLAY':
        if (prefersFastDrainage) {
          soilStatus = 'CONTAINER_RECOMMENDED';
          soilTitle = tr('compat_soil_clay_dense_title', 'Clay Too Dense — Amend or Use Raised Bed');
          soilDetail = tr('compat_soil_clay_dense_detail', 'Heavy clay holds water and risks root rot for fast-draining species. Mix in 35%+ grit/perlite/compost or plant in a raised bed.');
        } else {
          soilStatus = 'AMEND_NEEDED';
          soilTitle = tr('compat_soil_clay_amend_title', 'Heavy Clay (Organic Amendment Advised)');
          soilDetail = tr('compat_soil_clay_amend_detail', 'Incorporate coarse compost and pine bark to improve aeration and drainage.');
        }
        break;
      case 'SANDY':
        if (prefersFastDrainage) {
          soilStatus = 'IDEAL';
          soilTitle = tr('compat_soil_sandy_ok_title', 'Great Match for Sandy Soil');
          soilDetail = tr('compat_soil_sandy_ok_detail', 'Fast drainage in sandy soil prevents root rot for this specimen.');
        } else {
          soilStatus = 'AMEND_NEEDED';
          soilTitle = tr('compat_soil_sandy_amend_title', 'Sandy Soil (Retains Little Moisture)');
          soilDetail = tr('compat_soil_sandy_amend_detail', 'Amend with compost, coco coir, or aged manure to boost water and nutrient retention.');
        }
        break;
      case 'PEATY':
        if (prefersAlkaline) {
          soilStatus = 'AMEND_NEEDED';
          soilTitle = tr('compat_soil_peat_alk_title', 'Peaty Soil Too Acidic');
          soilDetail = tr(
            'compat_soil_peat_alk_detail',
            'This specimen prefers neutral-to-alkaline soil (pH {min}+). Add garden lime and mineral grit.',
            { min: String(plant.minPh) }
          );
        } else {
          soilStatus = 'IDEAL';
          soilTitle = tr('compat_soil_peat_ok_title', 'Rich, Acidic Peaty Soil');
          soilDetail = tr('compat_soil_peat_ok_detail', 'High organic matter and acidity suit moisture-loving or acidophilic species.');
        }
        break;
      case 'CHALKY':
        if (prefersAcidic) {
          soilStatus = 'CONTAINER_RECOMMENDED';
          soilTitle = tr('compat_soil_chalk_acid_title', 'Chalky Soil Too Alkaline');
          soilDetail = tr(
            'compat_soil_chalk_acid_detail',
            'Alkaline chalky soil can cause chlorosis (target pH {min}–{max}). Grow in containers or ericaceous beds.',
            { min: String(plant.minPh ?? '?'), max: String(plant.maxPh) }
          );
        } else {
          soilStatus = 'AMEND_NEEDED';
          soilTitle = tr('compat_soil_chalk_amend_title', 'Chalky / Alkaline Soil');
          soilDetail = tr('compat_soil_chalk_amend_detail', 'Add generous organic compost to buffer alkalinity and improve moisture holding.');
        }
        break;
      case 'SILT':
        if (prefersFastDrainage) {
          soilStatus = 'AMEND_NEEDED';
          soilTitle = tr('compat_soil_silt_drain_title', 'Silty Soil (Improve Drainage)');
          soilDetail = tr('compat_soil_silt_drain_detail', 'Silt can compact over time. Mix in coarse sand, pumice, and compost for better root aeration.');
        } else {
          soilStatus = 'IDEAL';
          soilTitle = tr('compat_soil_silt_ok_title', 'Fertile Silty Soil');
          soilDetail = tr('compat_soil_silt_ok_detail', 'Good moisture and fertility for most non-arid plants and trees.');
        }
        break;
    }
  }

  // 3. OVERALL VERDICT
  let overall: CompatibilityReport['overall'] = 'UNKNOWN';
  if (climateStatus === 'OUTDOOR_COMPATIBLE' && (soilStatus === 'IDEAL' || soilStatus === 'UNKNOWN')) {
    overall = 'COMPATIBLE';
  } else if (climateStatus === 'INDOOR_ONLY') {
    overall = soilStatus === 'IDEAL' || house.soilType === 'POTTING_MIX' ? 'CONDITIONAL' : 'INCOMPATIBLE';
  } else if (climateStatus !== 'UNKNOWN' || soilStatus !== 'UNKNOWN') {
    overall = 'CONDITIONAL';
  }

  return {
    overall,
    climateStatus,
    climateTitle,
    climateDetail,
    soilStatus,
    soilTitle,
    soilDetail,
  };
};
