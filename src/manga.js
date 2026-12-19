/**
 * Mangá: lê o texto de cada página (OCR com posição), junta em balões, traduz e calcula onde
 * apagar o original e como escrever a tradução dentro do balão. O desenho fica em ui/manga.js.
 *
 * Cada página traduzida vira um JSON ao lado da imagem (p0001.json), então reabrir não traduz de novo.
 */
import { Capacitor } from '@capacitor/core';
import { Ferramentas, nativo } from './ferramentas.js';
import * as motor from './motor.js';

const VERSAO = 3;
const CHAVE = 'augpt.mangas';

/* ------------------------------ capítulos salvos ------------------------------ */

const lerLista = () => { try { return JSON.parse(localStorage.getItem(CHAVE) || '[]'); } catch { return []; } };
const gravarLista = (l) => { try { localStorage.setItem(CHAVE, JSON.stringify(l)); } catch { /* cheio */ } };

export const capitulos = () => lerLista().sort((a, b) => (b.lido || b.criado) - (a.lido || a.criado));
export const capitulo = (id) => lerLista().find((c) => c.id === id);

export function registrar(r) {
  const cap = { id: r.id, titulo: r.titulo, paginas: r.paginas, tamanhos: r.tamanhos || [], ultima: 0, criado: Date.now(), lido: Date.now() };
  gravarLista([cap, ...lerLista().filter((c) => c.id !== cap.id)]);
  return cap;
}

export function marcarLido(id, pagina) {
  const l = lerLista();
  const c = l.find((x) => x.id === id);
  if (!c) return;
  c.ultima = pagina;
  c.lido = Date.now();
  gravarLista(l);
}

export async function apagar(id) {
  gravarLista(lerLista().filter((c) => c.id !== id));
  if (nativo) await Ferramentas.mangaApagar({ id }).catch(() => {});
}

/** URL que o WebView consegue abrir para um caminho de página. */
export const urlDe = (caminho) => (nativo && caminho.startsWith('/') ? Capacitor.convertFileSrc(`file://${caminho}`) : caminho);
const jsonDe = (caminho) => caminho.replace(/\.(jpe?g|png|webp)$/i, '.json');

/* ------------------------------ importar ------------------------------ */

export async function escolher(aoEstado) {
  const ouvinte = await Ferramentas.addListener?.('mangaEstado', (d) => aoEstado?.(d.texto)).catch?.(() => null);
  try {
    return registrar(await Ferramentas.mangaEscolher());
  } finally {
    ouvinte?.remove?.();
  }
}

export async function importarCaminhos(caminhos, aoEstado) {
  const ouvinte = await Ferramentas.addListener?.('mangaEstado', (d) => aoEstado?.(d.texto)).catch?.(() => null);
  try {
    return registrar(await Ferramentas.mangaImportar({ caminhos }));
  } finally {
    ouvinte?.remove?.();
  }
}

/* ------------------------------ balões ------------------------------ */

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const LETRA = /\p{L}/u;

