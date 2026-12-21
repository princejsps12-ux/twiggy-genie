UPDATE "profiles"
SET "allergens" = ARRAY(
  SELECT DISTINCT lower(trim(value))
  FROM unnest("profiles"."allergens") AS listed(value)
  WHERE lower(trim(value)) IN ('dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut')
  ORDER BY 1
), "version" = "version" + 1
WHERE NOT ("allergens" <@ ARRAY['dairy','egg','gluten','peanut','shellfish','soy','tree_nut']::text[]);
--> statement-breakpoint
UPDATE "profiles"
SET "default_budget_paise" = 50000, "version" = "version" + 1
WHERE "default_budget_paise" IS NULL OR "default_budget_paise" <= 0;
--> statement-breakpoint
ALTER TABLE "profiles" DROP CONSTRAINT "profiles_budget";--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "default_budget_paise" SET DEFAULT 50000;--> statement-breakpoint
ALTER TABLE "profiles" ALTER COLUMN "default_budget_paise" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_allergens_known" CHECK ("profiles"."allergens" <@ ARRAY['dairy','egg','gluten','peanut','shellfish','soy','tree_nut']::text[]);--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_budget" CHECK ("profiles"."default_budget_paise" > 0);