/**
 * Open-Meteo weather integration for Horizon (free, keyless, no API key required).
 * Classifies conditions into indoor/outdoor guidance and best time of day.
 */

export type WeatherCondition =
  | "clear"
  | "partly_cloudy"
  | "cloudy"
  | "rain"
  | "storm"
  | "hot"
  | "cold"
  | "windy";

export type WeatherRecommendation = "indoor" | "outdoor" | "mixed";
export type BestTimeOfDay = "morning" | "afternoon" | "evening" | "anytime";

export type HorizonWeather = {
  tempC: number;
  feelsLikeC: number;
  highC: number;
  lowC: number;
  windKmh: number;
  precipChance: number;
  weatherCode: number;
  condition: WeatherCondition;
  recommendation: WeatherRecommendation;
  bestTimeOfDay: BestTimeOfDay;
  summaryEn: string;
  summaryAr: string;
  tipEn: string;
  tipAr: string;
  fetchedAt: string;
};

export type WeatherFetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function classifyWeather(input: {
  tempC: number;
  feelsLikeC: number;
  highC: number;
  lowC: number;
  windKmh: number;
  precipChance: number;
  weatherCode: number;
}): Omit<HorizonWeather, "tempC" | "feelsLikeC" | "highC" | "lowC" | "windKmh" | "precipChance" | "weatherCode" | "fetchedAt"> {
  const { tempC, highC, lowC, windKmh, precipChance, weatherCode } = input;
  const isStorm = weatherCode >= 95;
  const isRain = (weatherCode >= 51 && weatherCode <= 86) || precipChance >= 55;
  const isHot = highC >= 34 || tempC >= 34;
  const isCold = highC <= 11 || tempC <= 9;
  const isWindy = windKmh >= 38;

  let condition: WeatherCondition = "clear";
  if (isStorm) condition = "storm";
  else if (isRain) condition = "rain";
  else if (isHot) condition = "hot";
  else if (isCold) condition = "cold";
  else if (isWindy) condition = "windy";
  else if (weatherCode >= 45) condition = "cloudy";
  else if (weatherCode >= 1 && weatherCode <= 3) condition = "partly_cloudy";

  let recommendation: WeatherRecommendation = "outdoor";
  let bestTimeOfDay: BestTimeOfDay = "afternoon";
  let summaryEn = "Clear & pleasant";
  let summaryAr = "صافٍ ولطيف";
  let tipEn = "Great day for outdoor walks, cafes, and day trips.";
  let tipAr = "يوم رائع للمشي في الهواء الطلق والمقاهي والرحلات النهارية.";

  if (condition === "storm") {
    recommendation = "indoor";
    bestTimeOfDay = "anytime";
    summaryEn = "Stormy weather";
    summaryAr = "طقس عاصف";
    tipEn = "Stick to cozy indoor cafes, galleries, and covered venues today.";
    tipAr = "يفضّل اختيار الأماكن المغلقة الدافئة كالمقاهي والمعارض اليوم.";
  } else if (condition === "rain") {
    recommendation = "indoor";
    bestTimeOfDay = "anytime";
    summaryEn = "Rain expected";
    summaryAr = "فرصة للأمطار";
    tipEn = "Rainy skies ahead — indoor cultural spots, cafes, and warm food are your best bet.";
    tipAr = "الأجواء ماطرة — الأماكن الثقافية المغلقة والمقاهي الدافئة هي الأنسب اليوم.";
  } else if (condition === "hot") {
    recommendation = "indoor";
    bestTimeOfDay = "evening";
    summaryEn = "Hot day";
    summaryAr = "يوم حار";
    tipEn = "Midday heat is strong — enjoy indoor spots now and head outdoors after sunset.";
    tipAr = "الحرارة مرتفعة ظهراً — استمتع بالأماكن المكيفة نهاراً واخرج في المساء بعد الغروب.";
  } else if (condition === "cold") {
    recommendation = "indoor";
    bestTimeOfDay = "afternoon";
    summaryEn = "Chilly weather";
    summaryAr = "طقس بارد";
    tipEn = "Bundle up! Midday is warmest for a short stroll, then cozy up indoors.";
    tipAr = "ارتدِ ملابس دافئة! وقت الظهيرة هو الأدفأ لنزهة قصيرة، ثم استمتع بالأماكن المغلقة.";
  } else if (condition === "windy") {
    recommendation = "mixed";
    bestTimeOfDay = "afternoon";
    summaryEn = "Breezy & windy";
    summaryAr = "رياح نشطة";
    tipEn = "Windy outdoors — sheltered courtyards and indoor venues will feel more comfortable.";
    tipAr = "الرياح نشطة — الساحات المحمية والأماكن المغلقة ستكون أكثر راحة.";
  } else if (condition === "cloudy") {
    recommendation = "mixed";
    bestTimeOfDay = "afternoon";
    summaryEn = "Cloudy & mild";
    summaryAr = "غائم ومعتدل";
    tipEn = "Soft light and mild air — comfortable for both walking tours and cafes.";
    tipAr = "طقس معتدل ولطيف — مناسب للجولات السياحية والمقاهي على حد سواء.";
  } else if (condition === "partly_cloudy") {
    recommendation = lowC < 10 ? "mixed" : "outdoor";
    bestTimeOfDay = highC >= 29 ? "evening" : "afternoon";
    summaryEn = "Partly cloudy";
    summaryAr = "غائم جزئياً";
    tipEn = highC >= 29
      ? "Warm afternoon — morning and evening are the sweetest hours to be outside."
      : "Lovely weather for exploring neighborhoods, parks, and open-air spots.";
    tipAr = highC >= 29
      ? "الظهيرة دافئة — الصباح والمساء هما أفضل الأوقات للخروج."
      : "طقس جميل لاستكشاف الأحياء والحدائق والأماكن المفتوحة.";
  }

  return { condition, recommendation, bestTimeOfDay, summaryEn, summaryAr, tipEn, tipAr };
}