function uniao(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Blocos do OCR → balões (junta blocos do mesmo balão, descarta ruído). */
export function agrupar(blocos, idioma) {
  const cjk = ['ja', 'ko', 'zh'].includes(idioma);
  let lista = blocos
    .map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, linhas: (b.linhas?.length ? b.linhas : [{ t: b.t, x: b.x, y: b.y, w: b.w, h: b.h }]).filter((l) => String(l.t || '').trim()) }))
    .filter((b) => b.linhas.length);
  // altura típica de linha (para saber o que é "perto")
  const alturas = lista.flatMap((b) => b.linhas.map((l) => (cjk && l.h > l.w * 1.6 ? l.w : l.h))).sort((a, b) => a - b);
  const linhaTipica = alturas[Math.floor(alturas.length / 2)] || 20;

  let juntou = true;
  while (juntou) {
    juntou = false;
    for (let i = 0; i < lista.length && !juntou; i++) {
      for (let j = i + 1; j < lista.length && !juntou; j++) {
        const a = lista[i];
        const b = lista[j];
        const sobreX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const sobreY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        const vaoY = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
        const vaoX = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
        const empilhados = sobreX > Math.min(a.w, b.w) * 0.3 && vaoY < linhaTipica * 0.8;
        const ladoALado = cjk && sobreY > Math.min(a.h, b.h) * 0.5 && vaoX < linhaTipica * 0.8; // colunas verticais
        if (empilhados || ladoALado) {
          lista[i] = { ...uniao(a, b), linhas: [...a.linhas, ...b.linhas] };
          lista.splice(j, 1);
          juntou = true;
        }
      }
    }
  }

  const baloes = [];
  for (const b of lista) {
    const vertical = cjk && b.linhas.every((l) => l.h > l.w * 1.4);
    // ordem das linhas: de cima para baixo (horizontal) ou da direita para a esquerda (vertical)
    const linhas = [...b.linhas].sort((p, q) => (vertical ? q.x - p.x : p.y - q.y || p.x - q.x));
    let texto = '';
    for (const l of linhas) {
      const t = String(l.t).trim();
      if (cjk) texto += t;
      else if (texto.endsWith('-') && !texto.endsWith(' -')) texto = texto.slice(0, -1) + t;
      else texto += (texto ? ' ' : '') + t;
    }
    texto = texto.replace(/\s+/g, ' ').trim();
    const letras = [...texto].filter((c) => LETRA.test(c)).length;
    if (!cjk && (letras < 2 || letras / texto.length < 0.45)) continue; // números de página, efeitos soltos, ruído
    if (cjk && !CJK.test(texto) && letras < 2) continue;
    const maiusculas = !cjk && letras >= 2 && texto.replace(/[^\p{L}]/gu, '').split('').filter((c) => c === c.toUpperCase()).length / letras > 0.7;
    baloes.push({ caixa: { x: b.x, y: b.y, w: b.w, h: b.h }, linhas: linhas.map(({ x, y, w, h }) => ({ x, y, w, h })), texto, maiusculas, vertical, linhaH: linhaTipica });
  }
  // ordem de leitura: faixas de cima para baixo; dentro da faixa, esquerda→direita (ou direita→esquerda no japonês)
  const rtl = idioma === 'ja';
  baloes.sort((p, q) => {
    const mesmaFaixa = Math.abs(p.caixa.y - q.caixa.y) < Math.min(p.caixa.h, q.caixa.h) * 0.6;
    if (!mesmaFaixa) return p.caixa.y - q.caixa.y;
    return rtl ? q.caixa.x - p.caixa.x : p.caixa.x - q.caixa.x;
  });
  return baloes;
}

