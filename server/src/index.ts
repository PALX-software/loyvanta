import "dotenv/config";
import app from "./app";

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is not set. Copy server/.env.example to server/.env and fill it in.");
  process.exit(1);
}

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`Loyvanta API listening on http://localhost:${port}`);
});