const weatherCache = new Map<string, { value: HorizonWeather; expiresAt: number }>();

export async function fetchHorizonWeather(
  lat: number,
  lng: number,
  options: { fetchImpl?: WeatherFetchLike; now?: () => Date; cacheTtlMs?: number } = {},
): Promise<HorizonWeather> {
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());
  const cacheTtlMs = options.cacheTtlMs ?? 30 * 60_000;
  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && now().getTime() < cached.expiresAt) {
    return cached.value;
  }

  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lng.toFixed(4),
    current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation",
    daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
    timezone: "auto",
    forecast_days: "1",
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetchImpl(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
        weather_code?: number[];
      };
    };

    const tempC = Math.round(data.current?.temperature_2m ?? 20);
    const feelsLikeC = Math.round(data.current?.apparent_temperature ?? tempC);
    const highC = Math.round(data.daily?.temperature_2m_max?.[0] ?? Math.max(tempC, 22));
    const lowC = Math.round(data.daily?.temperature_2m_min?.[0] ?? Math.min(tempC, 12));
    const windKmh = Math.round(data.current?.wind_speed_10m ?? 10);
    const precipChance = Math.round(data.daily?.precipitation_probability_max?.[0] ?? 0);
    const weatherCode = Math.round(data.current?.weather_code ?? data.daily?.weather_code?.[0] ?? 0);

    const classified = classifyWeather({ tempC, feelsLikeC, highC, lowC, windKmh, precipChance, weatherCode });
    const result: HorizonWeather = {
      tempC,
      feelsLikeC,
      highC,
      lowC,
      windKmh,
      precipChance,
      weatherCode,
      ...classified,
      fetchedAt: now().toISOString(),
    };
    weatherCache.set(cacheKey, { value: result, expiresAt: now().getTime() + cacheTtlMs });
    return result;
  } catch {
    // Graceful fallback if Open-Meteo is temporarily unreachable
    const fallback = classifyWeather({
      tempC: 20,
      feelsLikeC: 20,
      highC: 23,
      lowC: 13,
      windKmh: 12,
      precipChance: 10,
      weatherCode: 1,
    });
    return {
      tempC: 20,
      feelsLikeC: 20,
      highC: 23,
      lowC: 13,
      windKmh: 12,
      precipChance: 10,
      weatherCode: 1,
      ...fallback,
      fetchedAt: now().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function clearWeatherCache() {
  weatherCache.clear();
}