/** "YOU ALREADY FINISHED?" → "You already finished?" (o tradutor erra menos sem caixa alta). */
export function frase(texto) {
  let t = texto.toLowerCase();
  t = t.replace(/(^|[.!?…]\s+|["“(]\s*)(\p{L})/gu, (_, a, l) => a + l.toUpperCase());
  t = t.replace(/\bi\b/g, 'I').replace(/\bi'(m|ll|ve|d)\b/g, "I'$1");
  return t;
}

/* ------------------------------ medir a página (fundo e balão) ------------------------------ */

const lum = (r, g, b) => r * 0.3 + g * 0.59 + b * 0.11;

function carregarImagem(url) {
  return new Promise((ok, erro) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = () => erro(new Error('Não consegui abrir a imagem da página.'));
    im.src = url;
  });
}

/**
 * Para cada balão: cor do fundo em volta do texto, o contorno do balão (preenchendo a área clara
 * a partir do texto) e a área onde a tradução cabe. Tudo numa cópia reduzida da página.
 */
export async function medir(url, largura, altura, baloes) {
  const im = await carregarImagem(url);
  largura = largura || im.naturalWidth;
  altura = altura || im.naturalHeight;
  const k = Math.min(1, 700 / largura);
  const W = Math.max(1, Math.round(largura * k));
  const H = Math.max(1, Math.round(altura * k));
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(im, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data;
  const L = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) L[i] = lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);

  for (const b of baloes) {
    const c = b.caixa;
    const x0 = Math.max(0, Math.floor(c.x * k) - 3);
    const y0 = Math.max(0, Math.floor(c.y * k) - 3);
    const x1 = Math.min(W - 1, Math.ceil((c.x + c.w) * k) + 3);
    const y1 = Math.min(H - 1, Math.ceil((c.y + c.h) * k) + 3);
    // anel em volta do texto: a cor que estava por trás dele
    const anel = [];
    for (let x = x0; x <= x1; x++) { anel.push(y0 * W + x, y1 * W + x); }
    for (let y = y0; y <= y1; y++) { anel.push(y * W + x0, y * W + x1); }
    const ls = anel.map((i) => L[i]).sort((a, z) => a - z);
    const lFundo = ls[Math.floor(ls.length * 0.6)];
    const perto = anel.filter((i) => Math.abs(L[i] - lFundo) < 40);
    const uniforme = perto.length / anel.length;
    let r = 0; let g = 0; let bl = 0;
    for (const i of perto) { r += px[i * 4]; g += px[i * 4 + 1]; bl += px[i * 4 + 2]; }
    const n = Math.max(1, perto.length);
    b.fundo = `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(bl / n)})`;
    b.claro = lFundo > 140;

    // preenche a área de mesma cor a partir do texto, até um limite: fechada = é um balão
    let balao = null;
    if (uniforme > 0.55) {
      const tam = Math.max(x1 - x0, y1 - y0);
      const lx0 = Math.max(0, x0 - Math.round(tam * 1.2));
      const ly0 = Math.max(0, y0 - Math.round(tam * 1.2));
      const lx1 = Math.min(W - 1, x1 + Math.round(tam * 1.2));
      const ly1 = Math.min(H - 1, y1 + Math.round(tam * 1.2));
      const visto = new Uint8Array(W * H);
      const pilha = [...perto];
      let mx0 = x0; let my0 = y0; let mx1 = x1; let my1 = y1;
      const toca = { e: false, d: false, c: false, b: false };
      // o miolo do texto também conta (letras escuras no meio do balão claro)
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) visto[y * W + x] = 1;
      for (const i of pilha) visto[i] = 1;
      let passos = 0;
      while (pilha.length && passos < 400000) {
        passos++;
        const i = pilha.pop();
        const x = i % W;
        const y = (i - x) / W;
        if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; if (y < my0) my0 = y; if (y > my1) my1 = y;
        if (x <= lx0) toca.e = true; if (x >= lx1) toca.d = true; if (y <= ly0) toca.c = true; if (y >= ly1) toca.b = true;
        for (const v of [i - 1, i + 1, i - W, i + W]) {
          if (v < 0 || v >= W * H || visto[v]) continue;
          const vx = v % W;
          const vy = (v - vx) / W;
          if (vx < lx0 || vx > lx1 || vy < ly0 || vy > ly1) continue;
          visto[v] = 1;
          if (Math.abs(L[v] - lFundo) < 45) pilha.push(v);
        }
      }
      const lados = Object.values(toca).filter(Boolean).length;
      // balão de verdade: fechado, liso por dentro (retícula e desenho variam) e não gigante perto do texto
      let soma = 0; let soma2 = 0; let cont = 0;
      for (let y = my0; y <= my1; y += 2) for (let x = mx0; x <= mx1; x += 2) {
        const i = y * W + x;
        if (!visto[i] || (x >= x0 && x <= x1 && y >= y0 && y <= y1)) continue;
        const v = L[i];
        if (Math.abs(v - lFundo) >= 45) continue;
        soma += v; soma2 += v * v; cont++;
      }
      const desvio = cont ? Math.sqrt(Math.max(0, soma2 / cont - (soma / cont) ** 2)) : 99;
      const grande = (mx1 - mx0 + 1) * (my1 - my0 + 1) > (x1 - x0 + 1) * (y1 - y0 + 1) * 40;
      if (lados <= 1 && desvio < 7 && !grande) balao = { x: mx0 / k, y: my0 / k, w: (mx1 - mx0 + 1) / k, h: (my1 - my0 + 1) / k };
    }

    const pad = Math.max(3, b.linhaH * 0.15);
    // o que apagar: cada linha de texto com uma folga
    b.apagar = b.linhas.map((l) => ({ x: l.x - pad, y: l.y - pad, w: l.w + pad * 2, h: l.h + pad * 2 }));
    if (balao) {
      // área útil dentro do balão (balões são ovais: fica com ~80% do meio), sem ficar menor que o texto original
      const cx = balao.x + balao.w / 2;
      const cy = balao.y + balao.h / 2;
      // retângulo que cabe dentro de uma elipse: 78% da largura × 62% da altura
      let a = { x: cx - balao.w * 0.39, y: cy - balao.h * 0.31, w: balao.w * 0.78, h: balao.h * 0.62 };
      a = uniao(a, { x: c.x, y: c.y, w: c.w, h: c.h });
      // não passa do balão
      const ax0 = Math.max(a.x, balao.x + 2);
      const ay0 = Math.max(a.y, balao.y + 2);
      a = { x: ax0, y: ay0, w: Math.min(a.x + a.w, balao.x + balao.w - 2) - ax0, h: Math.min(a.y + a.h, balao.y + balao.h - 2) - ay0 };
      b.area = a;
      b.balao = balao;
      b.caixaPropria = false;
    } else {
      // texto solto sobre o desenho (narração, placa): escreve numa caixinha própria por cima
      b.area = { x: c.x - pad, y: c.y - pad, w: c.w + pad * 2, h: c.h + pad * 2 };
      b.caixaPropria = uniforme < 0.55;
    }
    b.cor = b.claro || b.caixaPropria ? '#111' : '#fafafa';
    if (b.caixaPropria) b.fundo = 'rgba(255,255,255,.93)';
  }
  return { largura, altura };
}

/* ------------------------------ traduzir ------------------------------ */

const DE = { en: 'auto', ja: 'ja', ko: 'ko', zh: 'zh' };

async function traduzirRapido(itens, idioma) {
  if (!itens.length) return [];
  if (!nativo) return window.__mangaTradFalsa ? itens.map(window.__mangaTradFalsa) : itens.map((t) => `[pt] ${t}`);
  const r = await Ferramentas.traduzir({ texto: itens.join('\n'), de: DE[idioma] || 'auto', para: 'pt' });
  const saida = String(r.texto || '').split('\n');
  if (saida.length === itens.length) return saida;
  // não voltou uma linha por fala: traduz uma a uma
  const uma = [];
  for (const t of itens) uma.push(String((await Ferramentas.traduzir({ texto: t, de: DE[idioma] || 'auto', para: 'pt' })).texto || t));
  return uma;
}

const SISTEMA_MANGA = `Você traduz falas de mangá/quadrinhos para o português do Brasil.
- Traduza com naturalidade, como num mangá publicado no Brasil: frases curtas, tom e personalidade de quem fala, gírias quando couber.
- Mantenha nomes próprios e honoríficos (-san, -kun, -chan, senpai) como estão.
- Onomatopeias: adapte (ex.: "Hmm?" fica "Hmm?").
- Responda SÓ as linhas no formato N| tradução, uma por fala, com a mesma numeração, sem comentários.`;

async function traduzirCaprichado(itens, idioma, contexto) {
  if (!itens.length) return [];
  const nomes = { en: 'inglês', ja: 'japonês', ko: 'coreano', zh: 'chinês' };
  const user = `${contexto ? `Página anterior (só para contexto):\n${contexto}\n\n` : ''}Falas desta página em ${nomes[idioma] || 'outro idioma'}, na ordem de leitura:\n${itens.map((t, i) => `${i + 1}| ${t}`).join('\n')}`;
  const r = await motor.conversar([{ role: 'system', content: SISTEMA_MANGA }, { role: 'user', content: user }], { maxTokens: Math.min(1500, 60 + itens.join(' ').length), temperatura: 0.3 });
  const mapa = {};
  for (const linha of String(r.texto || '').split('\n')) {
    const m = /^\s*(\d+)\s*[|:.)-]\s*(.+)$/.exec(linha);
    if (m) mapa[Number(m[1])] = m[2].trim().replace(/^["“]|["”]$/g, '');
  }
  const faltam = itens.map((t, i) => (mapa[i + 1] ? null : i)).filter((i) => i !== null);
  if (faltam.length) {
    // o que o modelo pulou vai pelo tradutor offline
    const extra = await traduzirRapido(faltam.map((i) => itens[i]), idioma).catch(() => faltam.map((i) => itens[i]));
    faltam.forEach((i, k) => { mapa[i + 1] = extra[k]; });
  }
  return itens.map((t, i) => mapa[i + 1] || t);
}

