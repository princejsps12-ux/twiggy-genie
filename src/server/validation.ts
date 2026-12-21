import { z } from "zod";
import { cityNames } from "./catalog";

export const diets = ["veg", "nonveg", "jain", "eggetarian"] as const;
export const citySchema = z.enum(cityNames);
export const emailSchema = z.email().max(254).trim().toLowerCase();
export const credentialSchema = z.object({
  email: emailSchema,
  password: z.string().min(10).max(128),
});
const diet = z.enum(diets);
const allergens = z.array(z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{0,39}$/))
  .max(30).transform((values) => [...new Set(values)]);
const budget = z.number().int().min(0).max(1_000_000).nullable().optional();

export const evalProfileSchema = z.object({ city: citySchema, diet, allergens, budget }).strict();

export const profileSchema = evalProfileSchema.extend({
  address: z.string().trim().min(1).max(300).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
}).refine((profile) => (profile.lat == null) === (profile.lng == null), {
  message: "Provide both latitude and longitude, or leave both blank.",
});

export const signupSchema = credentialSchema.extend({ profile: profileSchema }).strict();
