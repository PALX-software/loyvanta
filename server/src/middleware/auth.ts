import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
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
}

export const SESSION_INVALID = "Tu sesión no es válida o ya venció. Inicia sesión de nuevo.";
const FORBIDDEN_BODY = { error: "No tienes permiso para realizar esta acción.", code: "FORBIDDEN" };
export const PLAZA_SUSPENDED_BODY = {
  error: "Esta plaza está suspendida. Comunícate con la administración de la plaza.",
  code: "PLAZA_SUSPENDED",
};
export const PLAZA_INACTIVE_BODY = { error: "Esta plaza todavía no está activa.", code: "PLAZA_INACTIVE" };
export const PASSWORD_CHANGE_REQUIRED_BODY = {
  error: "Cambia tu contraseña temporal para continuar.",
  code: "PASSWORD_CHANGE_REQUIRED",
};

export function signAuthToken(id: string, role: Role, plazaId: string) {
  return jwt.sign({ sub: id, role, plazaId }, JWT_SECRET, { expiresIn: "30d", audience: PLAZA_AUDIENCE });
}

function decode(req: Request): TokenPayload | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length);
  try {
    const payload = jwt.verify(token, JWT_SECRET, { audience: PLAZA_AUDIENCE, algorithms: ["HS256"] }) as Partial<TokenPayload>;
    if (typeof payload.sub !== "string" || typeof payload.plazaId !== "string") return null;
    if (payload.role !== "user" && payload.role !== "admin" && payload.role !== "retailer") return null;
    return payload as TokenPayload;
  } catch {
    return null;
  }
}

type Account = { plazaStatus: string; mustChangePassword: boolean } | null;

/** The caller's account, only if it belongs to the plaza in the token. */
async function loadAccount(payload: TokenPayload): Promise<Account> {
  const plaza = { select: { status: true } };
  if (payload.role === "user") {
    const user = await prisma.user.findFirst({
      where: { id: payload.sub, plazaId: payload.plazaId },
      select: { plaza },
    });
    return user && { plazaStatus: user.plaza.status, mustChangePassword: false };
  }
  if (payload.role === "admin") {
    const admin = await prisma.admin.findFirst({
      where: { id: payload.sub, plazaId: payload.plazaId },
      select: { mustChangePassword: true, plaza },
    });
    return admin && { plazaStatus: admin.plaza.status, mustChangePassword: admin.mustChangePassword };
  }
  const retailer = await prisma.retailer.findFirst({
    where: { id: payload.sub, store: { plazaId: payload.plazaId } },
    select: { mustChangePassword: true, store: { select: { plaza } } },
  });
  return retailer && { plazaStatus: retailer.store.plaza.status, mustChangePassword: retailer.mustChangePassword };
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
  if (!account) return res.status(401).json({ error: SESSION_INVALID });
  if (account.plazaStatus === "SUSPENDED") return res.status(403).json(PLAZA_SUSPENDED_BODY);
  // A plaza in DRAFT is being prepared: only its admins may sign in.
  if (account.plazaStatus !== "ACTIVE" && payload.role !== "admin") return res.status(403).json(PLAZA_INACTIVE_BODY);
  if (account.mustChangePassword && !allowPasswordChange) return res.status(403).json(PASSWORD_CHANGE_REQUIRED_BODY);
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
