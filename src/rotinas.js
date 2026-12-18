/**
 * Rotinas: uma frase ("bom dia") ou um horário dispara uma sequência de pedidos ao AuGPT.
 * Rotina: { id, nome, frase, hora ('' = sem horário), dias [0..6] (0 = domingo), passos: [texto], ligada }
 * Com horário: o celular avisa na hora (notificação) e, ao tocar, a rotina roda.
 * (O modelo roda dentro do app, então não dá para rodar sozinha com o app fechado.)
 */
import { cfg, salvarCfg, avisar } from './estado.js';
import { Sistema, nativo } from './sistema.js';

const sem = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();

export const EXEMPLOS = [
  { nome: 'Bom dia', frase: 'bom dia', hora: '', dias: [1, 2, 3, 4, 5], passos: ['Quais são meus compromissos e lembretes de hoje?', 'Resuma minhas notificações das últimas 12 horas', 'Quais as principais notícias de hoje no Brasil e de tecnologia?'] },
  { nome: 'Resumo da semana', frase: 'resumo da semana', hora: '', dias: [0], passos: ['O que tenho pendente?', 'Quais são os meus compromissos da próxima semana?'] },
  { nome: 'Saindo de casa', frase: 'estou saindo', hora: '', dias: [], passos: ['Como está a bateria?', 'O que tenho pendente para hoje?'] },
];

export function lista() {
  return Array.isArray(cfg.rotinas) ? cfg.rotinas : [];
}

function gravar(l) {
  cfg.rotinas = l;
  salvarCfg();
  avisar('rotinas');
}

/** Próximo horário de uma rotina (respeitando os dias da semana). */
function proximo(r) {
  if (!r.hora) return 0;
  const [h, m] = r.hora.split(':').map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  for (let i = 0; i < 8; i++) {
    const dia = new Date(d.getTime() + i * 864e5);
    if (dia.getTime() > Date.now() + 30e3 && (!r.dias?.length || r.dias.includes(dia.getDay()))) return dia.getTime();
  }
  return 0;
}

/** Agenda no nativo (diário; nos dias fora da lista, o app só reagenda ao abrir). */
async function agendar(r) {
  if (!nativo) return;
  const id = `rotina-${r.id}`;
  const q = r.ligada !== false ? proximo(r) : 0;
  if (!q) { await Sistema.lembreteRemover({ id }).catch(() => {}); return; }
  // todos os dias → repete sozinho; só alguns dias → uma vez (o app reagenda ao abrir e ao rodar)
  const todos = !r.dias?.length || r.dias.length === 7;
  await Sistema.lembreteSalvar({ id, titulo: `Rotina: ${r.nome}`, texto: `Toque para rodar “${r.nome}”`, quando: q, repetir: todos ? 'diario' : 'nao', tipo: 'rotina' }).catch(() => {});
}

export async function salvar(r) {
  const l = lista().filter((x) => x.id !== r.id);
  const nova = { ligada: true, dias: [], passos: [], hora: '', ...r, id: r.id || `r${Date.now().toString(36)}` };
  nova.passos = nova.passos.map((p) => String(p).trim()).filter(Boolean);
  l.push(nova);
  gravar(l);
  await agendar(nova);
  return nova;
}

export async function apagar(id) {
  gravar(lista().filter((x) => x.id !== id));
  if (nativo) await Sistema.lembreteRemover({ id: `rotina-${id}` }).catch(() => {});
}

export const pegar = (id) => lista().find((r) => r.id === id) || null;

/** A frase digitada/falada é o gatilho de alguma rotina? ("bom dia", "bom dia!", "Bom dia, AuGPT") */
export function porFrase(texto) {
  const t = sem(texto).replace(/\b(augpt|pipo)\b/g, '').trim();
  if (!t || t.length > 60) return null;
  return lista().find((r) => r.ligada !== false && r.frase && sem(r.frase) === t) || null;
}

/** Ao abrir o app: reagenda as que têm horário (as de alguns dias da semana não repetem sozinhas). */
export async function reagendarTodas() {
  for (const r of lista()) await agendar(r);
}

export const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
