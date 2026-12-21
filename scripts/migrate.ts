import nextEnv from "@next/env";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connectDatabase } from "../src/db/client";

nextEnv.loadEnvConfig(process.cwd(), true);
const connection = connectDatabase();
try {
  await migrate(connection.db, { migrationsFolder: "./drizzle" });
  console.log("Database migrations applied.");
} catch (error) {
  const failure = error as { name?: string; code?: string; cause?: { code?: string; constraint_name?: string }; issues?: { path: PropertyKey[] }[] };
  const field = undefined;
  console.error("Migration failed.", failure.cause?.code ?? failure.code ?? failure.name ?? "unknown", failure.cause?.constraint_name ?? field ?? "");
  process.exitCode = 1;
} finally {
  await connection.close();
}
