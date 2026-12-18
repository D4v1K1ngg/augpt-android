/**
 * Anexos do chat: imagens (para o Gemma 4 ver) e arquivos (PDF, Word, texto) que viram fontes da resposta.
 *
 * Tudo fica em Directory.Data/anexos/<id>.*:
 *  - imagem: reduzida para no máximo 1536 px (JPEG), que é o que o modelo usa; e uma miniatura para a tela;
 *  - arquivo: o texto extraído (.txt), para perguntar de novo sobre ele mais tarde na mesma conversa.
 */
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { unzipSync, strFromU8 } from 'fflate';
import { Nativo } from './nativo.js';

const PASTA = 'anexos';
const nativo = Capacitor.isNativePlatform();
const novoId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const TIPOS_ARQUIVO = '.pdf,.txt,.md,.csv,.json,.html,.htm,.docx,.epub,.xml,.log,.srt,.js,.py,.ts,.kt,.java,.c,.cpp';
const LIMITE_MB = 40;
const LIMITE_TEXTO = 400_000; // letras guardadas por arquivo (~100 mil tokens); o agente escolhe os trechos

/** Abre o seletor do Android. tipo: 'camera' | 'imagem' | 'arquivo'. Devolve File[] (vazio se cancelar). */
export function escolher(tipo) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.multiple = tipo !== 'camera';
    i.accept = tipo === 'imagem' || tipo === 'camera' ? 'image/*' : tipo === 'audio' ? 'audio/*,.opus,.ogg,.m4a,.mp3,.wav,.amr' : TIPOS_ARQUIVO;
    if (tipo === 'camera') i.setAttribute('capture', 'environment'); // abre a câmera direto
    i.style.display = 'none';
    i.onchange = () => { resolve([...(i.files || [])]); i.remove(); };
    i.oncancel = () => { resolve([]); i.remove(); };
    document.body.append(i);
    i.click();
  });
}

const ehImagem = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic|bmp)$/i.test(f.name);

/** Prepara um File: imagem ou arquivo de texto. */
export async function preparar(f) {
  if (ehAudio(f)) {
    if (f.size > 150e6) throw new Error(`${f.name} passa de 150 MB.`);
    return prepararAudio(f);
  }
  if (f.size > LIMITE_MB * 1e6) throw new Error(`${f.name} passa de ${LIMITE_MB} MB.`);
  return ehImagem(f) ? prepararImagem(f) : prepararArquivo(f);
}

/* ------------------------------ áudio ------------------------------ */

const ehAudio = (f) => /^audio\//.test(f.type) || /\.(mp3|m4a|aac|ogg|opus|oga|wav|flac|amr|3gp|weba)$/i.test(f.name);

const duracaoTxt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Converte o áudio para WAV 16 kHz mono em pedaços de 30 s (o que o Gemma 4 entende melhor). */
async function converterAudio(id, caminhoAbs) {
  const r = await Nativo.audioPreparar({ caminho: caminhoAbs, pasta: `${PASTA}/${id}`, segundos: 30 });
  const pedacos = Array.from(r.pedacos || []);
  if (!pedacos.length || !(r.duracao > 0.3)) throw new Error('Áudio vazio ou curto demais.');
  return { pedacos, duracao: r.duracao };
}

async function prepararAudio(f) {
  if (!nativo) throw new Error('Áudio só funciona no app instalado.');
  const id = novoId();
  const ext = (f.name.match(/\.(\w+)$/)?.[1] || 'm4a').toLowerCase();
  const caminho = `${PASTA}/${id}.${ext}`;
  // grava o original (para tocar no chat) e converte
  const dados = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = () => rej(new Error('Não consegui ler o áudio.'));
    r.readAsDataURL(f);
  });
  await Filesystem.writeFile({ path: caminho, data: dados, directory: Directory.Data, recursive: true });
  const abs = await caminhoAbsoluto(caminho);
  const { pedacos, duracao } = await converterAudio(id, abs);
  return { tipo: 'audio', id, nome: f.name, caminho, uri: abs, pedacos, duracao, duracaoTxt: duracaoTxt(duracao) };
}

