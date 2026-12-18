/**
 * Pesquisa na web direto do celular, sem SearXNG: DuckDuckGo (HTML → Lite) e Bing de reserva.
 * As páginas são baixadas pelo lado nativo (CapacitorHttp), que não sofre bloqueio de CORS como o fetch da WebView.
 * Reddit é lido pela API .json (post + comentários mais votados) — a "voz da comunidade".
 */
import { CapacitorHttp } from '@capacitor/core';

const UA = 'Mozilla/5.0 (Linux; Android 15; SM-S948B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/* ------------------------------ HTTP ------------------------------ */

let http = async (url, { timeout = 12000, json = false } = {}) => {
  if (globalThis.__augptHttp) return globalThis.__augptHttp(url, { json }); // só nos testes no navegador
  const r = await Promise.race([
    CapacitorHttp.get({
      url,
      headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8', Accept: json ? 'application/json' : 'text/html,*/*' },
      responseType: json ? 'json' : 'text',
      connectTimeout: timeout,
      readTimeout: timeout,
    }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), timeout + 1000)),
  ]);
  const dados = r.data;
  return { status: r.status, texto: typeof dados === 'string' ? dados : JSON.stringify(dados), url: r.url || url };
};
/** Para testes fora do celular. */
export function usarHttp(fn) { http = fn; }

const html = (t) => new DOMParser().parseFromString(t, 'text/html');
const limpo = (s) => String(s || '').replace(/\s+/g, ' ').trim();
export const dominio = (u) => { try { return new URL(u).hostname.replace(/^www\.|^m\.|^old\./, ''); } catch { return ''; } };

/* ------------------------------ sites que não abrem ------------------------------ */

// Sites que sempre falham aqui (montados por JavaScript, bloqueiam robôs): Mercado Livre, AliExpress, iemranking…
// O app lembra quantas vezes cada site abriu ou falhou e deixa os que só falham para o fim da fila.
const CHAVE_SITES = 'augpt.sites';
let sites = null;
function memoriaSites() {
  if (sites) return sites;
  try { sites = JSON.parse(localStorage.getItem(CHAVE_SITES) || '{}'); } catch { sites = {}; }
  return sites;
}
function anotarSite(site, ok) {
  const m = memoriaSites();
  const v = m[site] || (m[site] = [0, 0]);
  v[ok ? 0 : 1] = Math.min(50, v[ok ? 0 : 1] + 1);
  try { localStorage.setItem(CHAVE_SITES, JSON.stringify(m)); } catch { /* sem espaço: só não lembra */ }
}
/** Quanto tirar da nota de um site pelo histórico (0 se abre bem). */
function penalidadeSite(site) {
  const [ok, falha] = memoriaSites()[site] || [0, 0];
  if (falha >= 2 && ok === 0) return 8;
  if (falha >= ok * 3 + 2) return 4;
  return 0;
}

/* ------------------------------ buscadores ------------------------------ */

function linkDdg(href) {
  let u = String(href || '');
  const m = /[?&]uddg=([^&]+)/.exec(u);
  if (m) u = decodeURIComponent(m[1]);
  if (u.startsWith('//')) u = `https:${u}`;
  return u.split('&rut=')[0];
}

async function ddgHtml(q) {
  const r = await http(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=br-pt`);
  const doc = html(r.texto);
  return [...doc.querySelectorAll('.result:not(.result--ad)')].map((el) => ({
    titulo: limpo(el.querySelector('.result__a')?.textContent),
    url: linkDdg(el.querySelector('.result__a')?.getAttribute('href')),
    resumo: limpo(el.querySelector('.result__snippet')?.textContent),
  }));
}

async function ddgLite(q) {
  const r = await http(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}&kl=br-pt`);
  const doc = html(r.texto);
  const links = [...doc.querySelectorAll('a.result-link')];
  const resumos = [...doc.querySelectorAll('td.result-snippet')];
  return links.map((a, i) => ({ titulo: limpo(a.textContent), url: linkDdg(a.getAttribute('href')), resumo: limpo(resumos[i]?.textContent) }));
}

function linkBing(href) {
  const u = String(href || '');
  const m = /[?&]u=a1([^&]+)/.exec(u);
  if (!m) return u;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    return atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  } catch { return u; }
}

async function bing(q) {
  const r = await http(`https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=pt-br&cc=BR`);
  const doc = html(r.texto);
  return [...doc.querySelectorAll('li.b_algo')].map((el) => ({
    titulo: limpo(el.querySelector('h2')?.textContent),
    url: linkBing(el.querySelector('h2 a')?.getAttribute('href')),
    resumo: limpo(el.querySelector('.b_caption p, .b_lineclamp2, .b_lineclamp3')?.textContent),
  }));
}

/* ------------------------------ busca de imagens (referências para identificar fotos) ------------------------------ */

const ehImagemUrl = (u) => /^https?:\/\//.test(u || '');

async function imagensSearxng(q) {
  const r = await http(`${searxngUrl}/search?q=${encodeURIComponent(q)}&format=json&categories=images&safesearch=1`, { json: true, timeout: 12000 });
  const d = JSON.parse(r.texto);
  return (d.results || []).map((x) => ({ miniatura: x.thumbnail_src || x.img_src, titulo: limpo(x.title), pagina: x.url })).filter((x) => ehImagemUrl(x.miniatura));
}

async function imagensBing(q) {
  const r = await http(`https://www.bing.com/images/search?q=${encodeURIComponent(q)}&form=HDRSC2&first=1&safeSearch=Moderate`);
  const doc = html(r.texto);
  const out = [];
  for (const a of doc.querySelectorAll('a.iusc')) {
    try {
      const m = JSON.parse(a.getAttribute('m') || '{}');
      if (ehImagemUrl(m.turl || m.murl)) out.push({ miniatura: m.turl || m.murl, titulo: limpo(m.t || ''), pagina: m.purl || '' });
    } catch { /* item sem dados */ }
  }
  return out;
}

async function imagensCommons(q) {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url&iiurlwidth=320&format=json&origin=*`;
  const r = await http(u, { json: true, timeout: 10000 });
  const d = JSON.parse(r.texto);
  return Object.values(d.query?.pages || {}).map((p) => ({ miniatura: p.imageinfo?.[0]?.thumburl, titulo: limpo(String(p.title || '').replace(/^File:|\.\w+$/g, '')), pagina: p.imageinfo?.[0]?.descriptionurl || '' })).filter((x) => ehImagemUrl(x.miniatura));
}

/** Algumas imagens (miniaturas) para um termo: SearXNG se ligado, senão Bing Imagens, senão Wikimedia Commons. */
export async function buscarImagens(q, quantas = 4) {
  const fontes = [...(searxngUrl ? [imagensSearxng] : []), imagensBing, imagensCommons];
  for (const f of fontes) {
    try {
      const l = await f(q);
      if (l.length) return l.slice(0, quantas);
    } catch (e) {
      console.warn('[imagens]', f.name, e?.message || e);
    }
  }
  return [];
}

/* SearXNG opcional (Termux no celular ou um servidor externo, ex.: o PC) */
let searxngUrl = '';
let searxngFalhou = 0;
/** Liga/desliga o SearXNG. url vazia = desligado. */
export function usarSearxng(url) { searxngUrl = String(url || '').trim().replace(/\/+$/, ''); searxngFalhou = 0; }
export const searxngAtivo = () => !!searxngUrl;

async function searxng(q) {
  // language=auto: deixa o SearXNG decidir; com pt-BR fixo os tópicos em inglês (Reddit, fóruns) quase somem
  const r = await http(`${searxngUrl}/search?q=${encodeURIComponent(q)}&format=json&language=auto&safesearch=0`, { json: true, timeout: 15000 });
  if (r.status >= 400) throw new Error(`SearXNG HTTP ${r.status}`);
  const dados = JSON.parse(r.texto);
  return (dados.results || []).map((x) => ({ titulo: limpo(x.title), url: x.url, resumo: limpo(x.content) }));
}

/** O SearXNG responde? (usado nos Ajustes e ao abrir o app) */
export async function testarSearxng(url = searxngUrl, timeout = 4000) {
  if (!url) return false;
  try {
    const r = await http(`${String(url).replace(/\/+$/, '')}/search?q=teste&format=json`, { json: true, timeout });
    return r.status === 200 && Array.isArray(JSON.parse(r.texto).results);
  } catch {
    return false;
  }
}

const BUSCADORES = [['duckduckgo', ddgHtml], ['duckduckgo-lite', ddgLite], ['bing', bing]];

/** Busca uma consulta: SearXNG primeiro (se ligado); depois o primeiro buscador que devolver resultados. */
export async function buscar(q) {
  const erros = [];
  // SearXNG que acabou de falhar fica de fora por 2 min, para cada busca não esperar o tempo esgotar
  const searxngOk = searxngUrl && Date.now() - searxngFalhou > 120000;
  const cadeia = searxngOk ? [['searxng', searxng], ...BUSCADORES] : BUSCADORES;
  for (const [nome, fn] of cadeia) {
    try {
      const itens = (await fn(q)).filter((r) => /^https?:\/\/[^/\s]/.test(r.url) && r.titulo);
      if (itens.length) return itens.map((r, i) => ({ ...r, fonte: nome, posicao: i, consulta: q }));
      erros.push(`${nome}: 0 resultados`);
    } catch (e) {
      if (nome === 'searxng') searxngFalhou = Date.now();
      erros.push(`${nome}: ${e.message}`);
    }
  }
  console.warn('[pesquisa] nenhum buscador respondeu', q, erros);
  return [];
}

/* ------------------------------ escolha das páginas ------------------------------ */

const FORA = /(^|\.)(youtube\.com|youtu\.be|facebook\.com|instagram\.com|tiktok\.com|pinterest\.[a-z.]+|x\.com|twitter\.com|linkedin\.com|duckduckgo\.com|bing\.com|google\.[a-z.]+)$/;
const COMUNIDADE = /(^|\.)(reddit\.com|clubedohardware\.com\.br|forum\.adrenaline\.com\.br|head-fi\.org|tecmundo\.com\.br|stackexchange\.com|stackoverflow\.com|quora\.com)$|forum/;

/**
 * Junta os resultados de várias consultas, tira repetidos e mantém a diversidade de sites
 * (no máximo 1 página por site; Reddit pode ter 2 tópicos).
 */
export function escolher(listas, quantas, { tipo = 'livre', excluir = new Set() } = {}) {
  const ano = new Date().getFullYear();
  const anos = new RegExp(`\\b(${ano}|${ano + 1})\\b`);
  const anoVelho = new RegExp(`\\b(20[0-1]\\d|${ano - 3}|${ano - 4})\\b`);
  const vistos = new Set();
  const porSite = new Map();
  const candidatos = [];
  for (const lista of listas) {
    for (const r0 of lista) {
      // redditmedia.com é o mesmo tópico do Reddit, servido de outro jeito: lê pelo Reddit
      const r = /^https?:\/\/(www\.)?redditmedia\.com\//.test(r0.url) ? { ...r0, url: r0.url.replace(/^https?:\/\/(www\.)?redditmedia\.com/, 'https://www.reddit.com') } : r0;
      const chave = r.url.replace(/#.*$/, '').replace(/\/$/, '');
      const site = dominio(r.url);
      if (!site || FORA.test(site) || /\.pdf($|\?)/i.test(r.url) || vistos.has(chave) || excluir.has(chave)) continue;
      vistos.add(chave);
      let nota = 10 - r.posicao;
      if (COMUNIDADE.test(site)) nota += tipo === 'explicacao' ? 1 : 4;
      if (/\/comments\//.test(r.url)) nota += 2; // tópico do Reddit, não a página do subreddit
      const texto = `${r.titulo} ${r.resumo} ${r.url}`;
      if (tipo === 'novidade') {
        // novidade: notícia, notas de atualização e anúncio valem mais; catálogo e base de dados, menos
        if (anos.test(texto)) nota += 4;
        if (/news|noticia|patch|update|atualiza|announce|anuncio|roadmap|leak|vazamento|reveal|season|temporada/i.test(texto)) nota += 3;
        if (/database|catalog|catalogo|items? browser|wiki|\/items?\b|\/skins?\/?$/i.test(texto)) nota -= 4;
        if (anoVelho.test(r.titulo)) nota -= 3;
      }
      if (tipo === 'explicacao' && /wikipedia|britannica|\.edu|\.gov/i.test(site)) nota += 3;
      nota -= penalidadeSite(site);
      candidatos.push({ ...r, site, nota });
    }
  }
  candidatos.sort((a, b) => b.nota - a.nota);
  const escolhidos = [];
  for (const c of candidatos) {
    const n = porSite.get(c.site) || 0;
    if (n >= (c.site === 'reddit.com' ? 2 : 1)) continue;
    porSite.set(c.site, n + 1);
    escolhidos.push(c);
    if (escolhidos.length >= quantas) break;
  }
  return escolhidos;
}

/* ------------------------------ leitura ------------------------------ */

const PARADAS = new Set('a o os as um uma uns umas de do da dos das em no na nos nas por para pra com sem que qual quais como e ou é ser são foi the of and to in for is on with what which how best melhor melhores'.split(' '));
const normal = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
export const termos = (s) => [...new Set(normal(s).split(/[^a-z0-9.]+/).filter((t) => t.length >= 3 && !PARADAS.has(t)))];

/** Junta blocos curtos em trechos de ~350–600 letras, levando junto o subtítulo da seção (contexto). */
export function emTrechos(blocos, alvo = 450) {
  const trechos = [];
  let secao = '';
  let atual = '';
  const fechar = () => { if (atual.trim()) trechos.push((secao && !atual.startsWith(secao) ? `${secao}: ` : '') + atual.trim()); atual = ''; };
  for (const b of blocos) {
    if (b.startsWith('## ')) { fechar(); secao = b.slice(3).slice(0, 80); continue; }
    if (b.length > alvo * 1.6) {
      // bloco enorme: corta nas frases
      fechar();
      let pedaco = '';
      for (const f of b.split(/(?<=[.!?])\s+/)) {
        if (pedaco && pedaco.length + f.length > alvo) { trechos.push((secao ? `${secao}: ` : '') + pedaco); pedaco = ''; }
        pedaco = pedaco ? `${pedaco} ${f}` : f.slice(0, alvo * 2);
      }
      if (pedaco) trechos.push((secao ? `${secao}: ` : '') + pedaco);
      continue;
    }
    if (atual.length + b.length > alvo) fechar();
    atual = atual ? `${atual} ${b}` : b;
  }
  fechar();
  return trechos.filter((t) => t.length >= 40);
}

/** Data de publicação da página (AAAA-MM-DD) pelas marcações mais comuns; '' se não achar. */
function dataDaPagina(doc) {
  const meta = (sel) => doc.querySelector(sel)?.getAttribute('content') || '';
  let d = meta('meta[property="article:published_time"]') || meta('meta[property="article:modified_time"]') || meta('meta[name="date"]')
    || meta('meta[itemprop="datePublished"]') || meta('meta[name="pubdate"]') || doc.querySelector('time[datetime]')?.getAttribute('datetime') || '';
  if (!d) {
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const m = /"date(?:Published|Modified)"\s*:\s*"([^"]+)"/.exec(s.textContent || '');
      if (m) { d = m[1]; break; }
    }
  }
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

function redditDeJson(texto, url) {
  const dados = JSON.parse(texto);
  const post = dados?.[0]?.data?.children?.[0]?.data || {};
  const comentarios = (dados?.[1]?.data?.children || [])
    .filter((c) => c.kind === 't1' && c.data?.body && !/^\[(deleted|removed)\]$/.test(c.data.body))
    .map((c) => ({ votos: c.data.score || 0, texto: limpo(c.data.body).slice(0, 600) }))
    .sort((a, b) => b.votos - a.votos)
    .slice(0, 20);
  const trechos = [
    `Tópico em r/${post.subreddit || '?'}: ${limpo(post.title)}. ${limpo(post.selftext).slice(0, 700)}`,
    ...comentarios.map((c) => `Comentário (${c.votos} votos): ${c.texto}`),
  ].filter((t) => t.length > 20);
  if (trechos.length < 2 && !post.title) throw new Error('reddit vazio');
  const data = post.created_utc ? new Date(post.created_utc * 1000).toISOString().slice(0, 10) : '';
  return { titulo: limpo(post.title) || url, trechos, data };
}

/** old.reddit.com vem montado no servidor (sem JavaScript): post e comentários direto do HTML. */
function redditDeHtml(texto, url) {
  const doc = html(texto);
  const titulo = limpo(doc.querySelector('.thing.link a.title, a.title')?.textContent);
  const corpo = limpo(doc.querySelector('.thing.link .usertext-body .md')?.textContent);
  const comentarios = [...doc.querySelectorAll('.commentarea .thing.comment')]
    .map((c) => ({ votos: parseInt(c.querySelector('.score.unvoted')?.getAttribute('title') || c.getAttribute('data-score') || '0', 10) || 0, texto: limpo(c.querySelector(':scope > .entry .md')?.textContent).slice(0, 600) }))
    .filter((c) => c.texto.length > 20)
    .sort((a, b) => b.votos - a.votos)
    .slice(0, 20);
  if (!titulo && !comentarios.length) throw new Error('reddit sem texto');
  const sub = /\/r\/([^/]+)/.exec(url)?.[1] || '?';
  return {
    titulo: titulo || url,
    trechos: [`Tópico em r/${sub}: ${titulo}. ${corpo.slice(0, 700)}`, ...comentarios.map((c) => `Comentário (${c.votos} votos): ${c.texto}`)].filter((t) => t.length > 20),
    data: (/(\d{4}-\d{2}-\d{2})/.exec(doc.querySelector('.thing.link time')?.getAttribute('datetime') || '') || [])[1] || '',
  };
}

/** Reddit: API .json (www e old) e, se bloquear, o HTML do old.reddit. */
async function lerReddit(url) {
  const caminho = new URL(url.split(/[?#]/)[0]).pathname.replace(/\/$/, '');
  const tentativas = [
    async () => redditDeJson((await http(`https://www.reddit.com${caminho}.json?limit=60&sort=top&raw_json=1`, { json: true, timeout: 8000 })).texto, url),
    async () => redditDeJson((await http(`https://old.reddit.com${caminho}.json?limit=60&sort=top&raw_json=1`, { json: true, timeout: 8000 })).texto, url),
    async () => {
      const r = await http(`https://old.reddit.com${caminho}/?sort=top&limit=60`, { timeout: 8000 });
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
      return redditDeHtml(r.texto, url);
    },
  ];
  let erro;
  for (const t of tentativas) {
    try { return await t(); } catch (e) { erro = e; }
  }
  throw erro || new Error('reddit bloqueado');
}

function extrair(doc) {
  doc.querySelectorAll('script, style, noscript, svg, nav, header, footer, aside, form, iframe, button, [role="navigation"], [aria-hidden="true"], .cookie, .newsletter, .related, .share, .comments-area').forEach((e) => e.remove());
  const raiz = doc.querySelector('article') || doc.querySelector('main') || doc.body;
  if (!raiz) return [];
  const vistos = new Set();
  const blocos = [];
  for (const el of raiz.querySelectorAll('h1, h2, h3, h4, p, li, td, th, blockquote, pre, dd, dt')) {
    if (el.closest('li') && el.tagName !== 'LI') continue; // texto de dentro de um item já entra pelo item
    const t = limpo(el.textContent);
    const cabecalho = /^H\d$/.test(el.tagName);
    if (!t || (!cabecalho && t.length < 25 && el.tagName !== 'TD') || vistos.has(t)) continue;
    vistos.add(t);
    blocos.push(cabecalho ? `## ${t}` : t);
  }
  return blocos;
}

/**
 * Lê uma página: { titulo, trechos, data }. Os trechos são escolhidos depois (agente.js), pelo sentido
 * (EmbeddingGemma) ou pelas palavras.
 */
export async function ler(resultado) {
  try {
    const p = await lerPagina(resultado);
    anotarSite(resultado.site || dominio(resultado.url), true);
    return p;
  } catch (e) {
    anotarSite(resultado.site || dominio(resultado.url), false);
    throw e;
  }
}

async function lerPagina(resultado) {
  if (/(^|\.)reddit\.com$/.test(dominio(resultado.url)) && /\/comments\//.test(resultado.url)) {
    try { return await lerReddit(resultado.url); } catch { /* cai na leitura normal */ }
  }
  const r = await http(resultado.url);
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  const doc = html(r.texto);
  const titulo = limpo(doc.querySelector('title')?.textContent) || resultado.titulo;
  const data = dataDaPagina(doc);
  const trechos = emTrechos(extrair(doc));
  const total = trechos.reduce((n, t) => n + t.length, 0);
  // página montada por JavaScript (ex.: o site oficial do PUBG) chega quase vazia
  if (total < 300) throw new Error(/enable javascript|ative o javascript|javascript is (required|disabled)/i.test(r.texto) ? 'página só abre com JavaScript' : 'página sem texto legível');
  return { titulo, trechos, data };
}

/** Escolha pelas palavras (sem o EmbeddingGemma): notas por trecho, mesma escala aproximada 0…1. */
export function notasPorPalavras(trechos, pergunta) {
  const chaves = termos(pergunta);
  return trechos.map((t, i) => {
    const n = normal(t);
    let s = chaves.reduce((acc, c) => acc + (n.includes(c) ? 1 : 0), 0) / Math.max(1, chaves.length);
    if (i < 2) s += 0.15; // a introdução costuma dizer do que se trata
    if (/\d/.test(t)) s += 0.03;
    return s;
  });
}
