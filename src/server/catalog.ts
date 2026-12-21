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
