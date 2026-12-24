// npm run plaza:suspend -- --slug plaza-alameda [--reactivate] [--production]
// Suspends a plaza (every session of its admins, retailers and members gets 403
// PLAZA_SUSPENDED) or, with --reactivate, makes it ACTIVE again.
import { stopRenewals } from "../src/lib/businessBilling";
import { prisma } from "../src/lib/prisma";
import { setPlazaStatus } from "../src/lib/platform";
import { slugSchema } from "../src/lib/plazas";
import { assertTargetDatabase, consoleIo, Io, parseArgs } from "./cli";

export async function main(argv: string[], io: Io = consoleIo) {
  const { values, flags } = parseArgs(argv);
  const slug = slugSchema.safeParse(values.slug);
  if (!slug.success) throw new Error("Uso: npm run plaza:suspend -- --slug SLUG [--reactivate] [--production]");
  const target = assertTargetDatabase(process.env.DATABASE_URL, flags.has("production"));
  const plaza = await prisma.plaza.findUnique({ where: { slug: slug.data }, select: { id: true } });
  if (!plaza) throw new Error(`No existe la plaza ${slug.data}.`);
  const status = flags.has("reactivate") ? "ACTIVE" : "SUSPENDED";
  const updated = await prisma.$transaction((tx) => setPlazaStatus(tx, plaza.id, status));
  io.out(`Plaza ${updated.slug} en ${target.host}: ${updated.status}`);
  if (status === "SUSPENDED") {
    const failed = await stopRenewals({ plazaId: plaza.id });
    if (failed) io.out(`Atención: ${failed} suscripciones de Loyvanta Elite siguen cobrándose. Cancélalas en Mercado Pago.`);
  }
  return updated;
}

if (require.main === module) {
  main(process.argv.slice(2))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
