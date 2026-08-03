#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${SITES_ENV_READY:-}" != "1" ]]; then
  exec "${script_dir}/sites-env.sh" -- "$0" "$@"
fi

worker="${SITES_PROJECT_ROOT}/dist/server/index.js"
hosting="${SITES_PROJECT_ROOT}/dist/.openai/hosting.json"
client_assets="${SITES_PROJECT_ROOT}/dist/client/assets"

[[ -f "${worker}" ]] || {
  echo "Missing Sites Worker entry: dist/server/index.js" >&2
  exit 66
}
[[ -f "${hosting}" ]] || {
  echo "Missing packaged Sites manifest: dist/.openai/hosting.json" >&2
  exit 66
}

worker_assets=("${client_assets}"/pdf.worker-*.mjs)
[[ -e "${worker_assets[0]}" ]] || {
  echo "Missing bundled PDF.js browser worker." >&2
  exit 66
}
rg -q 'GlobalWorkerOptions\.workerSrc' "${client_assets}"/*.js || {
  echo "Client bundle does not configure the PDF.js worker URL." >&2
  exit 66
}

qpdf_wasm_assets=("${client_assets}"/qpdf-*.wasm)
[[ -e "${qpdf_wasm_assets[0]}" ]] || {
  echo "Missing bundled qpdf security WebAssembly runtime." >&2
  exit 66
}
rg -l -q 'qpdf worker requires qpdfJsUrl' "${client_assets}"/*.js >/dev/null || {
  echo "Missing bundled qpdf browser worker." >&2
  exit 66
}
rg -q 'qpdf-.*\.wasm' "${client_assets}"/*.js || {
  echo "Client bundle does not reference the qpdf WebAssembly runtime." >&2
  exit 66
}

node --input-type=module - "${worker}" "${hosting}" <<'NODE'
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const [workerPath, hostingPath] = process.argv.slice(2);
JSON.parse(await readFile(hostingPath, "utf8"));

const workerUrl = pathToFileURL(workerPath);
workerUrl.searchParams.set("sites-validation", `${process.pid}-${Date.now()}`);
const worker = await import(workerUrl.href);
if (!worker.default || typeof worker.default.fetch !== "function") {
  throw new Error("dist/server/index.js must have an ESM default export with fetch(request, env, ctx)");
}
NODE

echo "Validated Sites artifact: server entry, hosting manifest, PDF.js worker, and qpdf security runtime are present."
