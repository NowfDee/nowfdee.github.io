// Runs the server on this PC for testing: node server/local.mjs 8790   (ALLOW_ORIGIN=http://localhost:8765)
import { createServer } from "node:http";
import { GET } from "./api/company.js";
createServer(async (q, s) => {
  const r = await GET(new Request(`http://localhost${q.url}`));
  s.writeHead(r.status, Object.fromEntries(r.headers));
  s.end(await r.text());
}).listen(Number(process.argv[2]) || 8790);
