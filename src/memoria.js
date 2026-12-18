/**
 * Memória pessoal: fatos que o usuário pede para o AuGPT guardar ("lembra que eu tenho um S26 Ultra",
 * "eu prefiro respostas curtas"). Entram no prompt quando ajudam a responder. Ficam só no celular.
 *
 * Fato: { id, texto, criada, atualizada, origem }. Directory.Data/memoria.json.
 * Também: busca nas conversas antigas (pelo sentido, com o EmbeddingGemma).
 */
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { avisar, cfg } from './estado.js';
import * as embeddings from './embeddings.js';
import * as conversas from './conversas.js';
import { notasPorPalavras } from './pesquisa.js';

const ARQUIVO = 'memoria.json';
let fatos = null;
const novoId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function carregar() {
  if (fatos) return fatos;
  try {
    const r = await Filesystem.readFile({ path: ARQUIVO, directory: Directory.Data, encoding: Encoding.UTF8 });
    fatos = JSON.parse(r.data);
  } catch {
    try { fatos = JSON.parse(localStorage.getItem('augpt.memoria') || '[]'); } catch { fatos = []; }
  }
  return fatos;
}

async function gravar() {
  const d = JSON.stringify(fatos);
  try { await Filesystem.writeFile({ path: ARQUIVO, data: d, directory: Directory.Data, encoding: Encoding.UTF8 }); } catch { try { localStorage.setItem('augpt.memoria', d); } catch { /* */ } }
  avisar('memoria');
}

export const ligada = () => cfg.memoriaLigada !== false;

export async function lista() {
  return [...(await carregar())].sort((a, b) => b.atualizada - a.atualizada);
}

/** Fatos parecidos (para avisar que um novo pode substituir um antigo). */
export async function parecidos(texto, limite = 0.72) {
  const l = await lista();
  if (!l.length) return [];
  try {
    if (await embeddings.disponivel()) {
      const n = await embeddings.pontuar(texto, l.map((f) => ({ texto: f.texto, titulo: 'Sobre o usuário' })));
      return l.map((f, i) => ({ f, nota: n[i] })).filter((x) => x.nota >= limite).sort((a, b) => b.nota - a.nota).map((x) => x.f);
    }
  } catch { /* palavras */ }
  const n = notasPorPalavras(l.map((f) => f.texto), texto);
  return l.filter((_, i) => n[i] >= 0.6);
}

export async function salvar({ id, texto, origem = 'chat' }) {
  await carregar();
  const agora = Date.now();
  const t = String(texto || '').trim();
  if (!t) return null;
  let f = id ? fatos.find((x) => x.id === id) : null;
  if (f) Object.assign(f, { texto: t, atualizada: agora });
  else { f = { id: novoId(), texto: t, criada: agora, atualizada: agora, origem }; fatos.push(f); }
  await gravar();
  return f;
}

export async function apagar(id) {
  await carregar();
  fatos = fatos.filter((f) => f.id !== id);
  await gravar();
}

export async function apagarTudo() {
  fatos = [];
  await gravar();
}

/** Os fatos que entram no prompt: todos, se forem poucos; senão, os mais ligados à pergunta. */
export async function paraPrompt(pergunta, max = 10) {
  if (!ligada()) return '';
  const l = await lista();
  if (!l.length) return '';
  let usar = l;
  if (l.length > max) {
    let notas = null;
    try { if (await embeddings.disponivel()) notas = await embeddings.pontuar(pergunta || 'sobre mim', l.map((f) => ({ texto: f.texto, titulo: 'Sobre o usuário' }))); } catch { /* */ }
    notas = notas || notasPorPalavras(l.map((f) => f.texto), pergunta);
    usar = l.map((f, i) => ({ f, n: notas[i] })).sort((a, b) => b.n - a.n).slice(0, max).map((x) => x.f);
  }
  return usar.map((f) => `- ${f.texto}`).join('\n');
}

/* ------------------------------ conversas antigas ------------------------------ */

/**
 * Procura nas conversas antigas: pré-filtra pelas palavras (e pelas mais recentes) e reordena pelo sentido.
 * Devolve [{ conversa: {id, titulo, atualizada}, papel, texto, nota }].
 */
export async function buscarConversas(pergunta, { excluir = '', k = 8 } = {}) {
  const todas = conversas.lista().filter((c) => c.id !== excluir);
  const trechos = [];
  for (const [ci, c] of todas.entries()) {
    if (ci > 150) break; // as 150 mais recentes
    const cheia = await conversas.abrir(c.id).catch(() => null);
    for (const m of cheia?.mensagens || cheia?.msgs || []) {
      if (m.role !== 'user' && m.role !== 'assistant') continue;
      const t = String(m.content || '').replace(/\s+/g, ' ').trim();
      if (t.length < 15) continue;
      // mensagens longas: em pedaços de ~700 letras
      for (let i = 0; i < t.length && i < 4200; i += 700) trechos.push({ conversa: { id: c.id, titulo: c.titulo, atualizada: c.atualizada }, papel: m.role, texto: t.slice(i, i + 700), recencia: ci });
    }
  }
  if (!trechos.length) return [];
  const porPalavra = notasPorPalavras(trechos.map((t) => `${t.conversa.titulo}: ${t.texto}`), pergunta);
  // candidatos: os melhores pelas palavras + um pouco das conversas mais recentes
  const ordem = trechos.map((_, i) => i).sort((a, b) => porPalavra[b] - porPalavra[a] || trechos[a].recencia - trechos[b].recencia);
  const cand = ordem.slice(0, 140).map((i) => ({ ...trechos[i], nota: porPalavra[i] }));
  try {
    if (await embeddings.disponivel()) {
      const n = await embeddings.pontuar(pergunta, cand.map((t) => ({ texto: t.texto, titulo: t.conversa.titulo })));
      cand.forEach((t, i) => { t.nota = n[i] * 0.85 + t.nota * 0.15; });
    }
  } catch { /* fica com as palavras */ }
  const escolhidos = cand.sort((a, b) => b.nota - a.nota).filter((t) => t.nota > 0.2).slice(0, k);
  return escolhidos;
}
