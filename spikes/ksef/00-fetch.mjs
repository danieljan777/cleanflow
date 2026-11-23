// Krok 0: pobiera publiczne schematy XSD z oficjalnego repozytorium MF (CIRFMF/ksef-api) do .cache/.
// Schemat FA(3) importuje typy bazowe po adresie http – podmieniamy go na lokalny plik, żeby walidacja
// (xmllint --nonet) nie zależała od sieci.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE, ensureDir } from "./lib.mjs";

const RAW = "https://raw.githubusercontent.com/CIRFMF/ksef-api/main";
const FILES = [
  ["faktury/schemy/FA/schemat_FA(3)_v1-0E.xsd", "fa3/schemat_FA3.xsd"],
  ["faktury/schemy/FA/bazowe/StrukturyDanych_v10-0E.xsd", "fa3/StrukturyDanych_v10-0E.xsd"],
  [
    "faktury/schemy/FA/bazowe/ElementarneTypyDanych_v10-0E.xsd",
    "fa3/ElementarneTypyDanych_v10-0E.xsd",
  ],
  ["faktury/schemy/FA/bazowe/KodyKrajow_v10-0E.xsd", "fa3/KodyKrajow_v10-0E.xsd"],
  ["auth/schemy/schemat_auth_v2-1.xsd", "auth/schemat_auth_v2-1.xsd"],
];

for (const [remote, local] of FILES) {
  const url = `${RAW}/${remote.replace("(", "%28").replace(")", "%29")}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  let text = await res.text();
  if (local === "fa3/schemat_FA3.xsd") {
    text = text.replace(
      /schemaLocation="http:\/\/crd\.gov\.pl\/[^"]*\/(StrukturyDanych_v10-0E\.xsd)"/,
      'schemaLocation="$1"',
    );
  }
  const path = join(ensureDir(join(CACHE, local.split("/")[0])), local.split("/")[1]);
  writeFileSync(path, text);
  console.log(`ok ${local} (${text.length} znaków)`);
}
