import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function connectDatabase(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is required.");
  const connection = postgres(url, { max: 3, prepare: false, connect_timeout: 10, idle_timeout: 20 });
  return { db: drizzle(connection, { schema }), close: () => connection.end() };
}

let client: ReturnType<typeof connectDatabase> | undefined;

export function getDatabase() {
  client ??= connectDatabase();
  return client.db;
}
