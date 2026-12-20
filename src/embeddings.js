/**
 * EmbeddingGemma 300M (opcional, ~230 MB): escolhe os trechos das páginas pelo SENTIDO da pergunta, não só pelas
 * palavras. É o mesmo modelo e os mesmos prefixos do AuGPT desktop (src/agent/embed-paginas.js), onde ele levou o
 * trecho certo para os 5 primeiros em 29 de 31 perguntas (contra 19 com palavras exatas).
 *
 * O tokenizador roda aqui (@huggingface/tokenizers, conferido igual ao tokenizers do Rust); o modelo roda no
 * nativo (Embeddings.kt, ONNX Runtime).
 *
 * Sem ele, mas com o EmbeddingGemma 2 baixado (Busca de mídia), notas, memória, conversas e trechos da pesquisa
 * usam o EG2: um download só serve para tudo. A Biblioteca guarda ids do tokenizador do 300M, então segue nele.
 */
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Tokenizer } from '@huggingface/tokenizers';
import { Nativo } from './nativo.js';
import { cfg as ajustes } from './estado.js';
import { nativo } from './motor.js';
import { avisar } from './estado.js';
import { Ferramentas } from './ferramentas.js';
import * as emb2 from './emb2.js';

const HF = 'https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX/resolve/main';
const PASTA = 'pesquisa/embeddinggemma';
const ARQUIVOS = [
  { nome: 'tokenizer_config.json', mb: 1.2 },
  { nome: 'tokenizer.json', mb: 33 },
  { nome: 'onnx/model_q4.onnx', mb: 0.5 },
  { nome: 'onnx/model_q4.onnx_data', mb: 197 },
];
export const TAMANHO_MB = Math.round(ARQUIVOS.reduce((s, a) => s + a.mb, 0));

// prefixos com que o embeddinggemma foi treinado (os mesmos do desktop)
const PREFIXO_CONSULTA = 'task: search result | query: ';
const prefixoTexto = (titulo) => `title: ${titulo || 'none'} | text: `;

async function existe(nome) {
  try { return (await Filesystem.stat({ path: `${PASTA}/${nome}`, directory: Directory.External })).size > 0; } catch { return false; }
}

export async function instalado() {
  if (!nativo) return false;
  return (await Promise.all(ARQUIVOS.map((a) => existe(a.nome)))).every(Boolean);
}

let instalando = null;
export const progressoInstalacao = () => instalando;

export async function instalar() {
  if (!nativo) throw new Error('A pesquisa melhorada só funciona no app instalado.');
  if (instalando) return;
  const faltam = [];
  for (const a of ARQUIVOS) if (!(await existe(a.nome))) faltam.push(a);
  const total = faltam.reduce((s, a) => s + a.mb * 1e6, 0);
  let feitos = 0;
  instalando = { bytes: 0, total, texto: 'Começando…' };
  avisar('embeddings');
  try {
    for (const a of faltam) {
      const { id } = await Nativo.baixarIniciar({ url: `${HF}/${a.nome}`, arquivo: a.nome, pasta: PASTA, titulo: `pesquisa (${a.nome.split('/').pop()})`, dadosMoveis: true });
      let tamanho = a.mb * 1e6;
      for (;;) {
        await new Promise((r) => setTimeout(r, 700));
        const e = await Nativo.baixarEstado({ id });
        if (e.estado === 'ok') { tamanho = e.total > 0 ? e.total : tamanho; break; }
        if (e.estado === 'falhou' || e.estado === 'sumiu') throw new Error(`falha ao baixar ${a.nome}: ${e.motivo || e.estado}`);
        instalando = { bytes: feitos + e.bytes, total, texto: `${Math.round(((feitos + e.bytes) / total) * 100)}% · ${Math.round((feitos + e.bytes) / 1e6)} de ${Math.round(total / 1e6)} MB` };
        avisar('embeddings');
      }
      await Filesystem.deleteFile({ path: `${PASTA}/${a.nome}`, directory: Directory.External }).catch(() => {});
      await Filesystem.rename({ from: `${PASTA}/${a.nome}.parcial`, to: `${PASTA}/${a.nome}`, directory: Directory.External, toDirectory: Directory.External });
      feitos += tamanho;
    }
  } finally {
    instalando = null;
    avisar('embeddings');
  }
}

export async function apagar() {
  await Nativo.embedLiberar().catch(() => {});
  await Filesystem.rmdir({ path: PASTA, directory: Directory.External, recursive: true }).catch(() => {});
  tokenizador = null;
  avisar('embeddings');
}

/* ------------------------------ uso ------------------------------ */

