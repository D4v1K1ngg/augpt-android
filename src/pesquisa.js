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
export function escolher(listas, quantas) {
  const vistos = new Set();
  const porSite = new Map();
  const candidatos = [];
  for (const lista of listas) {
    for (const r of lista) {
      const chave = r.url.replace(/#.*$/, '').replace(/\/$/, '');
      const site = dominio(r.url);
      if (!site || FORA.test(site) || /\.pdf($|\?)/i.test(r.url) || vistos.has(chave)) continue;
      vistos.add(chave);
      let nota = 10 - r.posicao;
      if (COMUNIDADE.test(site)) nota += 4;
      if (/\/comments\//.test(r.url)) nota += 2; // tópico do Reddit, não a página do subreddit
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

/** Fica com os trechos mais ligados à pergunta, na ordem original, até o limite de caracteres. */
export function selecionar(blocos, chaves, limite) {
  if (blocos.join(' ').length <= limite) return blocos.join('\n');
  const notas = blocos.map((b, i) => {
    const n = normal(b);
    let s = chaves.reduce((acc, t) => acc + (n.includes(t) ? 1 : 0), 0);
    if (i < 2) s += 1.5; // a introdução costuma dizer do que se trata
    if (/\d/.test(b)) s += 0.3;
    return { i, s };
  });
  const ordem = notas.sort((a, b) => b.s - a.s);
  const ficam = new Set();
  let total = 0;
  for (const { i } of ordem) {
    const tam = Math.min(blocos[i].length, 600);
    if (total + tam > limite) continue;
    ficam.add(i);
    total += tam;
  }
  return blocos.filter((_, i) => ficam.has(i)).map((b) => b.slice(0, 600)).join('\n');
}

async function lerReddit(url, chaves, limite) {
  const base = url.split(/[?#]/)[0].replace(/\/$/, '');
  const r = await http(`${base}.json?limit=60&sort=top&raw_json=1`, { json: true });
  const dados = JSON.parse(r.texto);
  const post = dados?.[0]?.data?.children?.[0]?.data || {};
  const comentarios = (dados?.[1]?.data?.children || [])
    .filter((c) => c.kind === 't1' && c.data?.body && !/^\[(deleted|removed)\]$/.test(c.data.body))
    .map((c) => ({ votos: c.data.score || 0, texto: limpo(c.data.body).slice(0, 500) }))
    .sort((a, b) => b.votos - a.votos)
    .slice(0, 15);
  const blocos = [
    `Tópico em r/${post.subreddit || '?'}: ${limpo(post.title)}`,
    limpo(post.selftext).slice(0, 900),
    ...comentarios.map((c) => `Comentário (${c.votos} votos): ${c.texto}`),
  ].filter(Boolean);
  return { titulo: limpo(post.title) || url, texto: selecionar(blocos, chaves, limite) };
}

function extrair(doc) {
  doc.querySelectorAll('script, style, noscript, svg, nav, header, footer, aside, form, iframe, button, [role="navigation"], [aria-hidden="true"], .cookie, .newsletter, .related, .share').forEach((e) => e.remove());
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

/** Lê uma página e devolve { titulo, texto } já cortado para caber no contexto do modelo. */
export async function ler(resultado, pergunta, limite = 1600) {
  const chaves = termos(`${pergunta} ${resultado.consulta || ''}`);
  if (resultado.site === 'reddit.com' && /\/comments\//.test(resultado.url)) {
    try { return await lerReddit(resultado.url, chaves, limite); } catch { /* cai na leitura normal */ }
  }
  const r = await http(resultado.url);
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  const doc = html(r.texto);
  const titulo = limpo(doc.querySelector('title')?.textContent) || resultado.titulo;
  const blocos = extrair(doc);
  const texto = selecionar(blocos, chaves, limite);
  if (texto.length < 120) throw new Error('página sem texto legível');
  return { titulo, texto };
}
