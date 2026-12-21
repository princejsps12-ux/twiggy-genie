ALTER TABLE "dishes" DROP CONSTRAINT "dishes_spice_level";--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_spice_level" CHECK ("dishes"."spice_level" between 0 and 5);