/* ------------------------------ encaixar o texto ------------------------------ */

const FONTE = '"Roboto Condensed", "Arial Narrow", "sans-serif-condensed", sans-serif';
let medidor = null;

/** Maior fonte que cabe na área, com quebra de linha por palavra. */
export function encaixar(texto, area, maxFs) {
  medidor ||= document.createElement('canvas').getContext('2d');
  const palavras = texto.split(/\s+/).filter(Boolean);
  const quebrar = (fs) => {
    medidor.font = `700 ${fs}px ${FONTE}`;
    const linhas = [];
    let atual = '';
    for (const p of palavras) {
      const teste = atual ? `${atual} ${p}` : p;
      if (medidor.measureText(teste).width <= area.w || !atual) atual = teste;
      else { linhas.push(atual); atual = p; }
    }
    if (atual) linhas.push(atual);
    const larga = Math.max(...linhas.map((l) => medidor.measureText(l).width));
    return { linhas, cabe: linhas.length * fs * 1.1 <= area.h && larga <= area.w * 1.04 };
  };
  let lo = 6;
  let hi = Math.max(7, Math.min(maxFs, area.h));
  let melhor = { fs: lo, ...quebrar(lo) };
  while (hi - lo > 0.5) {
    const meio = (lo + hi) / 2;
    const q = quebrar(meio);
    if (q.cabe) { melhor = { fs: meio, ...q }; lo = meio; } else hi = meio;
  }
  return { fs: Math.round(melhor.fs * 10) / 10, linhas: melhor.linhas };
}

