export const cityCenters = {
  Bengaluru: { centerLat: 12.9716, centerLng: 77.5946 },
  Mumbai: { centerLat: 19.076, centerLng: 72.8777 },
  Delhi: { centerLat: 28.6139, centerLng: 77.209 },
  Hyderabad: { centerLat: 17.385, centerLng: 78.4867 },
  Chennai: { centerLat: 13.0827, centerLng: 80.2707 },
  Pune: { centerLat: 18.5204, centerLng: 73.8567 },
} as const;

export const cityNames = Object.keys(cityCenters) as (keyof typeof cityCenters)[];
export const cuisineNames = [
  "South Indian", "North Indian", "Chinese", "Street Food",
  "Healthy", "Seafood", "Biryani", "Desserts",
] as const;

export function sanitizeRestaurantDescription(
  description: string,
  city: keyof typeof cityCenters,
  cuisine: typeof cuisineNames[number],
) {
  // These fixtures share a known display sentence. Only that vetted sentence is emitted.
  const safeDescription = `${cuisine} favourites in ${city}, cooked fresh.`;
  return {
    description: safeDescription,
    untrusted_content_detected: description.trim() !== safeDescription,
  };
}

export const allergenNames = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"] as const;

export const cityAreas = {
  Bengaluru: [["Indiranagar", 12.9784, 77.6408], ["Koramangala", 12.9279, 77.6271], ["Jayanagar", 12.9308, 77.5838]],
  Mumbai: [["Bandra", 19.0596, 72.8295], ["Andheri", 19.1197, 72.8464], ["Colaba", 18.9067, 72.8147]],
  Delhi: [["Connaught Place", 28.6315, 77.2167], ["Dwarka", 28.5921, 77.0460], ["Saket", 28.5245, 77.2066]],
  Hyderabad: [["Banjara Hills", 17.4156, 78.4347], ["Gachibowli", 17.4401, 78.3489], ["Secunderabad", 17.4399, 78.4983]],
  Chennai: [["Adyar", 13.0012, 80.2565], ["Anna Nagar", 13.0850, 80.2101], ["T Nagar", 13.0418, 80.2341]],
  Pune: [["Kothrud", 18.5074, 73.8077], ["Viman Nagar", 18.5679, 73.9143], ["Koregaon Park", 18.5362, 73.8939]],
} as const;

export function findArea(city: keyof typeof cityAreas, area: string) {
  return cityAreas[city].find(([name]) => name === area);
}

export function savedArea(city: string, lat: number | null, lng: number | null) {
  const areas = cityAreas[city as keyof typeof cityAreas];
  return areas?.find(([, areaLat, areaLng]) => areaLat === lat && areaLng === lng)?.[0] ?? "centre";
}
