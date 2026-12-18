/**
 * Identificação melhorada (opcional, ~210 MB): MobileCLIP S2, um modelo que põe foto e texto no mesmo espaço.
 * Confere as hipóteses do Gemma ("foto de castanha-do-pará" × "foto de batata assada") e compara a foto com
 * imagens de referência achadas na web. Roda no nativo (Clip.kt, ONNX Runtime); o tokenizador roda aqui.
 */
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Tokenizer } from '@huggingface/tokenizers';
import { Nativo } from './nativo.js';
import { cfg as ajustes, avisar } from './estado.js';

const nativo = Capacitor.isNativePlatform();
const HF = 'https://huggingface.co/Xenova/mobileclip_s2/resolve/main';
const PASTA = 'visao/mobileclip';
const ARQUIVOS = [
  { nome: 'tokenizer_config.json', mb: 0.01 },
  { nome: 'tokenizer.json', mb: 3.6 },
  { nome: 'preprocessor_config.json', mb: 0.01, opcional: true },
  { nome: 'onnx/text_model_uint8.onnx', mb: 64.1 },
  { nome: 'onnx/vision_model.onnx', mb: 143 },
];
export const TAMANHO_MB = Math.round(ARQUIVOS.reduce((s, a) => s + a.mb, 0));

async function existe(nome) {
  try { return (await Filesystem.stat({ path: `${PASTA}/${nome}`, directory: Directory.External })).size > 0; } catch { return false; }
}

export async function instalado() {
  if (!nativo) return false;
  return (await Promise.all(ARQUIVOS.filter((a) => !a.opcional).map((a) => existe(a.nome)))).every(Boolean);
}

let instalando = null;
export const progressoInstalacao = () => instalando;

export async function instalar() {
  if (!nativo) throw new Error('A identificação melhorada só funciona no app instalado.');
  if (instalando) return;
  const faltam = [];
  for (const a of ARQUIVOS) if (!(await existe(a.nome))) faltam.push(a);
  const total = faltam.reduce((s, a) => s + a.mb * 1e6, 0);
  let feitos = 0;
  instalando = { bytes: 0, total, texto: 'Começando…' };
  avisar('visao');
  try {
    for (const a of faltam) {
      const { id } = await Nativo.baixarIniciar({ url: `${HF}/${a.nome}`, arquivo: a.nome, pasta: PASTA, titulo: `identificação (${a.nome.split('/').pop()})`, dadosMoveis: true });
      let tamanho = a.mb * 1e6;
      let falhou = false;
      for (;;) {
        await new Promise((r) => setTimeout(r, 700));
        const e = await Nativo.baixarEstado({ id });
        if (e.estado === 'ok') { tamanho = e.total > 0 ? e.total : tamanho; break; }
        if (e.estado === 'falhou' || e.estado === 'sumiu') {
          if (a.opcional) { falhou = true; break; }
          throw new Error(`falha ao baixar ${a.nome}: ${e.motivo || e.estado}`);
        }
        instalando = { bytes: feitos + e.bytes, total, texto: `${Math.round(((feitos + e.bytes) / total) * 100)}% · ${Math.round((feitos + e.bytes) / 1e6)} de ${Math.round(total / 1e6)} MB` };
        avisar('visao');
      }
      if (!falhou) {
        await Filesystem.deleteFile({ path: `${PASTA}/${a.nome}`, directory: Directory.External }).catch(() => {});
        await Filesystem.rename({ from: `${PASTA}/${a.nome}.parcial`, to: `${PASTA}/${a.nome}`, directory: Directory.External, toDirectory: Directory.External });
      }
      feitos += tamanho;
    }
  } finally {
    instalando = null;
    disponivelCache = null;
    avisar('visao');
  }
}

export async function apagar() {
  await Nativo.clipLiberar().catch(() => {});
  await Filesystem.rmdir({ path: PASTA, directory: Directory.External, recursive: true }).catch(() => {});
  tokenizador = null;
  disponivelCache = null;
  avisar('visao');
}

let disponivelCache = null;
export async function disponivel() {
  if (ajustes.identificar === false) return false;
  if (disponivelCache !== null) return disponivelCache;
  disponivelCache = await instalado();
  return disponivelCache;
}

export async function liberar() {
  await Nativo.clipLiberar().catch(() => {});
}

let tokenizador = null;
async function carregarTokenizador() {
  if (tokenizador) return tokenizador;
  const url = async (nome) => Capacitor.convertFileSrc((await Filesystem.getUri({ path: `${PASTA}/${nome}`, directory: Directory.External })).uri);
  const [json, cfg] = await Promise.all([
    fetch(await url('tokenizer.json')).then((r) => r.json()),
    fetch(await url('tokenizer_config.json')).then((r) => r.json()),
  ]);
  tokenizador = new Tokenizer(json, cfg);
  return tokenizador;
}

/**
 * Compara a foto com textos e com imagens de referência.
 * Devolve { texto: [cosseno], imagens: [[cosseno | -2]] }.
 */
export async function comparar(foto, textos, urls = []) {
  const tk = await carregarTokenizador();
  const ids = textos.map((t) => tk.encode(t.toLowerCase()).ids.slice(0, 77));
  return Nativo.clipPontuar({ foto, textos: ids, urls });
}

/** Tokens do CLIP para um texto (busca na galeria). */
export async function idsTexto(t) {
  const tk = await carregarTokenizador();
  return tk.encode(String(t).toLowerCase()).ids.slice(0, 77);
}

/** Probabilidades (softmax) a partir dos cossenos, com a escala do CLIP (100). */
export function probabilidades(cossenos, escala = 100) {
  const v = cossenos.map((c) => (c > -1.5 ? c * escala : -Infinity));
  const m = Math.max(...v);
  const e = v.map((x) => (Number.isFinite(x) ? Math.exp(x - m) : 0));
  const s = e.reduce((a, b) => a + b, 0) || 1;
  return e.map((x) => x / s);
}

/**
 * Texto visível na foto (OCR do ML Kit, no aparelho). Vazio se não tiver texto ou fora do app.
 * Marcas, rótulos e botões são a pista mais forte para o modelo pequeno acertar o que é.
 */
export async function lerTextoDaFoto(caminho) {
  if (!nativo || !caminho) return '';
  try {
    const r = await Nativo.ocrImagem({ caminho });
    return Array.from(r.linhas || []).map((l) => String(l).trim()).filter((l) => l.length > 1).slice(0, 60).join(' | ').slice(0, 1200);
  } catch (e) {
    console.warn('[ocr]', e);
    return '';
  }
}
