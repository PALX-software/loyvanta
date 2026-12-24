export type AuthStackParamList = {
  Login: undefined;
  Register: undefined;
};

export type TabParamList = {
  Inicio: undefined;
  Directorio: undefined;
  /** `section` abre la billetera en las recompensas y no en el código. */
  Billetera: { section?: "recompensas" } | undefined;
  Asistente: undefined;
  Perfil: undefined;
};
