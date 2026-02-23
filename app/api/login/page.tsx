// app/login/page.tsx
import { useEffect } from 'react';

'use client';

export default function LoginPage() {
  // Aloita Scalekit-kirjautuminen automaattisesti
  useEffect(() => {
    window.location.href = '/api/auth';
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center bg-black text-white">
      <div className="text-center">
        <h1 className="text-3xl font-bold mb-4">Kirjaudu sisään</h1>
        <p className="text-zinc-400 mb-8">
          Ohjataan Scalekit-kirjautumiseen...
        </p>
        <div className="animate-spin w-8 h-8 border-4 border-zinc-600 border-t-white rounded-full mx-auto"></div>
      </div>
    </div>
  );
}