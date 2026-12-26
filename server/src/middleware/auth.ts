import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { touchMember } from "../lib/memberActivity";
import { prisma } from "../lib/prisma";
import { Role } from "../types";

const JWT_SECRET = process.env.JWT_SECRET as string;

// Audiences keep the token families apart: a plaza token (member, retailer, plaza admin) is
// never accepted by /superadmin and a superadmin token never by a plaza route.
export const PLAZA_AUDIENCE = "loyvanta-plaza";

export interface AuthedRequest extends Request {
  userId?: string;
  role?: Role;
  /** The caller's plaza, from the signed token and re-checked against the database. */
  plazaId?: string;
}

interface TokenPayload {
  sub: string;
  role: Role;
  plazaId: string;
  /** passwordChangedAt of the account when the token was issued, in ms. */
  pwd: number;
}

export const SESSION_INVALID = "Tu sesión no es válida o ya venció. Inicia sesión de nuevo.";
const FORBIDDEN_BODY = { error: "No tienes permiso para realizar esta acción.", code: "FORBIDDEN" };
// Members are told to ask their plaza; plaza staff (admin, retailer) to ask Loyvanta.
export const PLAZA_SUSPENDED_BODY = {
  error: "Esta plaza está suspendida. Comunícate con la administración de la plaza.",
  code: "PLAZA_SUSPENDED",
};
export const STAFF_PLAZA_SUSPENDED_BODY = {
  error: "Tu plaza está suspendida. Comunícate con el equipo de Loyvanta.",
  code: "PLAZA_SUSPENDED",
};
export const STORE_INACTIVE_BODY = {
  error: "Tu local está desactivado. Comunícate con la administración de tu plaza.",
  code: "STORE_INACTIVE",
};
export const PLAZA_INACTIVE_BODY = { error: "Esta plaza todavía no está activa.", code: "PLAZA_INACTIVE" };
export const PASSWORD_CHANGE_REQUIRED_BODY = {
  error: "Cambia tu contraseña temporal para continuar.",
  code: "PASSWORD_CHANGE_REQUIRED",
};

/**
 * Plaza session token. `passwordChangedAt` is the account's value when signing: changing the
 * password (or issuing a new temporary one) moves it, and every older token stops working.
 * It is compared exactly (milliseconds), not against `iat`, which only has whole seconds.
 */
export function signAuthToken(id: string, role: Role, plazaId: string, passwordChangedAt: Date) {
  return jwt.sign({ sub: id, role, plazaId, pwd: passwordChangedAt.getTime() }, JWT_SECRET, {
    expiresIn: "30d",
    audience: PLAZA_AUDIENCE,
  });
}

function decode(req: Request): TokenPayload | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length);
  try {
    const payload = jwt.verify(token, JWT_SECRET, { audience: PLAZA_AUDIENCE, algorithms: ["HS256"] }) as Partial<TokenPayload>;
    if (typeof payload.sub !== "string" || typeof payload.plazaId !== "string" || typeof payload.pwd !== "number") return null;
    if (payload.role !== "user" && payload.role !== "admin" && payload.role !== "retailer") return null;
    return payload as TokenPayload;
  } catch {
    return null;
  }
}

type Account = { plazaStatus: string; mustChangePassword: boolean; passwordChangedAt: Date; storeActive: boolean; lastActiveAt?: Date } | null;

/** The caller's account, only if it belongs to the plaza in the token. */
async function loadAccount(payload: TokenPayload): Promise<Account> {
  const plaza = { select: { status: true } };
  if (payload.role === "user") {
    const user = await prisma.user.findFirst({
      where: { id: payload.sub, plazaId: payload.plazaId },
      select: { passwordChangedAt: true, lastActiveAt: true, plaza },
    });
    return user && { plazaStatus: user.plaza.status, mustChangePassword: false, passwordChangedAt: user.passwordChangedAt, storeActive: true, lastActiveAt: user.lastActiveAt };
  }
  if (payload.role === "admin") {
    const admin = await prisma.admin.findFirst({
      where: { id: payload.sub, plazaId: payload.plazaId },
      select: { mustChangePassword: true, passwordChangedAt: true, plaza },
    });
    return admin && { plazaStatus: admin.plaza.status, mustChangePassword: admin.mustChangePassword, passwordChangedAt: admin.passwordChangedAt, storeActive: true };
  }
  const retailer = await prisma.retailer.findFirst({
    where: { id: payload.sub, store: { plazaId: payload.plazaId } },
    select: { mustChangePassword: true, passwordChangedAt: true, store: { select: { active: true, plaza } } },
  });
  return retailer && {
    plazaStatus: retailer.store.plaza.status,
    mustChangePassword: retailer.mustChangePassword,
    passwordChangedAt: retailer.passwordChangedAt,
    storeActive: retailer.store.active,
  };
}

interface Options {
  /** Allow an account with a temporary password (only the password change route). */
  allowPasswordChange?: boolean;
}

async function authenticate(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
  roles: Role[] | null,
  { allowPasswordChange = false }: Options = {}
) {
  const payload = decode(req);
  if (!payload) return res.status(401).json({ error: SESSION_INVALID });
  if (roles && !roles.includes(payload.role)) return res.status(403).json(FORBIDDEN_BODY);
  const account = await loadAccount(payload);
  // A token from before the last password change (or a new temporary password) is revoked.
  if (!account || account.passwordChangedAt.getTime() !== payload.pwd) return res.status(401).json({ error: SESSION_INVALID });
  if (account.plazaStatus === "SUSPENDED") {
    return res.status(403).json(payload.role === "user" ? PLAZA_SUSPENDED_BODY : STAFF_PLAZA_SUSPENDED_BODY);
  }
  // A plaza in DRAFT is being prepared: only its admins may sign in.
  if (account.plazaStatus !== "ACTIVE" && payload.role !== "admin") return res.status(403).json(PLAZA_INACTIVE_BODY);
  // A deactivated store closes its retailer's session (the superadmin's «Desactivar»).
  if (!account.storeActive) return res.status(403).json(STORE_INACTIVE_BODY);
  if (account.mustChangePassword && !allowPasswordChange) return res.status(403).json(PASSWORD_CHANGE_REQUIRED_BODY);
  if (account.lastActiveAt) await touchMember({ id: payload.sub, lastActiveAt: account.lastActiveAt });
  req.userId = payload.sub;
  req.role = payload.role;
  req.plazaId = payload.plazaId;
  next();
}

/** Any plaza role (member, retailer or admin). */
export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  return authenticate(req, res, next, null).catch(next);
}

export function requireRole(role: Role, options: Options = {}) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    authenticate(req, res, next, [role], options).catch(next);
  };
}

/**
 * Optional plaza session: when a valid plaza token comes with the request, req.plazaId is set
 * as with requireAuth; without Authorization header the request continues anonymously.
 * A header with an invalid token is rejected, so a client never silently loses its plaza.
 */
export function optionalAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.headers.authorization) return next();
  return requireAuth(req, res, next);
}
