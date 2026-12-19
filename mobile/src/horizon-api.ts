import { request } from "./api";
import type {
  GeocodeHit,
  HorizonEditionResponse,
  HorizonScope,
  PlaceCategory,
  PlacesSearchResponse,
  PlacesSortMode,
  SmartPlanResult,
} from "./horizon-model";

export const horizonApi = {
  edition: (params: { city?: string; lat?: number; lng?: number; personalise?: boolean }) => {
    const qs = new URLSearchParams();
    if (params.city) qs.set("city", params.city);
    if (typeof params.lat === "number" && typeof params.lng === "number") {
      qs.set("lat", String(params.lat));
      qs.set("lng", String(params.lng));
    }
    if (params.personalise) qs.set("personalise", "1");
    return request<HorizonEditionResponse>("/horizon/edition?" + qs.toString());
  },

  smartPlan: (body: {
    city?: string;
    lat?: number;
    lng?: number;
    budget?: number | null;
    scope?: HorizonScope | "all";
    preferIndoor?: boolean;
    personalise?: boolean;
  }) =>
    request<SmartPlanResult>("/horizon/plan", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  saveItem: (cityKey: string, editionDate: string, itemId: string) =>
    request<{ saved: unknown }>("/horizon/save", {
      method: "POST",
      body: JSON.stringify({ cityKey, editionDate, itemId }),
    }),

  unsaveItem: (itemId: string) =>
    request<{ removed: boolean }>("/horizon/save/" + encodeURIComponent(itemId), {
      method: "DELETE",
    }),

  searchPlaces: (params: {
    lat?: number;
    lng?: number;
    q?: string;
    area?: string;
    category?: PlaceCategory;
    sort?: PlacesSortMode;
    radius?: number;
    lang?: "en" | "ar";
  }) => {
    const qs = new URLSearchParams();
    if (typeof params.lat === "number" && typeof params.lng === "number") {
      qs.set("lat", String(params.lat));
      qs.set("lng", String(params.lng));
    }
    if (params.q?.trim()) qs.set("q", params.q.trim());
    if (params.area?.trim()) qs.set("area", params.area.trim());
    if (params.category) qs.set("category", params.category);
    if (params.sort) qs.set("sort", params.sort);
    if (params.radius) qs.set("radius", String(params.radius));
    if (params.lang) qs.set("lang", params.lang);
    return request<PlacesSearchResponse>("/places/search?" + qs.toString());
  },

  geocode: (q: string, lang: "en" | "ar" = "en") =>
    request<{ results: GeocodeHit[] }>("/places/geocode?q=" + encodeURIComponent(q) + "&lang=" + lang),
};
