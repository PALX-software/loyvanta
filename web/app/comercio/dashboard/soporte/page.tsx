import { ClockIcon, HeadsetIcon } from "../../../components/portal/icons";
import PageHeader from "../../../components/portal/PageHeader";
import { card, page } from "../../../components/portal/styles";

const items = [
  { icon: HeadsetIcon, title: "Contacto de soporte", text: "Contacta a la administración de tu plaza." },
  { icon: ClockIcon, title: "Horario de atención", text: "Lunes a viernes, 9:00 a 18:00" },
];

export default function SupportPage() {
  return (
    <div className={page}>
      <PageHeader title="Soporte" description="¿Necesitas ayuda con tu cuenta de locatario en Loyvanta?" />
      <div className="grid gap-6 lg:grid-cols-2">
        {items.map(({ icon: Icon, title, text }) => (
          <section key={title} className={`flex items-start gap-4 p-6 ${card}`}>
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-lv-md bg-lv-surface-variant text-lv-primary">
              <Icon className="h-6 w-6" />
            </span>
            <div className="flex flex-col gap-1">
              <h2 className="font-display text-headline-sm text-lv-on-surface">{title}</h2>
              <p className="text-body-md text-lv-on-surface-variant">{text}</p>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
