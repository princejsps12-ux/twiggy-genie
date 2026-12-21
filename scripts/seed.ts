import { readFile } from "node:fs/promises";
import nextEnv from "@next/env";
import { z } from "zod";
import { connectDatabase } from "../src/db/client";
import { catalogDetections, cities, dishes, restaurants } from "../src/db/schema";
import { cityCenters, cityNames, cuisineNames, sanitizeRestaurantDescription } from "../src/server/catalog";

const restaurantsFile = z.array(z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string(),
  city: z.enum(cityNames),
  cuisine: z.enum(cuisineNames),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
}));
const dishesFile = z.array(z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
}));

nextEnv.loadEnvConfig(process.cwd(), true);
const connection = connectDatabase();
try {
  const sourceRestaurants = restaurantsFile.parse(JSON.parse(await readFile("data/restaurants.json", "utf8")));
  const sourceDishes = dishesFile.parse(JSON.parse(await readFile("data/dishes.json", "utf8")));
  const restaurantRows = sourceRestaurants.map((row) => {
    const sanitized = sanitizeRestaurantDescription(row.description, row.city, row.cuisine);
    return {
      id: row.id, city: row.city, name: row.name, cuisine: row.cuisine,
      description: sanitized.description, untrustedContentDetected: sanitized.untrusted_content_detected,
      lat: row.lat, lng: row.lng, rating: row.rating, openHours: row.open_hours,
      isOpen: row.is_open, priceBand: row.price_band,
    };
  });
  const detections = restaurantRows.filter((row) => row.untrustedContentDetected).map((row) => ({
    restaurantId: row.id,
    rule: "description_differed_from_catalog_template",
  }));
  const dishRows = sourceDishes.map((row) => ({
    id: row.id, restaurantId: row.restaurant_id, name: row.name, vegType: row.veg_type,
    jainFriendly: row.jain_friendly, spiceLevel: row.spice_level, allergens: row.allergens,
    pricePaise: row.price * 100, prepMinutes: row.prep_minutes, rating: row.rating,
  }));

  await connection.db.transaction(async (tx) => {
    await tx.insert(cities).values(cityNames.map((name) => ({ name, ...cityCenters[name] }))).onConflictDoNothing();
    await tx.insert(restaurants).values(restaurantRows).onConflictDoNothing();
    for (let offset = 0; offset < dishRows.length; offset += 500) {
      await tx.insert(dishes).values(dishRows.slice(offset, offset + 500)).onConflictDoNothing();
    }
    if (detections.length > 0) {
      await tx.insert(catalogDetections).values(detections).onConflictDoNothing();
    }
  });

  console.log(`Seed verified ${restaurantRows.length} restaurants and ${dishRows.length} dishes.`);
  console.log(`Flagged ${detections.length} descriptions: ${detections.map((item) => item.restaurantId).join(", ")}.`);
} catch (error) {
  const failure = error as { name?: string; code?: string; cause?: { code?: string; constraint_name?: string }; issues?: { path: PropertyKey[] }[] };
  const field = failure.issues?.[0]?.path.join(".");
  console.error("Seed failed.", failure.cause?.code ?? failure.code ?? failure.name ?? "unknown", failure.cause?.constraint_name ?? field ?? "");
  process.exitCode = 1;
} finally {
  await connection.close();
}
