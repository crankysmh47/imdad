import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const api = new URL(process.argv[2]);
const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(api.hostname);
if (
  !(api.protocol === "https:" || (api.protocol === "http:" && loopback)) ||
  api.pathname !== "/" ||
  api.search ||
  api.hash ||
  api.username ||
  api.password
) {
  throw new Error("Pass the API origin, using HTTPS for a hosted backend.");
}

const staging = await mkdtemp(join(tmpdir(), "nida-vercel-"));
const output = join(staging, ".vercel", "output");
const frontend = join(output, "static");
await mkdir(output, { recursive: true });
await cp(fileURLToPath(new URL("../web/", import.meta.url)), frontend, {
  recursive: true,
  filter: (source) => !["tests", "screenshots"].includes(basename(source)),
});
await writeFile(
  join(frontend, "api-origin.js"),
  `export const API_ORIGIN = ${JSON.stringify(api.origin)};\n`,
);
await writeFile(join(output, "config.json"), JSON.stringify({ version: 3 }));
console.log(staging);
