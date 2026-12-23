import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma";
import { SESSION_INVALID } from "./auth";

const JWT_SECRET = process.env.JWT_SECRET as string;

// Own audiences: plaza tokens are never accepted here and these never on plaza routes.
export const SUPERADMIN_AUDIENCE = "loyvanta-superadmin";
// First sign-in only: set up TOTP and replace the temporary password. Nothing else.
export const SUPERADMIN_SETUP_AUDIENCE = "loyvanta-superadmin-setup";

export interface SuperAdminRequest extends Request {
  superAdminId?: string;
}

// `pwd` is the account's passwordChangedAt (ms): a password change revokes earlier tokens.
export function signSuperAdminToken(id: string, passwordChangedAt: Date) {
  return jwt.sign({ sub: id, role: "superadmin", pwd: passwordChangedAt.getTime() }, JWT_SECRET, { expiresIn: "8h", audience: SUPERADMIN_AUDIENCE });
}

export function signSuperAdminSetupToken(id: string, passwordChangedAt: Date) {
  return jwt.sign({ sub: id, role: "superadmin", pwd: passwordChangedAt.getTime() }, JWT_SECRET, { expiresIn: "10m", audience: SUPERADMIN_SETUP_AUDIENCE });
}

function verify(req: Request, audience: string): { id: string; pwd: number } | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  try {
    const payload = jwt.verify(header.slice("Bearer ".length), JWT_SECRET, { audience, algorithms: ["HS256"] }) as {
      sub?: unknown;
      role?: unknown;
      pwd?: unknown;
    };
    return payload.role === "superadmin" && typeof payload.sub === "string" && typeof payload.pwd === "number"
      ? { id: payload.sub, pwd: payload.pwd }
      : null;
  } catch {
    return null;
  }
}

/** Full superadmin session: the account must exist, with TOTP on and no pending password change. */
export function requireSuperAdmin(req: SuperAdminRequest, res: Response, next: NextFunction) {
  const token = verify(req, SUPERADMIN_AUDIENCE);
  if (!token) return res.status(401).json({ error: SESSION_INVALID });
  const id = token.id;
  prisma.superAdmin
    .findUnique({ where: { id }, select: { totpEnabledAt: true, totpSecret: true, mustChangePassword: true, passwordChangedAt: true } })
    .then((account) => {
      if (!account || account.passwordChangedAt.getTime() !== token.pwd || !account.totpEnabledAt || !account.totpSecret || account.mustChangePassword) {
        return res.status(401).json({ error: SESSION_INVALID });
      }
      req.superAdminId = id;
      next();
    })
    .catch(next);
}

/** Setup session (first sign-in): only while the account still needs TOTP or a new password. */
export function requireSuperAdminSetup(req: SuperAdminRequest, res: Response, next: NextFunction) {
  const token = verify(req, SUPERADMIN_SETUP_AUDIENCE);
  if (!token) return res.status(401).json({ error: SESSION_INVALID });
  const id = token.id;
  prisma.superAdmin
    .findUnique({ where: { id }, select: { totpEnabledAt: true, totpSecret: true, mustChangePassword: true, passwordChangedAt: true } })
    .then((account) => {
      if (!account || account.passwordChangedAt.getTime() !== token.pwd || (account.totpEnabledAt && account.totpSecret && !account.mustChangePassword)) {
        return res.status(401).json({ error: SESSION_INVALID });
      }
      req.superAdminId = id;
      next();
    })
    .catch(next);
}
