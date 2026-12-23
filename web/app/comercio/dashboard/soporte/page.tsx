export default function SupportPage() {
  return (
    <div className="mx-auto max-w-2xl px-8 py-10">
      <h1 className="text-xl font-bold uppercase tracking-wide">Soporte</h1>
      <p className="mt-2 text-sm text-black/50">¿Necesitas ayuda con tu cuenta de comercio en Loyvanta?</p>

      <div className="mt-8 space-y-4">
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="font-semibold">Contacto de soporte</p>
          <p className="mt-1 text-sm text-black/50">Contacta a la administración de tu plaza.</p>
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <p className="font-semibold">Horario de atención</p>
          <p className="mt-1 text-sm text-black/50">Lunes a viernes, 9:00 a 18:00</p>
        </div>
      </div>
    </div>
  );
}
