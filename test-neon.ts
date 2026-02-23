import { neon } from '@neondatabase/serverless';
import * as dotenv from 'dotenv';
import { join } from 'path';

// Absoluuttinen polku .env.local:iin (projektin juuressa)
const envPath = join(process.cwd(), '.env.local');

dotenv.config({ path: envPath });

console.log('Käytetty .env-tiedosto:', envPath);
console.log('DATABASE_URL:', process.env.DATABASE_URL || 'EI LÖYDY');

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL puuttuu – tarkista että .env.local on juuressa ja sisältää muuttujan');
  process.exit(1);
}

const sql = neon(process.env.DATABASE_URL);

async function testConnection() {
  try {
    const result = await sql`SELECT 1 AS connected, current_user AS user`;
    console.log('Yhteys Neon-tietokantaan onnistui!', result);
    console.log('Käyttäjä:', result[0].user);
  } catch (err: unknown) {
    console.error('Yhteys epäonnistui:', err instanceof Error ? err.message : err);
  }
}

testConnection();