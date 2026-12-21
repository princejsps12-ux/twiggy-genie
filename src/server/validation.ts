import { z } from "zod";
import { allergenNames, cityNames, findArea } from "./catalog";

export const diets = ["veg", "nonveg", "jain", "eggetarian"] as const;
export const citySchema = z.enum(cityNames);
export const emailSchema = z.email().max(254).trim().toLowerCase();
export const credentialSchema = z.object({
  email: emailSchema,
  password: z.string().min(10).max(128),
});
const diet = z.enum(diets);
const allergens = z.array(z.string().trim().toLowerCase().pipe(z.enum(allergenNames)))
  .max(30).transform((values) => [...new Set(values)]);
const budget = z.number().int().positive().max(1_000_000).optional();

export const evalProfileSchema = z.object({ city: citySchema, diet, allergens, budget }).strict();

export const profileSchema = evalProfileSchema.extend({
  address: z.string().trim().min(1).max(300).nullable().optional(),
  area: z.string().trim().min(1).max(60).optional(),
}).refine((profile) => !profile.area || profile.area === "centre" || Boolean(findArea(profile.city, profile.area)), {
  path: ["area"], message: "Choose an area in your selected city.",
});

export const signupSchema = credentialSchema.extend({ profile: profileSchema }).strict();