/** Gravação do microfone (WAV do nativo) como anexo. */
export async function deGravacao(caminhoAbs, duracao) {
  const id = novoId();
  const { pedacos } = await converterAudio(id, caminhoAbs);
  const uri = caminhoAbs.startsWith('file://') ? caminhoAbs : `file://${caminhoAbs}`;
  return { tipo: 'audio', id, nome: `Gravação ${duracaoTxt(duracao)}`, caminho: '', uri, pedacos, duracao, duracaoTxt: duracaoTxt(duracao), gravacao: true };
}

/* ------------------------------ imagens ------------------------------ */

async function reduzir(bitmap, maximo, qualidade) {
  const k = Math.min(1, maximo / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bitmap.width * k));
  c.height = Math.max(1, Math.round(bitmap.height * k));
  c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', qualidade);
}

async function prepararImagem(f) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(f, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`Não consegui abrir a imagem ${f.name}.`);
  }
  // 1536 px: com o orçamento máximo de detalhe (1120 tokens) o Gemma 4 aproveita a resolução extra
  const grande = await reduzir(bitmap, 1536, 0.9);
  const miniatura = await reduzir(bitmap, 240, 0.75);
  bitmap.close?.();
  const id = novoId();
  const caminho = `${PASTA}/${id}.jpg`;
  await Filesystem.writeFile({ path: caminho, data: grande.split(',')[1], directory: Directory.Data, recursive: true });
  return { tipo: 'imagem', id, nome: f.name, caminho, miniatura };
}

/** Caminho absoluto (file://…) de uma imagem anexada, para o motor nativo. */
export async function caminhoAbsoluto(caminho) {
  const { uri } = await Filesystem.getUri({ path: caminho, directory: Directory.Data });
  return uri;
}

/* ------------------------------ arquivos ------------------------------ */

let pdfjs = null;
async function carregarPdfjs() {
  if (pdfjs) return pdfjs;
  const base = new URL('pdfjs/', document.baseURI).href;
  const importar = (u) => import(u); // import dinâmico de verdade (fica fora do pacote do app)
  pdfjs = await importar(`${base}pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;
  return pdfjs;
}

async function textoDoPdf(buf) {
  const lib = await carregarPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  const partes = [];
  let total = 0;
  for (let p = 1; p <= doc.numPages && total < LIMITE_TEXTO; p++) {
    const pagina = await doc.getPage(p);
    const tc = await pagina.getTextContent();
    // junta os pedaços respeitando as quebras de linha que o PDF marca
    let t = '';
    for (const it of tc.items) t += it.str + (it.hasEOL ? '\n' : ' ');
    t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (t) { partes.push(`## Página ${p}\n${t}`); total += t.length; }
  }
  const paginas = doc.numPages;
  await doc.destroy();
  if (!partes.length) throw new Error('Esse PDF não tem texto (parece ser só imagem escaneada). Mande as páginas como foto.');
  return { texto: partes.join('\n\n'), paginas };
}

function textoDoDocx(buf) {
  const z = unzipSync(new Uint8Array(buf), { filter: (f) => f.name === 'word/document.xml' });
  const xml = z['word/document.xml'];
  if (!xml) throw new Error('Esse .docx não tem o conteúdo esperado.');
  const s = strFromU8(xml);
  const paragrafos = s.split(/<\/w:p>/).map((p) => {
    const titulo = /<w:pStyle w:val="(Heading|Titulo|Título|Title)/i.test(p);
    const t = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g)].map((m) => (m[1] !== undefined ? m[1] : m[0] === '<w:tab/>' ? '\t' : '\n')).join('');
    return (titulo && t.trim() ? '## ' : '') + t;
  });
  const dec = (x) => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return dec(paragrafos.filter((p) => p.trim()).join('\n\n'));
}

