// Creates or updates the database tables. Runs before every Vercel build, but changes nothing for
// previews: they share the live site's database, so its tables only change when a branch is merged.
import { getMigrations } from "better-auth/db/migration";
import { Pool } from "pg";
import { authOptions } from "../lib/auth-options.ts";

if (process.env.VERCEL_ENV === "preview") {
  console.log("Preview build, leaving the database as it is.");
} else if (!process.env.DATABASE_URL) {
  console.warn("DATABASE_URL is not set, skipping database migrations.");
} else {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(authOptions(pool));
    await runMigrations();
    await pool.query(`
      create table if not exists song (
        id uuid primary key default gen_random_uuid(),
        "userId" text not null references "user" (id) on delete cascade,
        model text not null,
        title text not null,
        seconds real not null,
        hash text not null,
        embedding real[] not null,
        "createdAt" timestamptz not null default now(),
        unique ("userId", model, hash)
      )`);
    console.log(`Database ready (${toBeCreated.length} tables created, ${toBeAdded.length} updated).`);
  } finally {
    await pool.end();
  }
}
