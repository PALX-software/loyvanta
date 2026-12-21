import Header from "./components/Header";
import Footer from "./components/Footer";

const features = [
  {
    tag: null,
    icon: "📍",
    title: "Sin Fricción",
    description:
      "Acércate a tus tiendas favoritas o muestra tu QR al pagar. Loyvanta detecta tu visita y acredita puntos automáticamente — sin apps por marca, sin tickets que guardar.",
  },
  {
    tag: "ELITE",
    icon: "★",
    title: "Privilegios VIP",
    description:
      "Acceso a lounges exclusivos, servicio de concierge personalizado y eventos de preventa solo para miembros de nivel Loyvanta Platinum o Loyvanta Elite.",
    highlighted: true,
  },
  {
    tag: null,
    icon: "✦",
    title: "Beneficios Reales",
    description:
      "Parking VIP, Personal Shopper y cupones exclusivos — recompensas de estilo de vida, no solo un descuento genérico.",
  },
];

const mobileFeatures = [
  {
    icon: "▤",
    title: "Membresía Digital",
    description: "Accede a tus puntos y estatus de miembro de forma instantánea. Sin tarjetas físicas, solo tu prestigio digital.",
  },
  {
    icon: "🔔",
    title: "Alertas Proactivas",
    description: "Recibe notificaciones de beneficios disponibles en tiempo real mientras recorres tus marcas favoritas.",
  },
];

const perks = [
  { title: "Valet Parking Bonificado", description: "Canjea 500 pts para un servicio premium." },
  { title: "Acceso VIP Lounge", description: "Entrada libre por ser miembro Platinum." },
  { title: "Personal Shopper", description: "Reserva tu sesión personalizada." },
];

const retailerStats = [
  { value: "+40%", label: "Retención de clientes" },
  { value: "Insights", label: "Datos de audiencia" },
];