function textoDoHtml(html) {
  const d = new DOMParser().parseFromString(html, 'text/html');
  d.querySelectorAll('script,style,noscript').forEach((e) => e.remove());
  d.querySelectorAll('h1,h2,h3').forEach((h) => { h.textContent = `\n## ${h.textContent.trim()}\n`; });
  return (d.body?.innerText || d.body?.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Texto de um arquivo (PDF, Word, EPUB, HTML, texto). { texto, paginas } */
export async function extrairTexto(f) {
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  let texto = '';
  let paginas = 0;
  if (ext === 'pdf' || f.type === 'application/pdf') ({ texto, paginas } = await textoDoPdf(await f.arrayBuffer()));
  else if (ext === 'docx') texto = textoDoDocx(await f.arrayBuffer());
  else if (ext === 'epub') texto = textoDoEpub(await f.arrayBuffer());
  else if (ext === 'html' || ext === 'htm' || ext === 'xhtml') texto = textoDoHtml(await f.text());
  else if (ext === 'doc') throw new Error('.doc antigo não dá para ler. Salve como .docx ou PDF.');
  else texto = await f.text();
  texto = texto.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
  if (texto.length < 20) throw new Error(`Não achei texto em ${f.name}.`);
  return { texto, paginas };
}

/** EPUB: os capítulos (xhtml) na ordem do sumário (spine). */
function textoDoEpub(buf) {
  const z = unzipSync(new Uint8Array(buf));
  const ler = (n) => (z[n] ? strFromU8(z[n]) : '');
  const container = ler('META-INF/container.xml');
  const opfCaminho = (container.match(/full-path="([^"]+)"/) || [])[1] || Object.keys(z).find((n) => n.endsWith('.opf'));
  const opf = ler(opfCaminho);
  const base = opfCaminho.includes('/') ? opfCaminho.slice(0, opfCaminho.lastIndexOf('/') + 1) : '';
  const itens = Object.fromEntries([...opf.matchAll(/<item\b[^>]*\bid="([^"]+)"[^>]*\bhref="([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const ordem = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map((m) => itens[m[1]]).filter(Boolean);
  const arquivos = ordem.length ? ordem.map((h) => base + decodeURIComponent(h)) : Object.keys(z).filter((n) => /\.x?html?$/.test(n));
  return arquivos.map((n) => textoDoHtml(ler(n))).filter((t) => t.trim()).join('\n\n');
}

async function prepararArquivo(f) {
  let { texto, paginas } = await extrairTexto(f);
  texto = texto.slice(0, LIMITE_TEXTO);
  const id = novoId();
  await Filesystem.writeFile({ path: `${PASTA}/${id}.txt`, data: texto, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
  return { tipo: 'arquivo', id, nome: f.name, letras: texto.length, paginas };
}

/** Texto guardado de um arquivo anexado. */
export async function lerTexto(id) {
  try {
    const r = await Filesystem.readFile({ path: `${PASTA}/${id}.txt`, directory: Directory.Data, encoding: Encoding.UTF8 });
    return String(r.data || '');
  } catch {
    return '';
  }
}

/** Apaga os arquivos de um anexo. */
export async function apagar(a) {
  if (a.tipo === 'audio') {
    if (a.caminho) await Filesystem.deleteFile({ path: a.caminho, directory: Directory.Data }).catch(() => {});
    await Filesystem.rmdir({ path: `${PASTA}/${a.id}`, directory: Directory.Data, recursive: true }).catch(() => {});
    return;
  }
  const p = a.tipo === 'imagem' ? a.caminho : `${PASTA}/${a.id}.txt`;
  await Filesystem.deleteFile({ path: p, directory: Directory.Data }).catch(() => {});
}

export const tamanhoLegivel = (a) => a.tipo === 'audio' ? a.duracaoTxt : (a.paginas ? `${a.paginas} pág.` : a.letras > 1000 ? `${Math.round(a.letras / 1000)} mil letras` : `${a.letras} letras`);
export { nativo };
