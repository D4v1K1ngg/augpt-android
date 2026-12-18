/**
 * Notas e lembretes do AuGPT. Uma nota pode ter um lembrete (horário + repetição); o lado nativo
 * (Lembretes.kt) toca na hora, com o app fechado e depois de reiniciar o celular.
 *
 * Nota: { id, texto, categoria, criada, atualizada, feito, lembrete: { quando, repetir } | null, origem }
 * Guardado em Directory.Data/notas.json. Busca pelo sentido com o EmbeddingGemma (se baixado) ou pelas palavras.
 */
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { avisar, cfg, salvarCfg } from './estado.js';
import { Sistema, nativo } from './sistema.js';
import * as embeddings from './embeddings.js';
import { notasPorPalavras } from './pesquisa.js';

const ARQUIVO = 'notas.json';
export const CATEGORIAS = ['Tarefas', 'Compras', 'Trabalho', 'Estudos', 'Casa', 'Ideias', 'Saúde', 'Finanças', 'Pessoal', 'Outros'];
export const REPETIR = { nao: 'Uma vez', diario: 'Todo dia', semanal: 'Toda semana', mensal: 'Todo mês', anual: 'Todo ano' };

let notas = null;
const novoId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function carregar() {
  if (notas) return notas;
  try {
    const r = await Filesystem.readFile({ path: ARQUIVO, directory: Directory.Data, encoding: Encoding.UTF8 });
    notas = JSON.parse(r.data);
  } catch {
    try { notas = JSON.parse(localStorage.getItem('augpt.notas') || '[]'); } catch { notas = []; }
  }
  return notas;
}

async function gravar() {
  const dados = JSON.stringify(notas);
  try {
    await Filesystem.writeFile({ path: ARQUIVO, data: dados, directory: Directory.Data, encoding: Encoding.UTF8 });
  } catch {
    try { localStorage.setItem('augpt.notas', dados); } catch { /* sem espaço */ }
  }
  avisar('notas');
  enviarPendencias();
}

export async function lista() {
  await carregar();
  return [...notas].sort((a, b) => (b.atualizada || b.criada) - (a.atualizada || a.criada));
}

export async function pegar(id) {
  await carregar();
  return notas.find((n) => n.id === id) || null;
}

/** Título curto para a notificação: primeira linha, até 60 letras. */
export const tituloDe = (t) => {
  const l = String(t || '').trim().split('\n')[0];
  return l.length > 60 ? `${l.slice(0, 57)}…` : l;
};

async function agendar(n) {
  if (!nativo) return;
  if (!n.lembrete || n.feito) {
    await Sistema.lembreteRemover({ id: n.id }).catch(() => {});
    return;
  }
  const r = await Sistema.lembreteSalvar({ id: n.id, titulo: tituloDe(n.texto), texto: n.texto.length > 60 ? n.texto : '', quando: n.lembrete.quando, repetir: n.lembrete.repetir || 'nao' });
  if (r?.quando) n.lembrete.quando = r.quando;
}

/** Cria ou atualiza. Devolve a nota salva. */
export async function salvar(dados) {
  await carregar();
  const agora = Date.now();
  let n = dados.id ? notas.find((x) => x.id === dados.id) : null;
  if (n) Object.assign(n, dados, { atualizada: agora });
  else {
    n = { id: novoId(), texto: '', categoria: 'Outros', criada: agora, atualizada: agora, feito: false, lembrete: null, origem: 'app', ...dados };
    notas.push(n);
  }
  n.texto = String(n.texto || '').trim();
  if (!CATEGORIAS.includes(n.categoria)) n.categoria = 'Outros';
  await agendar(n);
  await gravar();
  return n;
}

export async function apagar(id) {
  await carregar();
  notas = notas.filter((n) => n.id !== id);
  if (nativo) await Sistema.lembreteRemover({ id }).catch(() => {});
  await gravar();
}

/** Marca como feita (ou desfaz). Lembrete que repete: "feito" vale para a vez atual, a nota continua. */
export async function concluir(id, feito = true) {
  const n = await pegar(id);
  if (!n) return;
  if (feito && n.lembrete && n.lembrete.repetir && n.lembrete.repetir !== 'nao') {
    n.ultimaVezFeita = Date.now();
    await gravar();
    return;
  }
  n.feito = feito;
  n.atualizada = Date.now();
  await agendar(n);
  await gravar();
}

/** Pendentes: não feitas, com lembrete ou de tarefas/compras. */
export async function pendentes() {
  const l = await lista();
  return l.filter((n) => !n.feito && (n.lembrete || ['Tarefas', 'Compras'].includes(n.categoria)))
    .sort((a, b) => (a.lembrete?.quando || Infinity) - (b.lembrete?.quando || Infinity));
}

