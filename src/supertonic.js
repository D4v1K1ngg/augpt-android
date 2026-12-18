/**
 * A voz do AuGPT (Supertonic 3), a mesma do desktop (src/fala/voz.js): os mesmos arquivos e revisão do
 * Hugging Face, o mesmo preparo do texto (fonemas-pt-br.js → textoParaLer) e os mesmos ajustes de ouvido
 * (M1 a 1,05×, F1 a 1,0×, 8 passos, pausas aparadas — esses dois últimos no lado nativo, Supertonic.kt).
 *
 * Aqui: instalar (DownloadManager + SHA-256), estado, e transformar texto em trechos de ids para o nativo.
 */
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Nativo } from './nativo.js';
import { nativo } from './motor.js';
import { avisar } from './estado.js';
import { textoParaLer } from './fala/fonemas-pt-br.js';

const REV = '3cadd1ee6394adea1bd021217a0e650ede09a323';
const HF = `https://huggingface.co/Supertone/supertonic-3/resolve/${REV}`;
const PASTA = 'voz/supertonic';
const ARQUIVOS = [
  { nome: 'onnx/tts.json', bytes: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
  { nome: 'onnx/unicode_indexer.json', bytes: 277676, sha256: '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f' },
  { nome: 'onnx/duration_predictor.onnx', bytes: 3700147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
  { nome: 'onnx/text_encoder.onnx', bytes: 36416150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
  { nome: 'onnx/vector_estimator.onnx', bytes: 256534781, sha256: '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c' },
  { nome: 'onnx/vocoder.onnx', bytes: 101424195, sha256: '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba' },
  { nome: 'voice_styles/M1.json', bytes: 291748, sha256: 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b' },
  { nome: 'voice_styles/F1.json', bytes: 292046, sha256: 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2' },
];
// baixadas só quando escolhidas (~290 KB cada)
const ESTILOS_A_MAIS = [
  { nome: 'voice_styles/M5.json', bytes: 291469, sha256: 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2' },
  { nome: 'voice_styles/F5.json', bytes: 291479, sha256: '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d' },
];
export const TAMANHO_MB = Math.round(ARQUIVOS.reduce((s, a) => s + a.bytes, 0) / 1e6);

// a velocidade de cada voz é a que o Davi aprovou ouvindo (09/12); o ajuste da tela multiplica por cima
export const VOZES = {
  M1: { nome: 'Masculina', velocidade: 1.05 },
  F1: { nome: 'Feminina', velocidade: 1.0 },
  M5: { nome: 'Masculina 2', velocidade: 1.0, sobDemanda: true },
  F5: { nome: 'Feminina 2', velocidade: 1.0, sobDemanda: true },
};

/* ------------------------------ arquivos ------------------------------ */

async function tamanho(nome) {
  try { return (await Filesystem.stat({ path: `${PASTA}/${nome}`, directory: Directory.External })).size; } catch { return -1; }
}

export async function instalada() {
  if (!nativo) return false;
  const t = await Promise.all(ARQUIVOS.map((a) => tamanho(a.nome)));
  return t.every((b, i) => b === ARQUIVOS[i].bytes);
}

let instalando = null; // { bytes, total, texto }
export const progressoInstalacao = () => instalando;

async function baixarUm(a, aoAndar) {
  const { id } = await Nativo.baixarIniciar({ url: `${HF}/${a.nome}`, arquivo: a.nome, pasta: PASTA, titulo: `voz (${a.nome.split('/').pop()})`, dadosMoveis: true });
  for (;;) {
    await new Promise((r) => setTimeout(r, 700));
    const e = await Nativo.baixarEstado({ id });
    if (e.estado === 'ok') break;
    if (e.estado === 'falhou' || e.estado === 'sumiu') throw new Error(`falha ao baixar ${a.nome}: ${e.motivo || e.estado}`);
    aoAndar(e.bytes);
  }
  const { sha256 } = await Nativo.sha256Arquivo({ caminho: `${PASTA}/${a.nome}.parcial` });
  if (sha256 !== a.sha256) {
    await Filesystem.deleteFile({ path: `${PASTA}/${a.nome}.parcial`, directory: Directory.External }).catch(() => {});
    throw new Error(`${a.nome} chegou corrompido (SHA-256 diferente). Tente de novo.`);
  }
  await Filesystem.deleteFile({ path: `${PASTA}/${a.nome}`, directory: Directory.External }).catch(() => {});
  await Filesystem.rename({ from: `${PASTA}/${a.nome}.parcial`, to: `${PASTA}/${a.nome}`, directory: Directory.External, toDirectory: Directory.External });
}

/** Baixa e confere o que falta (o que já está certo não baixa de novo). */
export async function instalar() {
  if (!nativo) throw new Error('A voz Supertonic só funciona no app instalado.');
  if (instalando) return;
  const faltam = [];
  for (const a of ARQUIVOS) if ((await tamanho(a.nome)) !== a.bytes) faltam.push(a);
  const total = faltam.reduce((s, a) => s + a.bytes, 0);
  let feitos = 0;
  instalando = { bytes: 0, total, texto: 'Começando…' };
  avisar('voz');
  try {
    // os grandes por último: os pequenos terminam logo e o progresso fica fiel
    for (const a of faltam.sort((x, y) => x.bytes - y.bytes)) {
      await baixarUm(a, (b) => {
        instalando = { bytes: feitos + b, total, texto: `${Math.round(((feitos + b) / total) * 100)}% · ${Math.round((feitos + b) / 1e6)} de ${Math.round(total / 1e6)} MB` };
        avisar('voz');
      });
      feitos += a.bytes;
    }
  } finally {
    instalando = null;
    avisar('voz');
  }
}

export async function apagar() {
  await Nativo.supertonicLiberar().catch(() => {});
  await Filesystem.rmdir({ path: PASTA, directory: Directory.External, recursive: true }).catch(() => {});
  indice = null;
  avisar('voz');
}

/** Estilo de voz que ainda não está no celular (M5/F5): baixa na hora (~290 KB). */
export async function garantirEstilo(voz) {
  const a = ESTILOS_A_MAIS.find((x) => x.nome === `voice_styles/${voz}.json`);
  if (!a || (await tamanho(a.nome)) === a.bytes) return;
  await baixarUm(a, () => {});
}

/* ------------------------------ texto → trechos de ids ------------------------------ */

let indice = null;
async function carregarIndice() {
  if (indice) return indice;
  const r = await Filesystem.readFile({ path: `${PASTA}/onnx/unicode_indexer.json`, directory: Directory.External, encoding: Encoding.UTF8 });
  indice = JSON.parse(r.data);
  return indice;
}

/** A resposta (markdown) vira texto corrido; com `maximo`, corta nas primeiras frases e avisa que o resto está na tela. */
export function textoCorrido(markdown, maximo = 0) {
  let t = String(markdown || '')
    .split(/\n-{3,}\s*\n/)[0]
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/\[\d+\]/g, '')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_`~>]/g, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.(\s*\.)+/g, '.')
    .replace(/:\./g, ':')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
  if (!maximo || t.length <= maximo) return t;
  let dito = '';
  for (const f of t.split(/(?<=[.!?…])\s+/)) {
    if ((dito + f).length > maximo && dito) break;
    dito += `${f} `;
  }
  return `${dito.trim()} Os detalhes estão na tela.`;
}

function frasesParaFalar(texto) {
  const saida = [];
  for (let f of String(texto || '').split(/(?<=[.!?…])\s+/).map((x) => x.trim()).filter(Boolean)) {
    while (f.length > 300) {
      const corte = Math.max(f.lastIndexOf('; ', 300), f.lastIndexOf(', ', 300), f.lastIndexOf(' ', 280));
      saida.push(f.slice(0, corte > 60 ? corte + 1 : 300).trim());
      f = f.slice(corte > 60 ? corte + 1 : 300).trim();
    }
    if (f) saida.push(f);
  }
  return saida;
}

/** Igual ao desktop: o 1º trecho curto (~40 letras) para a voz começar logo, o 2º médio, depois até 300. */
export function trechosParaFalar(texto, maximo = 300) {
  const frases = frasesParaFalar(texto);
  const saida = [];
  if (frases.length) {
    let primeiro = frases.shift();
    while (primeiro.length < 40 && frases.length) primeiro = `${primeiro} ${frases.shift()}`;
    saida.push(primeiro);
  }
  let atual = '';
  for (const f of frases) {
    const limite = saida.length === 1 ? Math.min(160, maximo) : maximo;
    if (atual && atual.length + 1 + f.length > limite) { saida.push(atual); atual = ''; }
    atual = atual ? `${atual} ${f}` : f;
  }
  if (atual) saida.push(atual);
  return saida;
}

/** O texto como o modelo espera (pré-processamento do código oficial): NFKD e a etiqueta do idioma. */
export function textoDoModelo(texto, idioma = 'pt') {
  let t = String(texto || '').normalize('NFKD').replace(/\p{Extended_Pictographic}/gu, '');
  for (const [de, para] of [['–', '-'], ['‑', '-'], ['—', '-'], ['_', ' '], ['“', '"'], ['”', '"'], ['‘', "'"], ['’', "'"], ['´', "'"], ['`', "'"], ['[', ' '], [']', ' '], ['|', ' '], ['/', ' '], ['#', ' '], ['→', ' '], ['←', ' ']]) t = t.split(de).join(para);
  t = t.replace(/[♥☆♡©\\]/g, '').replace(/ ([,.!?;:'])/g, '$1').replace(/"{2,}/g, '"').replace(/'{2,}/g, "'").replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'")\]}…]$/.test(t)) t += '.';
  return `<${idioma}>${t}</${idioma}>`;
}

/* ------------------------------ falar ------------------------------ */

let seq = 0;
let ultimaMedida = null;
/** Quanto tempo a geração levou por segundo de fala (rtf < 1 = mais rápido que a fala). */
export const medida = () => ultimaMedida;
let fimAtual = null;
let ouvinte = null;

/**
 * Fala o texto (markdown) com a voz escolhida. Resolve quando termina (ou é interrompida).
 * resumo: corta em ~450 letras (leitura automática); sem resumo lê tudo.
 */
export async function falar(markdown, { voz = 'M1', velocidade = 1, resumo = false } = {}) {
  await parar();
  const idx = await carregarIndice();
  await garantirEstilo(voz);
  const texto = textoCorrido(markdown, resumo ? 450 : 0);
  const trechos = trechosParaFalar(texto)
    .map((f) => textoParaLer(f).trim())
    .filter((f) => /[\p{L}\p{N}]/u.test(f))
    .map((f) => [...textoDoModelo(f)].map((c) => idx[c.charCodeAt(0)] ?? 0));
  if (!trechos.length) return;
  const id = `v${++seq}`;
  const vel = (VOZES[voz] || VOZES.M1).velocidade * Math.min(1.3, Math.max(0.8, Number(velocidade) || 1));
  ouvinte ||= await Nativo.addListener('vozEstado', (d) => {
    if (d.estado === 'erro') console.warn('[supertonic]', d.erro);
    if (d.rtf > 0) ultimaMedida = { rtf: d.rtf, quando: Date.now() };
    if ((d.estado === 'fim' || d.estado === 'erro') && fimAtual?.id === d.id) { fimAtual.ok(d.erro); fimAtual = null; }
    if (d.estado === 'parado' && fimAtual?.id === d.id) { fimAtual.ok(); fimAtual = null; }
  });
  const fim = new Promise((ok) => { fimAtual = { id, ok }; });
  await Nativo.supertonicFalar({ trechos, voz, velocidade: vel, id });
  const erro = await fim;
  if (erro) throw new Error(erro);
}

export async function parar() {
  if (!nativo) return;
  await Nativo.supertonicParar().catch(() => {});
}

/** Carrega os modelos na memória antes da primeira fala (~1 s). */
export const preCarregar = () => Nativo.supertonicCarregar({ threads: 4 });
