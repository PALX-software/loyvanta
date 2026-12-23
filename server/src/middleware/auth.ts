import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Role } from "../types";

const JWT_SECRET = process.env.JWT_SECRET as string;

export interface AuthedRequest extends Request {
  userId?: string;
  role?: Role;
}

interface TokenPayload {
  sub: string;
  role: Role;
}

export function signAuthToken(id: string, role: Role) {
  return jwt.sign({ sub: id, role }, JWT_SECRET, { expiresIn: "30d" });
}

function decode(req: AuthedRequest): TokenPayload | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length);
  try {
    return jwt.verify(token, JWT_SECRET) as TokenPayload;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const payload = decode(req);
  if (!payload) return res.status(401).json({ error: "Tu sesión no es válida o ya venció. Inicia sesión de nuevo." });
  req.userId = payload.sub;
  req.role = payload.role ?? "user";
  next();
}

export function requireRole(role: Role) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const payload = decode(req);
    if (!payload) return res.status(401).json({ error: "Tu sesión no es válida o ya venció. Inicia sesión de nuevo." });
    if (payload.role !== role) return res.status(403).json({ error: "No tienes permiso para realizar esta acción.", code: "FORBIDDEN" });
    req.userId = payload.sub;
    req.role = payload.role;
    next();
  };
}
