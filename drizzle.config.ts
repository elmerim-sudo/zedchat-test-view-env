import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';
import path from 'path';

// Lataa .env.local eksplisiittisesti (tai .env jos käytät sitä)
dotenv.config({
  path: path.resolve(process.cwd(), '.env.local'), // varmistaa että löytyy projektin juuresta
});

if (!process.env.DATABASE_URL) {
  throw new Error(
    'DATABASE_URL is not defined in .env.local – tarkista että tiedosto on juuressa ja muuttuja on oikein!'
  );
}

export default defineConfig({
  schema: './db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
  verbose: true,          // näyttää enemmän tietoa migraatioista
  strict: true,           // auttaa debuggauksessa
});