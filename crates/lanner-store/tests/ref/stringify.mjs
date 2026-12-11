// stdin: one raw JSON text per line. stdout: JSON.stringify(JSON.parse(line)) per line.
import { readFileSync } from "node:fs";
for (const line of readFileSync(0, "utf8").split("\n")) if (line) console.log(JSON.stringify(JSON.parse(line)));
