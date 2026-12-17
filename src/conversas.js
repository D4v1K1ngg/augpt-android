/**
 * Conversas salvas em arquivo (pasta privada do app), não no localStorage da WebView — que é pequeno e
 * pode ser apagado pelo Android. Um índice leve para a lista + um arquivo por conversa.
 */
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

const PASTA = 'conversas';
const opc = { directory: Directory.Data, encoding: Encoding.UTF8 };
let indice = []; // [{ id, titulo, modelo, criada, atualizada }]

async function lerJson(path, padrao) {
  try { return JSON.parse((await Filesystem.readFile({ path, ...opc })).data); } catch { return padrao; }
}
async function escreverJson(path, dados) {
  await Filesystem.writeFile({ path, data: JSON.stringify(dados), recursive: true, ...opc });
}
const salvarIndice = () => escreverJson(`${PASTA}/indice.json`, indice);

export async function iniciarConversas() {
  indice = await lerJson(`${PASTA}/indice.json`, []);
  // migra a conversa única da versão 0.2 (localStorage)
  const antiga = localStorage.getItem('augpt.conversa');
  if (antiga) {
    try {
      const msgs = JSON.parse(antiga);
      if (msgs.length) {
        const c = nova(null);
        c.mensagens = msgs;
        c.titulo = tituloDe(msgs);
        await salvar(c);
      }
    } catch { /* ignora */ }
    localStorage.removeItem('augpt.conversa');
  }
  return lista();
}

export const lista = () => [...indice].sort((a, b) => b.atualizada - a.atualizada);

export function nova(modelo) {
  const agora = Date.now();
  return { id: `c${agora.toString(36)}${Math.random().toString(36).slice(2, 6)}`, titulo: 'Nova conversa', modelo, criada: agora, atualizada: agora, mensagens: [] };
}

export const tituloDe = (msgs) => {
  const p = msgs.find((m) => m.role === 'user')?.content || 'Nova conversa';
  const t = p.replace(/\s+/g, ' ').trim();
  return t.length > 48 ? `${t.slice(0, 46)}…` : t;
};

export async function abrir(id) {
  const meta = indice.find((c) => c.id === id);
  if (!meta) return null;
  const msgs = await lerJson(`${PASTA}/${id}.json`, []);
  return { ...meta, mensagens: msgs };
}

/** Salva a conversa (só se tiver mensagens: conversa vazia não entra na lista). */
export async function salvar(c) {
  if (!c.mensagens.length) return;
  c.atualizada = Date.now();
  if (c.titulo === 'Nova conversa') c.titulo = tituloDe(c.mensagens);
  await escreverJson(`${PASTA}/${c.id}.json`, c.mensagens);
  const meta = { id: c.id, titulo: c.titulo, modelo: c.modelo, criada: c.criada, atualizada: c.atualizada, ...(c.resumo ? { resumo: c.resumo } : {}), ...(c.documentos?.length ? { documentos: c.documentos } : {}) };
  const i = indice.findIndex((x) => x.id === c.id);
  if (i >= 0) indice[i] = meta; else indice.push(meta);
  await salvarIndice();
}

export async function renomear(id, titulo) {
  const meta = indice.find((c) => c.id === id);
  if (!meta) return;
  meta.titulo = titulo.trim() || meta.titulo;
  await salvarIndice();
}

export async function apagar(id) {
  indice = indice.filter((c) => c.id !== id);
  await Filesystem.deleteFile({ path: `${PASTA}/${id}.json`, directory: Directory.Data }).catch(() => {});
  await salvarIndice();
}

export async function apagarTodas() {
  for (const c of indice) await Filesystem.deleteFile({ path: `${PASTA}/${c.id}.json`, directory: Directory.Data }).catch(() => {});
  indice = [];
  await salvarIndice();
}

/** Busca no título e no conteúdo (lê os arquivos só quando há texto para buscar). */
export async function buscar(texto) {
  const q = texto.trim().toLowerCase();
  if (!q) return lista();
  const achadas = [];
  for (const c of lista()) {
    if (c.titulo.toLowerCase().includes(q)) { achadas.push(c); continue; }
    const msgs = await lerJson(`${PASTA}/${c.id}.json`, []);
    if (msgs.some((m) => String(m.content).toLowerCase().includes(q))) achadas.push(c);
  }
  return achadas;
}

/** Markdown da conversa, para exportar/compartilhar. */
export function paraMarkdown(c) {
  const linhas = [`# ${c.titulo}`, ''];
  for (const m of c.mensagens) {
    linhas.push(m.role === 'user' ? `**Você:** ${m.content}` : `**AuGPT:** ${m.content}`);
    if (m.fontes?.length) linhas.push('', ...m.fontes.map((f) => `[${f.n}] ${f.titulo} — ${f.url}`));
    linhas.push('');
  }
  return linhas.join('\n');
}