let tokenizador = null;
async function carregarTokenizador() {
  if (tokenizador) return tokenizador;
  // pelo servidor local do Capacitor (streaming), sem passar 33 MB pela ponte JS↔nativo
  const url = async (nome) => Capacitor.convertFileSrc((await Filesystem.getUri({ path: `${PASTA}/${nome}`, directory: Directory.External })).uri);
  const [json, cfg] = await Promise.all([
    fetch(await url('tokenizer.json')).then((r) => r.json()),
    fetch(await url('tokenizer_config.json')).then((r) => r.json()),
  ]);
  tokenizador = new Tokenizer(json, cfg);
  return tokenizador;
}

let disponivelCache = null;
let motorCache = null; // 'eg1' | 'eg2' | 'nenhum'
let motorVisto = 0;
/** Qual modelo de sentido usar no texto: o 300M (mais rápido) se baixado; senão o EG2 da Busca de mídia. */
export async function motor() {
  if (ajustes.embeddings === false) return null; // desligado pelo usuário em Ajustes → Pesquisa
  if (motorCache && motorCache !== 'nenhum') return motorCache;
  if (motorCache === 'nenhum' && Date.now() - motorVisto < 60000) return null; // sem nenhum: olha de novo a cada minuto
  motorVisto = Date.now();
  if (await instalado()) motorCache = 'eg1';
  else motorCache = nativo && (await emb2.estado().catch(() => ({}))).instalado ? 'eg2' : 'nenhum';
  if (motorCache === 'nenhum') disponivelCache = null;
  return motorCache === 'nenhum' ? null : motorCache;
}
/** Pronto para usar? (algum dos dois; o resultado fica guardado até instalar/apagar) */
export async function disponivel() {
  if (ajustes.embeddings === false) return false;
  if (disponivelCache !== null) return disponivelCache;
  const m = await motor();
  if (m) disponivelCache = true; // "não tem" não fica guardado: o EG2 pode terminar de baixar
  return !!m;
}
export const esquecerDisponibilidade = () => { disponivelCache = null; motorCache = null; };

/** Tira o modelo da memória (ao desligar em Ajustes). */
export async function liberar() {
  await Nativo.embedLiberar().catch(() => {});
}

/** Pré-carrega tokenizador e modelo (para a primeira pesquisa não esperar). */
export async function preCarregar() {
  if ((await motor()) !== 'eg1') return; // o EG2 carrega na primeira busca
  await Promise.all([carregarTokenizador(), Nativo.embedCarregar({ threads: 4 })]);
}

/**
 * Nota de semelhança (cosseno, -1…1) da pergunta com cada texto.
 * textos: [{ texto, titulo }]
 */
export async function pontuar(pergunta, textos) {
  if ((await motor()) === 'eg2') return pontuarEg2(pergunta, textos);
  const tk = await carregarTokenizador();
  const ids = (t) => tk.encode(t).ids;
  const consulta = ids(PREFIXO_CONSULTA + pergunta);
  const lista = textos.map((t) => ids(prefixoTexto(t.titulo) + t.texto).slice(0, 256));
  const r = await Nativo.embedPontuar({ consulta, textos: lista });
  return r.notas;
}

// vetores do EG2 já calculados (notas e fatos da memória se repetem a cada pergunta)
const vetoresEg2 = new Map();
const MAX_GUARDADOS = 600;
export const formatoEg2 = (t) => prefixoTexto(t.titulo) + String(t.texto).slice(0, 2000);
export const consultaEg2 = (pergunta) => PREFIXO_CONSULTA + pergunta;
export function cosseno(a, b) {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}
async function pontuarEg2(pergunta, textos) {
  const formatos = textos.map(formatoEg2);
  const faltam = [...new Set(formatos.filter((f) => !vetoresEg2.has(f)))];
  let vetores;
  try {
    ({ vetores } = await Ferramentas.emb2Textos({ textos: [consultaEg2(pergunta), ...faltam] }));
  } catch (e) {
    esquecerDisponibilidade(); // apagado na Busca de mídia, por exemplo
    throw e;
  }
  faltam.forEach((f, i) => vetoresEg2.set(f, vetores[i + 1]));
  while (vetoresEg2.size > MAX_GUARDADOS) vetoresEg2.delete(vetoresEg2.keys().next().value);
  return formatos.map((f) => cosseno(vetores[0], vetoresEg2.get(f)));
}

/** ids dos trechos de um documento (formato de documento do EmbeddingGemma), cortados em 256 tokens. */
export async function tokenizar(textos, titulo) {
  const tk = await carregarTokenizador();
  return textos.map((t) => tk.encode(prefixoTexto(titulo) + t).ids.slice(0, 256));
}

/** ids de uma pergunta (formato de consulta do EmbeddingGemma). */
export async function tokenizarConsulta(pergunta) {
  const tk = await carregarTokenizador();
  return tk.encode(PREFIXO_CONSULTA + pergunta).ids.slice(0, 256);
}
