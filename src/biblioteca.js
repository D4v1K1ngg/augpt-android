/**
 * Biblioteca: conhecimento offline por categorias (ex.: Medicina, Ervas, Eletrônica).
 *
 * Importar: o texto de cada arquivo vira trechos (~900 letras, com a página), o EmbeddingGemma transforma cada trecho
 * num vetor (índice no nativo, Biblioteca.kt) e, no fim, o modelo principal lê os trechos mais representativos de cada
 * tema (k-means nos vetores) e escreve a descrição da categoria.
 * Perguntar: com a Biblioteca ligada no chat, a pergunta é comparada com os trechos das categorias marcadas; os mais
 * parecidos viram as fontes da resposta, junto com a descrição de cada categoria.
 *
 * Guardado em Directory.Data/biblioteca: indice.json (categorias e documentos) e <cat>/<doc>.json (os trechos).
 */
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Nativo } from './nativo.js';
import { avisar } from './estado.js';
import * as embeddings from './embeddings.js';
import { extrairTexto } from './anexos.js';
import { conversar } from './motor.js';

const nativo = Capacitor.isNativePlatform();
const PASTA = 'biblioteca';
const novoId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const ICONES_CAT = ['📚', '🩺', '🌿', '🧮', '🔌', '⚙️', '🧪', '🌍', '💻', '⚖️', '🍳', '🎮', '🏛️', '🧠', '🚗', '🎵', '💰', '🛠️'];
export const CORES_CAT = ['#c99a3f', '#5f9e7f', '#6f8fc9', '#b56f9a', '#c7704b', '#8a7fc9', '#4f9fa8', '#a8a04f'];

/* ------------------------------ índice ------------------------------ */

