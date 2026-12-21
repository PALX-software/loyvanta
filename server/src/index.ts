import "dotenv/config";
import app from "./app";
import { assertProductionEnvironment } from "./lib/productionConfig";

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is not set. Copy server/.env.example to server/.env and fill it in.");
  process.exit(1);
}

assertProductionEnvironment();

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`Loyvanta API listening on http://localhost:${port}`);
});