/** Busca: pelo sentido (EmbeddingGemma) misturado com as palavras. */
export async function buscar(pergunta, k = 6) {
  const l = await lista();
  if (!l.length || !pergunta.trim()) return [];
  const textos = l.map((n) => `${n.categoria}: ${n.texto}`);
  const porPalavra = notasPorPalavras(textos, pergunta);
  let porSentido = null;
  try {
    if (await embeddings.disponivel()) porSentido = await embeddings.pontuar(pergunta, l.map((n) => ({ texto: n.texto, titulo: n.categoria })));
  } catch { /* fica só com as palavras */ }
  const notasFinais = l.map((n, i) => ({ n, nota: porSentido ? porSentido[i] * 0.8 + porPalavra[i] * 0.2 : porPalavra[i] }));
  const corte = porSentido ? 0.3 : 0.15;
  return notasFinais.filter((x) => x.nota >= corte).sort((a, b) => b.nota - a.nota).slice(0, k).map((x) => x.n);
}

/** Ao abrir o app: traz o "Feito" tocado na notificação e o próximo horário dos que repetem. */
export async function sincronizar() {
  if (!nativo) return;
  await carregar();
  // notas feitas na janelinha rápida (widget/atalho) sem abrir o app
  const rap = await Sistema.notasRapidas().catch(() => null);
  for (const x of rap?.notas || []) {
    if (!String(x.texto || '').trim()) continue;
    const n = { id: novoId(), texto: String(x.texto).trim(), categoria: 'Outros', criada: x.em || Date.now(), atualizada: x.em || Date.now(), feito: false, lembrete: null, origem: 'rapida' };
    notas.push(n);
  }
  const r = await Sistema.lembretesEstado().catch(() => null);
  if (!r) { if (rap?.notas?.length) await gravar(); return; }
  let mudou = !!rap?.notas?.length;
  for (const f of r.feitos || []) {
    const n = notas.find((x) => x.id === f.id);
    if (!n) continue;
    if (n.lembrete?.repetir && n.lembrete.repetir !== 'nao') n.ultimaVezFeita = f.em;
    else { n.feito = true; n.atualizada = f.em; }
    mudou = true;
  }
  for (const it of r.itens || []) {
    const n = notas.find((x) => x.id === it.id);
    if (n?.lembrete && n.lembrete.quando !== it.quando) { n.lembrete.quando = it.quando; mudou = true; }
  }
  if (mudou) await gravar();
  else enviarPendencias();
  return { exato: r.exato };
}

/** Manda as pendências para o Resumo do dia (o nativo monta a notificação sem abrir o app). */
async function enviarPendencias() {
  if (!nativo) return;
  const p = (await pendentes().catch(() => [])).filter((n) => !n.lembrete).map((n) => tituloDe(n.texto)).slice(0, 10);
  Sistema.pendenciasResumo({ textos: p }).catch(() => {});
}

/* ------------------------------ resumo do dia ------------------------------ */

export function proximoHorario(hhmm) {
  const [h, m] = String(hhmm || '07:30').split(':').map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Liga, desliga ou muda a hora do Resumo do dia. */
export async function configurarResumo(ligado, hora = cfg.resumoHora || '07:30') {
  cfg.resumoDia = ligado;
  cfg.resumoHora = hora;
  salvarCfg();
  if (!nativo) return;
  if (ligado) await Sistema.lembreteSalvar({ id: 'resumo-dia', titulo: 'Resumo do dia', tipo: 'resumo', quando: proximoHorario(hora), repetir: 'diario' });
  else await Sistema.lembreteRemover({ id: 'resumo-dia' }).catch(() => {});
}

/* ------------------------------ texto ------------------------------ */

export function quandoTexto(ms, repetir = 'nao') {
  const d = new Date(ms);
  const hoje = new Date();
  const amanha = new Date(Date.now() + 864e5);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  let dia;
  if (d.toDateString() === hoje.toDateString()) dia = 'Hoje';
  else if (d.toDateString() === amanha.toDateString()) dia = 'Amanhã';
  else dia = d.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${dia} · ${hora}${repetir && repetir !== 'nao' ? ` · ${REPETIR[repetir].toLowerCase()}` : ''}`;
}

/** Lista em Markdown para o chat. */
export function emMarkdown(lista) {
  return lista.map((n) => `- ${n.feito ? '~~' : ''}${n.texto.replace(/\n+/g, ' ')}${n.feito ? '~~' : ''}${n.lembrete ? ` — ⏰ ${quandoTexto(n.lembrete.quando, n.lembrete.repetir)}` : ''} · ${n.categoria}`).join('\n');
}
