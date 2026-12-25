/**
 * Monta data/alimentos.json (o que a página carrega) a partir do TACO.json completo.
 *   node data/montar-alimentos.mjs caminho/do/TACO.json
 * O TACO.json vem de https://github.com/marcelosanto/tabela_taco (MIT), transcrição da
 * Tabela Brasileira de Composição de Alimentos, 4ª edição (NEPA/Unicamp).
 *
 * Na TACO: "Tr" é traço e "NA" é não aplicável (os dois viram 0); vazio é não analisado e "*" é em
 * reavaliação (os dois ficam null: desconhecido não é zero). Carboidrato vem de uma subtração e
 * às vezes dá um pouco menos que zero: vira 0.
 */
import fs from 'node:fs';

const CAMPOS = { kcal: ['energy_kcal', 0], proteina: ['protein_g', 1], carbo: ['carbohydrate_g', 1], gordura: ['lipid_g', 1], saturada: ['saturated_g', 1],
  fibra: ['fiber_g', 1], sodio: ['sodium_mg', 0], colesterol: ['cholesterol_mg', 0], potassio: ['potassium_mg', 0], calcio: ['calcium_mg', 0], ferro: ['iron_mg', 1] };

const valor = (v, casas) => {
  if (typeof v === 'number') return Math.max(0, Number(v.toFixed(casas)));
  return ['Tr', 'NA'].includes(v) ? 0 : null;
};
const taco = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const extras = JSON.parse(fs.readFileSync(new URL('./alimentos-extras.json', import.meta.url), 'utf8'));

for (const a of taco) if (a.saturated_g > a.lipid_g) a.saturated_g = null;   // erro da fonte (maminha grelhada): saturada maior que a gordura toda
const linhas = taco
  .map((a) => [a.id, a.description.replace('/10minutos', '').replace('mingnon', 'mignon').replace(/\s+/g, ' ').trim(), ...Object.values(CAMPOS).map(([campo, casas]) => valor(a[campo], casas))])
  .filter((l) => l[2] !== null);               // sem calorias não serve para o diário (leites, iogurte de abacaxi, coco verde)
const ids = new Set(linhas.map((l) => l[0]));
for (const id of Object.keys(extras.medidas)) if (!ids.has(Number(id))) throw new Error('medida de alimento que não existe: ' + id);

const saida = { fonte: 'TACO, 4ª edição (NEPA/Unicamp)', campos: Object.keys(CAMPOS), taco: linhas, extras: extras.alimentos, medidas: extras.medidas };
fs.writeFileSync(new URL('./alimentos.json', import.meta.url), JSON.stringify(saida).replace(/\],\[/g, '],\n[') + '\n');
console.log(`${linhas.length} da TACO (${taco.length - linhas.length} sem calorias ficaram de fora), ${extras.alimentos.length} extras, ${Object.keys(extras.medidas).length} com medida caseira`);
