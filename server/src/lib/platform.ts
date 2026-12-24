import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { temporaryPassword } from "./passwords";
import { PlazaStatus } from "./plazas";

// Platform operations (plazas, plaza admins, stores with their retailer account) shared by the
// superadmin HTTP routes and the operator CLI (server/scripts). Each function runs inside the
// transaction it is given, so the caller can write the audit log in the same transaction.

type Tx = Prisma.TransactionClient;

export class PlatformConflictError extends Error {}

function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export async function createPlaza(tx: Tx, input: { slug: string; name: string; city?: string | null; status: PlazaStatus }) {
  try {
    return await tx.plaza.create({
      data: { slug: input.slug, name: input.name, city: input.city ?? null, status: input.status },
      select: { id: true, slug: true, name: true, city: true, status: true },
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new PlatformConflictError("Ya existe una plaza con ese identificador.");
    throw err;
  }
}

/** Plaza admin with a temporary password, returned once; it must be changed on first sign-in. */
export async function createPlazaAdmin(tx: Tx, plazaId: string, input: { name: string; email: string }) {
  const password = temporaryPassword();
  try {
    const admin = await tx.admin.create({
      data: { plazaId, name: input.name, email: input.email, passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true },
      select: { id: true, name: true, email: true, plazaId: true },
    });
    return { admin, temporaryPassword: password };
  } catch (err) {
    if (isUniqueViolation(err)) throw new PlatformConflictError("Ya existe una cuenta de administración con ese correo.");
    throw err;
  }
}

/** Store and its retailer account (temporary password, returned once) in a plaza. */
export async function createStoreWithRetailer(
  tx: Tx,
  plazaId: string,
  input: { name: string; category: string; location?: string | null; retailer: { name: string; email: string } }
) {
  const password = temporaryPassword();
  const store = await tx.store.create({
    data: { plazaId, name: input.name, category: input.category, location: input.location ?? null },
    select: { id: true, name: true, category: true, location: true, active: true, plazaId: true },
  });
  try {
    const retailer = await tx.retailer.create({
      data: {
        name: input.retailer.name,
        email: input.retailer.email,
        passwordHash: await bcrypt.hash(password, 10),
        mustChangePassword: true,
        storeId: store.id,
      },
      select: { id: true, name: true, email: true },
    });
    return { store, retailer, temporaryPassword: password };
  } catch (err) {
    if (isUniqueViolation(err)) throw new PlatformConflictError("Ya existe un locatario con ese correo.");
    throw err;
  }
}

/**
 * New temporary password for a plaza admin (lost password, or an account that never signed
 * in). It must be changed on the next sign-in, and every session open until now is revoked.
 * Only an admin of the given plaza; null if there is none.
 */
export async function resetAdminPassword(tx: Tx, plazaId: string, adminId: string) {
  const password = temporaryPassword();
  const { count } = await tx.admin.updateMany({
    where: { id: adminId, plazaId },
    data: { passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true, passwordChangedAt: new Date() },
  });
  if (!count) return null;
  const admin = await tx.admin.findUniqueOrThrow({ where: { id: adminId }, select: { id: true, name: true, email: true } });
  return { admin, temporaryPassword: password };
}

/** Same for the retailer account of a store of the given plaza; null if there is none. */
export async function resetRetailerPassword(tx: Tx, plazaId: string, storeId: string) {
  const password = temporaryPassword();
  const { count } = await tx.retailer.updateMany({
    where: { storeId, store: { plazaId } },
    data: { passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true, passwordChangedAt: new Date() },
  });
  if (!count) return null;
  const retailer = await tx.retailer.findUniqueOrThrow({ where: { storeId }, select: { id: true, name: true, email: true } });
  return { retailer, temporaryPassword: password };
}

export async function setPlazaStatus(tx: Tx, plazaId: string, status: PlazaStatus) {
  return tx.plaza.update({ where: { id: plazaId }, data: { status }, select: { id: true, slug: true, status: true } });
}

/** Superadmin with a temporary password; TOTP and a new password are set on first sign-in. */
export async function createSuperAdmin(input: { name: string; email: string }) {
  const password = temporaryPassword(24);
  try {
    const superAdmin = await prisma.superAdmin.create({
      data: { name: input.name, email: input.email, passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true },
      select: { id: true, name: true, email: true },
    });
    return { superAdmin, temporaryPassword: password };
  } catch (err) {
    if (isUniqueViolation(err)) throw new PlatformConflictError("Ya existe un superadministrador con ese correo.");
    throw err;
  }
}

/**
 * Operator recovery (CLI with the operator connection only): a superadmin who lost the second
 * factor or the password gets a new temporary password, their TOTP is cleared and every open
 * session is revoked. On the next sign-in they set up TOTP and a new password again.
 */
export async function resetSuperAdmin(email: string) {
  const password = temporaryPassword(24);
  const { count } = await prisma.superAdmin.updateMany({
    where: { email },
    data: {
      passwordHash: await bcrypt.hash(password, 12),
      mustChangePassword: true,
      passwordChangedAt: new Date(),
      totpSecret: null,
      totpEnabledAt: null,
      totpLastStep: null,
    },
  });
  if (!count) return null;
  return { email, temporaryPassword: password };
}
