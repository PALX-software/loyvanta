// npm run superadmin:create -- --email operador@example.com --name "Nombre" [--production]
// Creates a platform superadmin with a random temporary password, printed once. On first
// sign-in at /superadmin the operator sets up TOTP and chooses a new password.
import { z } from "zod";
import { prisma } from "../src/lib/prisma";
import { createSuperAdmin } from "../src/lib/platform";
import { assertTargetDatabase, consoleIo, Io, parseArgs } from "./cli";

const schema = z.object({ email: z.string().trim().email(), name: z.string().trim().min(2).max(120) });

export async function main(argv: string[], io: Io = consoleIo) {
  const { values, flags } = parseArgs(argv);
  const parsed = schema.safeParse(values);
  if (!parsed.success) throw new Error("Uso: npm run superadmin:create -- --email CORREO --name NOMBRE [--production]");
  const target = assertTargetDatabase(process.env.DATABASE_URL, flags.has("production"));
  const { superAdmin, temporaryPassword } = await createSuperAdmin(parsed.data);
  io.out(`Superadministrador creado en ${target.host}: ${superAdmin.email}`);
  io.out(`Contraseña temporal (se muestra solo esta vez): ${temporaryPassword}`);
  io.out("Al entrar en /superadmin configurarás tu segundo factor (TOTP) y una contraseña nueva.");
  return { superAdmin, temporaryPassword };
}

if (require.main === module) {
  main(process.argv.slice(2))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
