export default function Header() {
  return (
    <header className="sticky top-0 z-50 border-b border-black/5 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        <span className="text-xl font-bold tracking-tight text-mp-navy">
          Loy<span className="text-mp-gold">vanta</span>
        </span>

        <nav className="hidden gap-8 text-xs font-semibold tracking-wide text-mp-navy/70 md:flex">
          <a href="#experiencia" className="hover:text-mp-navy">EXPERIENCIA</a>
          <a href="#beneficios" className="hover:text-mp-navy">BENEFICIOS</a>
          <a href="#elite" className="hover:text-mp-navy">ELITE</a>
          <a href="#retailers" className="hover:text-mp-navy">RETAILERS</a>
        </nav>

        <a
          href="#unete"
          className="rounded-full bg-mp-navy px-5 py-2.5 text-xs font-bold tracking-wide text-white transition hover:bg-mp-navy-light"
        >
          ÚNETE AHORA
        </a>
      </div>
    </header>
  );
}