export default function Home() {
  return (
    <>
      <Header />

      <main className="flex-1">
        {/* Hero */}
        <section id="experiencia" className="relative overflow-hidden bg-mp-navy-dark text-white">
          <div
            aria-hidden
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(90% 70% at 70% 20%, rgba(234,179,8,0.16) 0%, rgba(15,23,42,0) 55%), radial-gradient(70% 60% at 20% 90%, rgba(47,93,255,0.22) 0%, rgba(15,23,42,0) 60%), linear-gradient(120deg, #0a0f1c 20%, #16213d 60%, #0a0f1c 100%)",
            }}
          />
          <div
            aria-hidden
            className="absolute inset-0 opacity-40"
            style={{
              backgroundImage:
                "repeating-linear-gradient(115deg, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 1px, transparent 1px, transparent 70px), repeating-linear-gradient(25deg, rgba(255,255,255,0.04) 0px, rgba(255,255,255,0.04) 1px, transparent 1px, transparent 120px)",
            }}
          />
          <div
            aria-hidden
            className="absolute inset-0 bg-gradient-to-t from-mp-navy-dark via-mp-navy-dark/40 to-transparent"
          />

          <div className="relative mx-auto flex min-h-[520px] max-w-6xl flex-col justify-end px-6 py-20">
            <p className="text-sm font-semibold tracking-wide text-mp-gold">EL PRESTIGIO ES NUESTRA MONEDA</p>
            <h1 className="mt-3 max-w-xl text-4xl font-bold leading-tight tracking-tight md:text-5xl">
              Cada visita a tu plaza debería valer algo. Ahora lo hace.
            </h1>
            <p className="mt-5 max-w-lg text-lg text-white/70">
              Loyvanta convierte cada compra, cada café, cada tarde de shopping en puntos y beneficios reales —
              automático, sin apps por tienda ni tickets que guardar.
            </p>
            <div className="mt-8 flex flex-wrap gap-4">
              <a
                href="#unete"
                className="rounded-full bg-mp-gold px-7 py-3.5 text-sm font-bold text-mp-navy transition hover:opacity-90"
              >
                Descargar Loyvanta
              </a>
              <a
                href="#beneficios"
                className="rounded-full border border-white/30 bg-white/5 px-7 py-3.5 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                Explorar Beneficios
              </a>
            </div>
          </div>
        </section>

        {/* Beneficios */}
        <section id="beneficios" className="mx-auto max-w-6xl px-6 py-24">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight text-mp-navy">La Nueva Era del Reconocimiento</h2>
            <p className="mt-3 text-mp-navy/60">
              Tecnología de proximidad diseñada para premiar tu lealtad en el retail de lujo.
            </p>
          </div>

          <div className="mt-14 grid gap-6 md:grid-cols-3">
            {features.map((f) => (
              <div
                key={f.title}
                className={`relative rounded-2xl border p-7 ${
                  f.highlighted
                    ? "border-mp-gold bg-mp-navy text-white shadow-xl md:-translate-y-3"
                    : "border-black/5 bg-white"
                }`}
              >
                {f.tag && (
                  <span className="absolute right-6 top-6 rounded-full bg-mp-gold px-3 py-1 text-[10px] font-bold tracking-wide text-mp-navy">
                    {f.tag}
                  </span>
                )}
                <div
                  className={`flex h-11 w-11 items-center justify-center rounded-xl text-lg ${
                    f.highlighted ? "bg-mp-gold text-mp-navy" : "bg-mp-navy text-mp-gold"
                  }`}
                >
                  {f.icon}
                </div>
                <h3 className={`mt-5 font-semibold ${f.highlighted ? "text-white" : "text-mp-navy"}`}>{f.title}</h3>
                <p className={`mt-2 text-sm ${f.highlighted ? "text-white/70" : "text-mp-navy/60"}`}>
                  {f.description}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Mobile showcase */}
        <section className="bg-white py-24">
          <div className="mx-auto grid max-w-6xl items-center gap-16 px-6 md:grid-cols-2">
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-mp-navy">
                Tus recompensas, siempre contigo
              </h2>
              <div className="mt-10 space-y-8">
                {mobileFeatures.map((f) => (
                  <div key={f.title} className="flex gap-4">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-mp-surface text-lg text-mp-navy">
                      {f.icon}
                    </div>
                    <div>
                      <h3 className="font-semibold text-mp-navy">{f.title}</h3>
                      <p className="mt-1 text-sm text-mp-navy/60">{f.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-center gap-6">
              {/* Phone 1: Home */}
              <div className="w-44 rounded-[2rem] border-4 border-mp-navy bg-white p-3 shadow-xl">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-mp-navy">Loyvanta</span>
                  <span className="h-2 w-2 rounded-full bg-mp-gold" />
                </div>
                <div className="mt-3 rounded-xl bg-mp-navy p-3">
                  <p className="text-[9px] font-semibold text-white/50">MEMBRESÍA PLATINUM</p>
                  <p className="mt-1 text-lg font-bold text-white">12,500 pts</p>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="h-12 rounded-lg bg-mp-surface" />
                  <div className="h-12 rounded-lg bg-mp-surface" />
                  <div className="h-12 rounded-lg bg-mp-surface" />
                  <div className="h-12 rounded-lg bg-mp-surface" />
                </div>
              </div>

              {/* Phone 2: Beneficios */}
              <div className="w-44 translate-y-6 rounded-[2rem] border-4 border-mp-navy bg-white p-3 shadow-xl">
                <span className="text-xs font-bold text-mp-navy">Beneficios</span>
                <div className="mt-3 space-y-2">
                  {perks.map((p) => (
                    <div key={p.title} className="rounded-lg bg-mp-surface p-2">
                      <p className="text-[8px] font-bold uppercase tracking-wide text-mp-navy">{p.title}</p>
                      <p className="mt-0.5 text-[8px] text-mp-navy/60">{p.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Loyvanta Elite */}
        <section id="elite" className="bg-mp-surface py-24">
          <div className="mx-auto max-w-4xl px-6 text-center">
            <span className="inline-block rounded-full bg-mp-navy px-4 py-1.5 text-xs font-bold text-mp-gold">
              ★ LOYVANTA ELITE
            </span>
            <h2 className="mt-5 text-3xl font-bold tracking-tight text-mp-navy">
              ¿Y si no esperaras a subir de nivel?
            </h2>
            <p className="mt-4 text-mp-navy/60">
              Loyvanta Elite te da el doble de puntos y beneficios VIP desde el primer día — sin acumular, sin
              esperar. No es otro nivel que alcanzar, es saltarte la fila.
            </p>

            <div className="mx-auto mt-10 max-w-sm overflow-hidden rounded-3xl bg-mp-navy text-left text-white shadow-xl">
              <div className="p-8">
                <p className="text-4xl font-bold">
                  $199 <span className="text-base font-medium text-white/50">MXN / mes</span>
                </p>
                <p className="mt-1 text-sm text-white/60">Cancela cuando quieras, sin contratos.</p>

                <ul className="mt-6 space-y-2.5 text-sm">
                  {[
                    "2x puntos en todas tus compras",
                    "Acceso a lounges y valet parking premium",
                    "Personal Shopper ilimitado",
                    "Preventas y eventos exclusivos Elite",
                  ].map((b) => (
                    <li key={b} className="flex gap-2 text-white/85">
                      <span className="text-mp-gold">✓</span>
                      {b}
                    </li>
                  ))}
                </ul>

                <a
                  href="#unete"
                  className="mt-8 block rounded-lg bg-mp-gold py-3 text-center text-sm font-bold text-mp-navy transition hover:opacity-90"
                >
                  Descargar y suscribirme
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Retailers */}
        <section id="retailers" className="bg-mp-navy py-24 text-white">
          <div className="mx-auto grid max-w-6xl gap-14 px-6 md:grid-cols-2">
            <div className="grid grid-cols-2 gap-4">
              {retailerStats.map((s) => (
                <div key={s.label} className="rounded-2xl bg-white/5 p-6">
                  <p className="text-2xl font-bold text-mp-gold">{s.value}</p>
                  <p className="mt-1 text-xs font-medium text-white/60">{s.label}</p>
                </div>
              ))}
              <div className="col-span-2 rounded-2xl bg-white/5 p-6">
                <p className="text-lg font-bold text-mp-gold">Lealtad por Visita</p>
                <p className="mt-1 text-xs font-medium text-white/60">
                  Optimización de tráfico basada en el comportamiento real de sus clientes.
                </p>
              </div>
            </div>

            <div>
              <span className="inline-block rounded-full bg-mp-gold px-4 py-1.5 text-xs font-bold text-mp-navy">
                PARA RETAILERS
              </span>
              <h2 className="mt-5 text-3xl font-bold tracking-tight">
                Fomente la lealtad con inteligencia de tráfico
              </h2>
              <p className="mt-4 text-white/60">
                Loyvanta ofrece a los retailers una visión granular del comportamiento del cliente. Premiamos la
                frecuencia de visita y generamos datos de intención de compra para optimizar su estrategia de
                marketing contextual.
              </p>
              <a
                href="#unete"
                className="mt-8 inline-block rounded-full border border-white/20 px-7 py-3.5 text-xs font-bold tracking-wide text-white transition hover:bg-white/10"
              >
                CONTACTAR CON ALIANZAS
              </a>
            </div>
          </div>
        </section>

        {/* Signup */}
        <section id="unete" className="mx-auto max-w-4xl px-6 py-24">
          <div className="grid overflow-hidden rounded-3xl border border-black/5 shadow-sm md:grid-cols-2">
            <div
              className="p-10"
              style={{ background: "linear-gradient(135deg, #f5f6fa 0%, #fde9b0 140%)" }}
            >
              <h2 className="text-2xl font-bold tracking-tight text-mp-navy">Tu plaza, en una sola app</h2>
              <p className="mt-3 text-sm text-mp-navy/60">
                Directorio, promociones y tu membresía digital — todo en un solo lugar. Regístrate ahora y
                obtén 5,000 puntos de bienvenida por tu primera visita.
              </p>
              <div className="mt-6 flex items-center gap-2 text-xs font-semibold text-mp-navy/70">
                <span>✓</span> Privacidad y Exclusividad Garantizada
              </div>
              <p className="mt-6 text-xs text-mp-navy/50">
                ¿Ya tienes cuenta?{" "}
                <a href="/miembro" className="font-bold text-mp-navy underline">
                  Inicia sesión aquí
                </a>
              </p>
            </div>

            <form className="space-y-4 bg-white p-10">
              <div>
                <label className="text-xs font-bold tracking-wide text-mp-navy/70">NOMBRE COMPLETO</label>
                <input
                  type="text"
                  placeholder="Ej. Ana García"
                  className="mt-1.5 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm text-mp-navy outline-none focus:border-mp-navy"
                />
              </div>
              <div>
                <label className="text-xs font-bold tracking-wide text-mp-navy/70">CORREO ELECTRÓNICO</label>
                <input
                  type="email"
                  placeholder="ana@ejemplo.com"
                  className="mt-1.5 w-full rounded-lg border border-black/10 px-3.5 py-2.5 text-sm text-mp-navy outline-none focus:border-mp-navy"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-mp-navy/60">
                <input type="checkbox" className="h-3.5 w-3.5" />
                Acepto los términos de exclusividad y política de privacidad.
              </label>
              <button
                type="submit"
                className="w-full rounded-lg bg-mp-navy py-3 text-xs font-bold tracking-wide text-white transition hover:bg-mp-navy-light"
              >
                SOLICITAR MEMBRESÍA
              </button>
            </form>
          </div>
        </section>
      </main>

      <Footer />
    </>
  );
}
