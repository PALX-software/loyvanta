import { NextFunction, Request, Response } from "express";

// Los socios no pagan nada: Loyvanta la pagan los locatarios y las plazas. La API no abre
// cobros nuevos a cuentas de socio ni reanuda los cancelados. Consultar y cancelar siguen
// disponibles, y los webhooks siguen atendiendo lo que ya exista en el proveedor.
// No es una variable de entorno a propósito: ningún despliegue puede activarlo por error.
// Las pruebas de la integración de pagos lo abren para seguir cubriéndola.
export const memberBilling = { open: false };

export const MEMBER_BILLING_CLOSED_BODY = {
  error: "Loyvanta no tiene costo para los socios.",
  code: "MEMBER_BILLING_CLOSED",
};

export function requireMemberBilling(_req: Request, res: Response, next: NextFunction) {
  if (!memberBilling.open) return res.status(410).json(MEMBER_BILLING_CLOSED_BODY);
  next();
}
