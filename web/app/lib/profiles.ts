// Los tres perfiles de Loyvanta, con las mismas palabras en la página pública y en los accesos.
// La definición completa (permisos, cuentas y quién paga) está en docs/perfiles.md.

export type ProfileId = "socio" | "locatario" | "plaza";

export interface Profile {
  id: ProfileId;
  /** Nombre del perfil, en singular: «Socio». */
  name: string;
  plural: string;
  /** Quién es, en una frase dirigida a la persona. */
  who: string;
  /** Lo que hace en Loyvanta; solo funciones que existen hoy. */
  does: string[];
  /** Si paga o no, en una frase. */
  pays: string;
  loginPath: string;
}

export const PROFILES: Profile[] = [
  {
    id: "socio",
    name: "Socio",
    plural: "Socios",
    who: "Compras en los locales de la plaza y acumulas puntos.",
    does: [
      "Muestras tu código en caja para sumar puntos",
      "Consultas tu saldo, tu nivel y tus movimientos",
      "Cambias tus puntos por las recompensas disponibles",
    ],
    pays: "No pagas nada.",
    loginPath: "/miembro",
  },
  {
    id: "locatario",
    name: "Locatario",
    plural: "Locatarios",
    who: "Tienes o atiendes un local dentro de la plaza. Entras con tu propia cuenta, que te da la administración de tu plaza.",
    does: [
      "Registras las compras con el código del socio",
      "Validas los cupones de los socios",
      "Creas promociones y las sumas a las campañas de tu plaza",
      "Consultas las visitas y los clientes únicos de tu local",
      "Mantienes al día el perfil de tu marca",
    ],
    pays: "Contratas un plan por local.",
    loginPath: "/comercio",
  },
  {
    id: "plaza",
    name: "Plaza",
    plural: "Plazas",
    who: "Administras la plaza comercial.",
    does: [
      "Das de alta a los locatarios y defines cuántos puntos da cada local",
      "Ves qué locales reciben más visitas y dan más puntos",
      "Creas campañas e invitas a los locatarios a participar",
      "Revisas las compras atípicas",
    ],
    pays: "Contratas el Plan Plaza.",
    loginPath: "/admin",
  },
];

export function profileById(id: ProfileId): Profile {
  return PROFILES.find((p) => p.id === id)!;
}
