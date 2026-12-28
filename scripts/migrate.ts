// Creates or updates the login tables. Runs before every Vercel build.
import { getMigrations } from "better-auth/db/migration";
import { Pool } from "pg";
import { authOptions } from "../lib/auth-options.ts";

if (!process.env.DATABASE_URL) {
  console.warn("DATABASE_URL is not set, skipping database migrations.");
} else {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(authOptions(pool));
    await runMigrations();
    console.log(`Database ready (${toBeCreated.length} tables created, ${toBeAdded.length} updated).`);
  } finally {
    await pool.end();
  }
}
