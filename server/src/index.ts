import "dotenv/config";
import app from "./app";
import { prisma } from "./lib/prisma";
import { assertProductionEnvironment } from "./lib/productionConfig";
import { installGracefulShutdown } from "./lib/shutdown";

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is not set. Copy server/.env.example to server/.env and fill it in.");
  process.exit(1);
}

assertProductionEnvironment();

const port = Number(process.env.PORT) || 4000;
const server = app.listen(port, () => {
  console.log(`Loyvanta API listening on http://localhost:${port}`);
});

// El contenedor recibe SIGTERM al reemplazarse o apagarse; como PID 1, Node lo ignoraría
// sin un manejador.
installGracefulShutdown(server, { disconnect: () => prisma.$disconnect() });
