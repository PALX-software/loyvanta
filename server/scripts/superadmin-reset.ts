// npm run superadmin:reset -- --email operador@example.com [--production]
// Recovery for a superadmin who lost the second factor or the password: prints a new temporary
// password once, clears TOTP and closes every open session. Requires the operator connection in
// DATABASE_URL (the API's runtime role cannot do it: the SuperAdmin guard refuses).
import { z } from "zod";
import { prisma } from "../src/lib/prisma";
import { resetSuperAdmin } from "../src/lib/platform";
import { assertTargetDatabase, consoleIo, Io, parseArgs } from "./cli";

const schema = z.object({ email: z.string().trim().email() });

export async function main(argv: string[], io: Io = consoleIo) {
  const { values, flags } = parseArgs(argv);
  const parsed = schema.safeParse(values);
  if (!parsed.success) throw new Error("Uso: npm run superadmin:reset -- --email CORREO [--production]");
  const target = assertTargetDatabase(process.env.DATABASE_URL, flags.has("production"));
  const result = await resetSuperAdmin(parsed.data.email);
  if (!result) throw new Error(`No existe un superadministrador con el correo ${parsed.data.email}.`);
  io.out(`Superadministrador restablecido en ${target.host}: ${result.email}`);
  io.out(`Contraseña temporal (se muestra solo esta vez): ${result.temporaryPassword}`);
  io.out("Se cerraron sus sesiones. Al entrar en /superadmin configurará de nuevo su segundo factor (TOTP) y una contraseña nueva.");
  return result;
}

if (require.main === module) {
  main(process.argv.slice(2))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
