// npm run plaza:create -- --slug plaza-alameda --name "Plaza Alameda" [--city CDMX]
//   --admin-email admin@example.com [--admin-name "Administración"] [--draft] [--production]
// Operator fallback to the /superadmin portal: creates an ACTIVE plaza (DRAFT with --draft) and
// its first admin with a random temporary password, printed once.
import { z } from "zod";
import { prisma } from "../src/lib/prisma";
import { createPlaza, createPlazaAdmin } from "../src/lib/platform";
import { slugSchema } from "../src/lib/plazas";
import { assertTargetDatabase, consoleIo, Io, parseArgs } from "./cli";

const schema = z.object({
  slug: slugSchema,
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().max(120).optional(),
  "admin-email": z.string().trim().email(),
  "admin-name": z.string().trim().min(2).max(120).default("Administración de la plaza"),
});

export async function main(argv: string[], io: Io = consoleIo) {
  const { values, flags } = parseArgs(argv);
  const parsed = schema.safeParse(values);
  if (!parsed.success) {
    throw new Error("Uso: npm run plaza:create -- --slug SLUG --name NOMBRE [--city CIUDAD] --admin-email CORREO [--admin-name NOMBRE] [--draft] [--production]");
  }
  const target = assertTargetDatabase(process.env.DATABASE_URL, flags.has("production"));
  const { slug, name, city } = parsed.data;
  const result = await prisma.$transaction(async (tx) => {
    const plaza = await createPlaza(tx, { slug, name, city, status: flags.has("draft") ? "DRAFT" : "ACTIVE" });
    const admin = await createPlazaAdmin(tx, plaza.id, { name: parsed.data["admin-name"], email: parsed.data["admin-email"] });
    return { plaza, ...admin };
  });
  io.out(`Plaza creada en ${target.host}: ${result.plaza.slug} (${result.plaza.status})`);
  io.out(`Administración: ${result.admin.email}`);
  io.out(`Contraseña temporal (se muestra solo esta vez; se cambia al primer acceso): ${result.temporaryPassword}`);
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
