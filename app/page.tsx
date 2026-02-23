// app/page.tsx
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';

export default async function Home() {
  const cookieStore = await cookies(); // ← await tarvitaan!
  const session = cookieStore.get('user_session')?.value; // tai sk_session

  // Jos sessio/cookie löytyy → ohjaa dashboardiin
  if (session) {
    redirect('/dashboard');
  }

  // Kirjautumaton → ohjaa login-sivulle
  redirect('/login'); // vaihda tähän sun oikea login-reitti
}