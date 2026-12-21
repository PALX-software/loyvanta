const columns = [
  {
    title: "EXPERIENCIA",
    links: ["Membresías", "Recompensas", "Eventos"],
  },
  {
    title: "COMPAÑÍA",
    links: ["Sobre nosotros", "Prensa", "Sostenibilidad"],
  },
  {
    title: "RETAILERS",
    links: ["Insights de Audiencia", "Fidelización", "Contacto"],
  },
];

export default function Footer() {
  return (
    <footer className="border-t border-black/5 bg-mp-surface text-mp-navy/60">
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="grid gap-10 md:grid-cols-[2fr_1fr_1fr_1fr]">
          <div>
            <span className="text-xl font-bold text-mp-navy">
              Loy<span className="text-mp-gold">vanta</span>
            </span>
            <p className="mt-3 max-w-xs text-sm">
              Redefiniendo el lujo y el reconocimiento en el retail moderno.
            </p>
          </div>

          {columns.map((col) => (
            <div key={col.title}>
              <h4 className="text-xs font-bold tracking-wide text-mp-navy">{col.title}</h4>
              <ul className="mt-4 space-y-2 text-sm">
                {col.links.map((link) => (
                  <li key={link}>
                    <a href="#" className="hover:text-mp-navy">{link}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-black/5 pt-6 text-xs uppercase tracking-wide md:flex-row">
          <p>© {new Date().getFullYear()} Loyvanta by Zeqhora. El prestigio es nuestra moneda.</p>
          <span>Español (ES)</span>
        </div>
      </div>
    </footer>
  );
}