let indice = null;
async function lerIndice() {
  if (indice) return indice;
  try {
    const r = await Filesystem.readFile({ path: `${PASTA}/indice.json`, directory: Directory.Data, encoding: Encoding.UTF8 });
    indice = JSON.parse(r.data);
  } catch {
    indice = { categorias: [] };
  }
  return indice;
}
async function salvarIndice() {
  await Filesystem.writeFile({ path: `${PASTA}/indice.json`, data: JSON.stringify(indice), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
  avisar('biblioteca');
}

export async function categorias() {
  return (await lerIndice()).categorias;
}
export async function categoria(id) {
  return (await categorias()).find((c) => c.id === id) || null;
}
export async function ativas() {
  return (await categorias()).filter((c) => c.ativa && c.docs.length);
}

export async function criar({ nome, icone, cor }) {
  const ix = await lerIndice();
  const c = { id: novoId('c'), nome: String(nome || 'Nova categoria').trim().slice(0, 40), icone: icone || '📚', cor: cor || CORES_CAT[ix.categorias.length % CORES_CAT.length], descricao: '', ativa: true, docs: [], criada: Date.now(), atualizada: Date.now() };
  ix.categorias.push(c);
  await salvarIndice();
  return c;
}

export async function editar(id, mudar) {
  const c = await categoria(id);
  if (!c) return;
  Object.assign(c, mudar, { atualizada: Date.now() });
  await salvarIndice();
}

export async function apagarCategoria(id) {
  const ix = await lerIndice();
  ix.categorias = ix.categorias.filter((c) => c.id !== id);
  if (nativo) await Nativo.bibApagar({ cat: id }).catch(() => {});
  await Filesystem.rmdir({ path: `${PASTA}/${id}`, directory: Directory.Data, recursive: true }).catch(() => {});
  await salvarIndice();
}

export async function apagarDocumento(catId, docId) {
  const c = await categoria(catId);
  if (!c) return;
  c.docs = c.docs.filter((d) => d.id !== docId);
  if (nativo) await Nativo.bibApagar({ cat: catId, doc: docId }).catch(() => {});
  await Filesystem.deleteFile({ path: `${PASTA}/${catId}/${docId}.json`, directory: Directory.Data }).catch(() => {});
  trechosCache.delete(`${catId}/${docId}`);
  c.atualizada = Date.now();
  await salvarIndice();
}

/* ------------------------------ trechos ------------------------------ */

/** Quebra o texto em trechos de ~900 letras, guardando a página (marcas "## Página N" do PDF). */
export function emTrechosComPagina(texto, alvo = 900) {
  const out = [];
  let pagina = 0;
  let secao = '';
  let atual = '';
  const fechar = () => {
    const t = atual.trim();
    if (t.length > 40) out.push({ t: secao && !t.startsWith(secao) ? `${secao}\n${t}` : t, p: pagina });
    atual = '';
  };
  // linhas enormes (parágrafos de Word/EPUB) viram frases, para nenhum trecho passar muito do alvo
  const linhas = texto.split('\n').flatMap((l) => (l.length <= alvo ? [l] : (l.match(/[^.!?;]+[.!?;]*\s*/g) || [l]).flatMap((f) => (f.length <= alvo ? [f] : f.match(new RegExp(`.{1,${alvo}}`, 'g'))))));
  for (const linha of linhas) {
    const mp = linha.match(/^## Página (\d+)/);
    if (mp) { fechar(); pagina = Number(mp[1]); continue; }
    const mh = linha.match(/^#{1,3} (.{2,80})$/);
    if (mh) { fechar(); secao = mh[1].trim(); continue; }
    if (atual.length + linha.length > alvo) {
      // corta em fim de frase e leva um pedaço para o próximo (sobreposição)
      const corte = Math.max(atual.lastIndexOf('. ', alvo), atual.lastIndexOf('\n', alvo));
      const resto = corte > alvo * 0.5 ? atual.slice(corte + 1) : '';
      if (resto) atual = atual.slice(0, corte + 1);
      fechar();
      atual = resto.slice(-200);
    }
    atual += (atual ? '\n' : '') + linha;
  }
  fechar();
  return out;
}

const trechosCache = new Map();
async function trechosDoDoc(catId, docId) {
  const k = `${catId}/${docId}`;
  if (trechosCache.has(k)) return trechosCache.get(k);
  try {
    const r = await Filesystem.readFile({ path: `${PASTA}/${k}.json`, directory: Directory.Data, encoding: Encoding.UTF8 });
    const l = JSON.parse(r.data);
    trechosCache.set(k, l);
    if (trechosCache.size > 30) trechosCache.delete(trechosCache.keys().next().value);
    return l;
  } catch {
    return [];
  }
}

/* ------------------------------ importar ------------------------------ */

let tarefa = null; // { cat, texto, feitos, total, cancelar }
export const tarefaAtual = () => tarefa;
export function cancelarTarefa() { if (tarefa) tarefa.cancelar = true; }

/**
 * Importa arquivos para a categoria. Precisa do EmbeddingGemma.
 * Ao terminar, escreve (de novo) a descrição da categoria, se `garantirModelo` for passado.
 */
export async function importar(catId, arquivos, { garantirModelo } = {}) {
  if (!nativo) throw new Error('A Biblioteca só funciona no app instalado.');
  if (!(await embeddings.instalado())) throw new Error('A Biblioteca usa o EmbeddingGemma: baixe em Ajustes → Pesquisa.');
  if (tarefa) throw new Error('Já tem uma importação em andamento.');
  const c = await categoria(catId);
  if (!c) throw new Error('Categoria não encontrada.');
  tarefa = { cat: catId, texto: 'Lendo os arquivos…', feitos: 0, total: 0, cancelar: false };
  avisar('biblioteca');
  const erros = [];
  try {
    for (const f of arquivos) {
      if (tarefa.cancelar) break;
      tarefa.texto = `Lendo ${f.name}…`;
      avisar('biblioteca');
      let doc;
      try {
        const { texto, paginas } = await extrairTexto(f);
        const trechos = emTrechosComPagina(texto);
        const id = novoId('d');
        await Filesystem.writeFile({ path: `${PASTA}/${catId}/${id}.json`, data: JSON.stringify(trechos), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
        doc = { id, nome: f.name, trechos: trechos.length, paginas, letras: texto.length, data: Date.now(), indexados: 0 };
        // vetores em lotes de 16 (progresso e cancelamento entre lotes)
        tarefa.total += trechos.length;
        const titulo = f.name.replace(/\.[^.]+$/, '');
        for (let i = 0; i < trechos.length; i += 16) {
          if (tarefa.cancelar) break;
          const lote = trechos.slice(i, i + 16);
          const ids = await embeddings.tokenizar(lote.map((t) => t.t), titulo);
          await Nativo.bibIndexar({ cat: catId, doc: id, textos: ids });
          doc.indexados += lote.length;
          tarefa.feitos += lote.length;
          tarefa.texto = `${f.name}: ${doc.indexados} de ${trechos.length} trechos`;
          avisar('biblioteca');
        }
        if (doc.indexados < trechos.length) {
          // cancelado no meio: tira o que ficou pela metade
          await Nativo.bibApagar({ cat: catId, doc: id }).catch(() => {});
          await Filesystem.deleteFile({ path: `${PASTA}/${catId}/${id}.json`, directory: Directory.Data }).catch(() => {});
          continue;
        }
        c.docs.push(doc);
        c.atualizada = Date.now();
        await salvarIndice();
      } catch (e) {
        erros.push(`${f.name}: ${e.message || e}`);
      }
    }
    if (!tarefa.cancelar && garantirModelo && c.docs.length) {
      tarefa.texto = 'Escrevendo a descrição da categoria…';
      avisar('biblioteca');
      await descrever(catId, { garantirModelo }).catch((e) => erros.push(`descrição: ${e.message || e}`));
    }
  } finally {
    tarefa = null;
    avisar('biblioteca');
  }
  return { erros };
}

/* ------------------------------ descrição da categoria ------------------------------ */

const DESCRITOR = (nome, docs) => `Você descreve o conteúdo de uma biblioteca de conhecimento offline, em português do Brasil.
Categoria: "${nome}". Documentos: ${docs}.
Abaixo estão trechos representativos de cada TEMA encontrado no conteúdo (agrupados automaticamente).
Escreva, sem introdução:
1. Uma frase dizendo o que esta categoria cobre.
2. "Temas:" e uma lista de 3 a 7 tópicos curtos (o que cada tema aborda, com termos específicos que aparecem).
3. "Bom para perguntas como:" e 3 exemplos de perguntas que este conteúdo responde.
Use só o que está nos trechos. No máximo 160 palavras.`;

export async function descrever(catId, { garantirModelo } = {}) {
  const c = await categoria(catId);
  if (!c?.docs.length) return '';
  await garantirModelo?.();
  const total = c.docs.reduce((n, d) => n + d.trechos, 0);
  const k = Math.max(2, Math.min(7, Math.round(Math.sqrt(total / 3))));
  const { temas } = await Nativo.bibTemas({ cat: catId, k });
  const blocos = [];
  for (const [ti, t] of Array.from(temas).entries()) {
    const ex = [];
    for (const e of Array.from(t.exemplos).slice(0, 2)) {
      const l = await trechosDoDoc(catId, e.doc);
      if (l[e.i]) ex.push(l[e.i].t.slice(0, 420));
    }
    blocos.push(`TEMA ${ti + 1} (${t.tamanho} trechos):\n${ex.join('\n---\n')}`);
  }
  const nomes = c.docs.map((d) => d.nome.replace(/\.[^.]+$/, '')).slice(0, 12).join('; ');
  const r = await conversar([{ role: 'system', content: DESCRITOR(c.nome, nomes) }, { role: 'user', content: blocos.join('\n\n').slice(0, 9000) }], { maxTokens: 450, temperatura: 0.3 });
  c.descricao = String(r.texto || '').trim();
  c.atualizada = Date.now();
  await salvarIndice();
  return c.descricao;
}

/* ------------------------------ buscar ------------------------------ */

/**
 * Trechos das categorias ligadas que mais combinam com a pergunta.
 * Devolve [{ cat, catNome, doc, docNome, pagina, texto, nota }] (melhor primeiro).
 */
export async function buscar(pergunta, cats, k = 10) {
  if (!nativo || !cats.length) return [];
  const consulta = await embeddings.tokenizarConsulta(pergunta);
  const r = await Nativo.bibBuscar({ cats: cats.map((c) => c.id), consulta, k });
  const out = [];
  for (const a of Array.from(r.achados || [])) {
    const c = cats.find((x) => x.id === a.cat);
    const d = c?.docs.find((x) => x.id === a.doc);
    const l = await trechosDoDoc(a.cat, a.doc);
    if (!c || !d || !l[a.i]) continue;
    out.push({ cat: c.id, catNome: c.nome, doc: d.id, docNome: d.nome, pagina: l[a.i].p, texto: l[a.i].t, nota: a.nota, i: a.i });
  }
  return out;
}

/** Junta um trecho com o seguinte quando são vizinhos no mesmo documento (dá mais contexto ao modelo). */
export async function comVizinhos(achados, extra = 1) {
  const out = [];
  for (const a of achados) {
    const l = await trechosDoDoc(a.cat, a.doc);
    const partes = [a.texto];
    for (let j = 1; j <= extra; j++) if (l[a.i + j]) partes.push(l[a.i + j].t);
    out.push({ ...a, texto: partes.join('\n') });
  }
  return out;
}

export const tamanhoCategoria = (c) => c.docs.reduce((n, d) => n + (d.letras || 0), 0);
