export default function MobileNotSupported() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-black text-white p-6">
      <div className="max-w-md text-center space-y-6">
        <h1 className="text-2xl font-semibold">
          Hallintapaneeli ei ole optimoitu mobiililaitteille
        </h1>

        <p className="text-zinc-400">
          Kirjaudu sisään tietokoneella tai suuremmalla näytöllä
          saadaksesi parhaan käyttökokemuksen.
        </p>
      </div>
    </div>
  );
}