/* ------------------------------ página completa ------------------------------ */

async function lerTexto(caminho, idioma) {
  if (nativo) return Ferramentas.mangaLer({ caminho, idioma });
  if (window.__mangaOcrFalso) return window.__mangaOcrFalso(caminho);
  throw new Error('A leitura dos balões funciona no app instalado.');
}

/** Tradução salva (se for da mesma versão, idioma e jeito de traduzir). */
export async function salva(caminho, idioma, jeito) {
  try {
    const r = await fetch(urlDe(jsonDe(caminho)), { cache: 'no-store' });
    if (!r.ok) return null;
    const d = await r.json();
    return d.versao === VERSAO && d.idioma === idioma && d.jeito === jeito ? d : null;
  } catch {
    return null;
  }
}

/**
 * Traduz uma página. opcoes: { idioma: en|ja|ko|zh, jeito: rapido|caprichado, garantirModelo, contexto }
 * Devolve { largura, altura, baloes: [{ apagar, area, fundo, cor, caixaPropria, fs, linhas, original, traducao }] }.
 */
export async function traduzirPagina(caminho, tamanho, { idioma = 'en', jeito = 'rapido', garantirModelo, contexto = '', forcar = false } = {}) {
  if (!forcar) {
    const s = await salva(caminho, idioma, jeito);
    if (s) return s;
  }
  const ocr = await lerTexto(caminho, idioma);
  const baloes = agrupar(ocr.blocos || [], idioma);
  const dim = await medir(urlDe(caminho), ocr.largura || tamanho?.l, ocr.altura || tamanho?.a, baloes);
  const entradas = baloes.map((b) => (b.maiusculas ? frase(b.texto) : b.texto));
  let traducoes;
  if (jeito === 'caprichado') {
    await garantirModelo?.();
    traducoes = await traduzirCaprichado(entradas, idioma, contexto);
  } else traducoes = await traduzirRapido(entradas, idioma);

  const saida = baloes.map((b, i) => {
    let t = String(traducoes[i] || '').trim() || b.texto;
    if (b.maiusculas || ['ja', 'ko', 'zh'].includes(idioma)) t = t.toLocaleUpperCase('pt-BR');
    const maxFs = Math.max(10, b.linhaH * (b.maiusculas ? 1.3 : 1.1)); // caixa da linha ≈ altura das maiúsculas
    const { fs, linhas } = encaixar(t, b.area, maxFs);
    return { apagar: b.apagar, area: b.area, fundo: b.fundo, cor: b.cor, caixaPropria: b.caixaPropria, fs, linhas, original: b.texto, traducao: t };
  });
  const d = { versao: VERSAO, idioma, jeito, largura: dim.largura, altura: dim.altura, baloes: saida };
  if (nativo && caminho.startsWith('/')) Ferramentas.mangaSalvar({ caminho: jsonDe(caminho), texto: JSON.stringify(d) }).catch(() => {});
  return d;
}
