// Reads [{...figures}] as JSON on stdin and prints the result of every rule for all four routes.
import { ROUTES, check, verdict } from "../site/rules.js";
let text = "";
for await (const part of process.stdin) text += part;
process.stdout.write(JSON.stringify(JSON.parse(text).map((d) => Object.fromEntries(Object.keys(ROUTES).map((r) => {
  const rows = check(r, d);
  return [r, { kind: verdict(r, rows).kind, rows: rows.map((x) => [x.id, x.status, x.required, x.actual, x.parent, x.option, x.mode, x.a_status ?? null, x.b_status ?? null]) }];
})))));
