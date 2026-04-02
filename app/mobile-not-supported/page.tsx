export default function MobileNotSupported() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-black text-white p-6">
      <div className="max-w-md text-center space-y-6">
        <h1 className="text-2xl font-semibold">
          Dashboard is not optimized for mobile devices
        </h1>

        <p className="text-zinc-400">
          Sign in on a computer or larger screen for the best experience.
        </p>
      </div>
    </div>
  );
}