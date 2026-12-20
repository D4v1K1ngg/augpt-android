/**
 * Execuções (como no AuGPT do PC): cada mensagem enviada gera um registro com tudo que aconteceu —
 * etapas com tempo, cada chamada ao modelo (para que serve, tokens, velocidade, tempo, raciocínio),
 * pesquisa (consultas, páginas, trechos), ajustes usados e a resposta. Dá para ver no app e exportar
 * (uma execução, uma conversa ou tudo) para mandar e analisar.
 *
 * Guardado em Directory.Data/execucoes: indice.json (resumo de cada uma) e <id>.json (completa).
 * Fica no máximo as últimas 300.
 */
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { avisar } from './estado.js';

const PASTA = 'execucoes';
const MAX = 300;
const corta = (t, n) => { const s = String(t ?? ''); return s.length > n ? `${s.slice(0, n)}… (+${s.length - n} letras)` : s; };

let atual = null; // a execução em andamento (uma por vez: o chat só envia uma mensagem de cada vez)
export const emAndamento = () => atual;

/* ---- diagnóstico de voz: cada frase ouvida no modo voz (mesmo as que não viraram pergunta) ---- */
const CHAVE_VOZ = 'augpt.registro.voz';
const MAX_VOZ = 150;
let vozPendente = []; // frases desde a última execução (entram nela)
export function voz(evento) {
  const e = { em: new Date().toISOString(), ...evento };
  vozPendente.push(e);
  if (vozPendente.length > 10) vozPendente.shift();
  try {
    const l = JSON.parse(localStorage.getItem(CHAVE_VOZ) || '[]');
    l.push(e);
    localStorage.setItem(CHAVE_VOZ, JSON.stringify(l.slice(-MAX_VOZ)));
  } catch { /* cheio ou indisponível: o diagnóstico é opcional */ }
}
export function historicoVoz() {
  try { return JSON.parse(localStorage.getItem(CHAVE_VOZ) || '[]'); } catch { return []; }
}

/* ---- avisos e erros do console durante a execução (o que antes só aparecia no logcat) ---- */
let consoleLigado = false;
function ouvirConsole() {
  if (consoleLigado || typeof console === 'undefined') return;
  consoleLigado = true;
  for (const nivel of ['warn', 'error']) {
    const orig = console[nivel].bind(console);
    console[nivel] = (...a) => {
      orig(...a);
      if (!atual) return;
      const txt = a.map((x) => (x instanceof Error ? `${x.message}\n${(x.stack || '').split('\n').slice(0, 4).join('\n')}` : typeof x === 'object' ? (() => { try { return JSON.stringify(x); } catch { return String(x); } })() : String(x))).join(' ');
      if (atual.avisos.length < 40) atual.avisos.push({ ms: Math.round(performance.now() - atual._t0), nivel, texto: corta(txt, 1500) });
    };
  }
  addEventListener?.('unhandledrejection', (ev) => {
    if (atual && atual.avisos.length < 40) atual.avisos.push({ ms: Math.round(performance.now() - atual._t0), nivel: 'erro solto', texto: corta(String(ev.reason?.stack || ev.reason?.message || ev.reason), 1500) });
  });
}

/** Começa o registro de uma mensagem. */
export function comecar({ conversa, pedido, anexos = [], modelo, ajustes = {}, aparelho = {}, contexto = {} }) {
  ouvirConsole();
  atual = {
    id: `x${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    em: new Date().toISOString(),
    versaoApp: aparelho.versao || '',
    aparelho: aparelho.modelo ? `${aparelho.fabricante || ''} ${aparelho.modelo} · ${aparelho.soc || ''} · ${aparelho.ramTotal ? `${(aparelho.ramTotal / 1e9).toFixed(1)} GB` : ''}`.trim() : '',
    conversa: { id: conversa?.id || '', titulo: conversa?.titulo || '' },
    pedido,
    anexos: anexos.map((a) => ({ tipo: a.tipo, nome: a.nome, ...(a.duracao ? { segundos: Math.round(a.duracao) } : {}), ...(a.letras ? { letras: a.letras } : {}) })),
    modelo,
    ajustes,
    contexto, // de onde veio (voz, origem, bloqueado), histórico da conversa, estado do aparelho no começo
    voz: vozPendente.length ? vozPendente : undefined,
    avisos: [],
    resultado: 'em andamento',
    erro: null,
    duracaoMs: 0,
    _t0: performance.now(),
    etapas: [], // { nome, dados, emMs, duracaoMs }
    chamadas: [], // { etapa, para, sistema, entrada, saida, pensamento, tokens, velocidade, duracaoMs, imagens, audios }
    tokens: { entrada: 0, saida: 0 },
    resposta: '',
    fontes: [],
  };
  vozPendente = [];
  return atual;
}

/** Uma etapa (as mesmas do painel "Concluído em X s"), com o tempo desde o começo. */
export function etapa(nome, dados) {
  if (!atual) return;
  const agora = performance.now() - atual._t0;
  const ultima = atual.etapas[atual.etapas.length - 1];
  if (ultima && ultima.duracaoMs == null) ultima.duracaoMs = Math.round(agora - ultima.emMs);
  atual.etapas.push({ nome, dados: limparDados(dados), emMs: Math.round(agora) });
}

function limparDados(d) {
  if (d == null) return undefined;
  try {
    return JSON.parse(JSON.stringify(d, (k, v) => (typeof v === 'string' ? corta(v, 600) : v)));
  } catch {
    return String(d).slice(0, 600);
  }
}

/** Para que serve uma chamada, pelo começo do prompt de sistema. */
function paraQue(sistema) {
  const s = String(sistema || '');
  if (/planejador do AuGPT/.test(s)) return 'planejar a pesquisa';
  if (/confere se as fontes|conferir|responde.*falta/i.test(s) && /JSON/.test(s)) return 'conferir as fontes';
  if (/AÇÕES no celular/.test(s)) return 'entender ação no celular';
  if (/identifica o que aparece em fotos/.test(s)) return 'observar a foto';
  if (/TRANSCRITOR/.test(s)) return 'transcrever áudio';
  if (/parte \d+ de \d+ do arquivo/.test(s)) return 'ler parte do arquivo';
  if (/descreve o conteúdo de uma biblioteca/.test(s)) return 'descrever categoria da Biblioteca';
  if (/Resuma a conversa abaixo/.test(s)) return 'resumir a conversa';
  return 'escrever a resposta';
}

/** Chamado pelo motor a cada geração. */
export function chamada({ mensagens, opcoes = {}, resultado, duracaoMs, erro }) {
  if (!atual) return;
  const sistema = mensagens.find((m) => m.role === 'system')?.content || '';
  const ultima = [...mensagens].reverse().find((m) => m.role === 'user')?.content || '';
  const r = resultado || {};
  const tokEntrada = r.tokensEntrada || 0;
  const tokSaida = r.tokens || 0;
  atual.tokens.entrada += tokEntrada;
  atual.tokens.saida += tokSaida;
  atual.chamadas.push({
    etapa: atual.etapas[atual.etapas.length - 1]?.nome || '',
    para: paraQue(sistema),
    duracaoMs: Math.round(duracaoMs),
    tokens: { entrada: tokEntrada || null, saida: tokSaida || null },
    velocidade: { leitura: r.leitura ? Math.round(r.leitura) : null, geracao: r.porSegundo ? Math.round(r.porSegundo * 10) / 10 : null, primeiroTokenS: r.primeiroToken ? Math.round(r.primeiroToken * 100) / 100 : null },
    ajustes: { temperatura: opcoes.temperatura, maxTokens: opcoes.maxTokens, pensar: !!opcoes.pensar, imagens: opcoes.imagens?.length || 0, audios: opcoes.audios?.length || 0 },
    historico: mensagens.filter((m) => m.role !== 'system').length - 1,
    // o que foi junto da pergunta (histórico), em tamanho e começo de cada mensagem
    mensagens: mensagens.filter((m) => m.role !== 'system').slice(0, -1).map((m) => `${m.role}: ${corta(m.content, 160)}`),
    sistema: corta(sistema, 12000),
    entrada: corta(ultima, 2000),
    saida: corta(r.texto, 6000),
    pensamento: r.pensamento ? corta(r.pensamento, 6000) : undefined,
    ...(erro ? { erro: String(erro.message || erro) } : {}),
    ...(r.parado ? { parado: true } : {}),
  });
}

/** Fecha e salva. */
export async function terminar({ resultado = 'concluido', resposta = '', fontes = [], erro = null, uso = null, info = '', rota = '', fim = null } = {}) {
  if (!atual) return null;
  const x = atual;
  atual = null;
  const total = performance.now() - x._t0;
  const ultima = x.etapas[x.etapas.length - 1];
  if (ultima && ultima.duracaoMs == null) ultima.duracaoMs = Math.round(total - ultima.emMs);
  delete x._t0;
  Object.assign(x, {
    resultado,
    erro: erro ? String(erro.message || erro) : null,
    erroPilha: erro?.stack ? String(erro.stack).split('\n').slice(0, 8).join('\n') : undefined,
    rota: rota || undefined,
    aparelhoNoFim: fim || undefined,
    duracaoMs: Math.round(total),
    resposta: corta(resposta, 20000),
    fontes: (fontes || []).map((f) => ({ titulo: f.titulo, site: f.site, url: f.url || undefined })),
    memoria: uso?.tokens ? { tokens: uso.tokens, lembrouMensagens: uso.lembra, cortou: !!uso.cortou } : undefined,
    info,
    tempoModeloMs: x.chamadas.reduce((n, c) => n + c.duracaoMs, 0),
  });
  try {
    await Filesystem.writeFile({ path: `${PASTA}/${x.id}.json`, data: JSON.stringify(x), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
    const ix = await indice();
    ix.unshift({ id: x.id, em: x.em, conversa: x.conversa, pedido: corta(x.pedido, 140), modelo: x.modelo, resultado: x.resultado, duracaoMs: x.duracaoMs, chamadas: x.chamadas.length, tokens: x.tokens });
    const sobra = ix.splice(MAX);
    for (const v of sobra) Filesystem.deleteFile({ path: `${PASTA}/${v.id}.json`, directory: Directory.Data }).catch(() => {});
    await salvarIndice(ix);
  } catch (e) {
    console.warn('[execuções] não salvou', e);
  }
  avisar('execucoes');
  return x;
}

/* ------------------------------ leitura ------------------------------ */

let cache = null;
export async function indice() {
  if (cache) return cache;
  try {
    const r = await Filesystem.readFile({ path: `${PASTA}/indice.json`, directory: Directory.Data, encoding: Encoding.UTF8 });
    cache = JSON.parse(r.data);
  } catch {
    cache = [];
  }
  return cache;
}
async function salvarIndice(ix) {
  cache = ix;
  await Filesystem.writeFile({ path: `${PASTA}/indice.json`, data: JSON.stringify(ix), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
}

export async function ler(id) {
  try {
    const r = await Filesystem.readFile({ path: `${PASTA}/${id}.json`, directory: Directory.Data, encoding: Encoding.UTF8 });
    return JSON.parse(r.data);
  } catch {
    return null;
  }
}

export async function apagarTudo() {
  await Filesystem.rmdir({ path: PASTA, directory: Directory.Data, recursive: true }).catch(() => {});
  cache = [];
  avisar('execucoes');
}

/* ------------------------------ relatório ------------------------------ */

const seg = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

/** Uma execução em Markdown (fácil de ler e de colar numa conversa). */
export function emMarkdown(x) {
  const l = [];
  l.push(`# Execução ${x.id} · ${new Date(x.em).toLocaleString('pt-BR')}`);
  l.push(`- **Pedido:** ${x.pedido || '(só anexo)'}`);
  if (x.anexos?.length) l.push(`- **Anexos:** ${x.anexos.map((a) => `${a.tipo} "${a.nome}"`).join(', ')}`);
  l.push(`- **Conversa:** ${x.conversa?.titulo || ''}`);
  l.push(`- **Modelo:** ${x.modelo} · **App:** ${x.versaoApp} · **Aparelho:** ${x.aparelho}`);
  l.push(`- **Ajustes:** ${Object.entries(x.ajustes || {}).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')}`);
  l.push(`- **Resultado:** ${x.resultado}${x.erro ? ` — ${x.erro}` : ''} · **Total:** ${seg(x.duracaoMs)} (modelo: ${seg(x.tempoModeloMs || 0)}) · **Tokens:** ${x.tokens.entrada} lidos, ${x.tokens.saida} gerados`);
  if (x.memoria) l.push(`- **Memória:** ${x.memoria.tokens} tokens · lembrou ${x.memoria.lembrouMensagens} mensagens${x.memoria.cortou ? ' · cortou histórico' : ''}`);
  if (x.rota) l.push(`- **Rota:** ${x.rota}`);
  if (x.contexto && Object.keys(x.contexto).length) l.push(`- **Contexto:** ${Object.entries(x.contexto).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')}`);
  if (x.aparelhoNoFim) l.push(`- **Aparelho no fim:** ${JSON.stringify(x.aparelhoNoFim)}`);
  if (x.erroPilha) l.push('', '```', x.erroPilha, '```');
  if (x.voz?.length) {
    l.push('', '## Voz (o que o microfone ouviu antes deste pedido)');
    for (const v of x.voz) l.push(`- ${v.origem} · ouviu “${v.ouviu || ''}” → usado “${v.usado || ''}” · ${v.motivo} · ${seg(v.duracaoMs || 0)}${v.diag?.length ? ` · \`${corta(v.diag.map((d) => `${d.ms}:${d.e}${d.d != null ? `(${typeof d.d === 'object' ? JSON.stringify(d.d) : d.d})` : ''}`).join(' '), 900)}\`` : ''}`);
  }
  if (x.avisos?.length) {
    l.push('', '## Avisos e erros do app');
    for (const a of x.avisos) l.push(`- ${seg(a.ms)} · ${a.nivel}: ${a.texto.replace(/\n/g, ' ⏎ ')}`);
  }
  l.push('', '## Etapas');
  for (const e of x.etapas) l.push(`- ${seg(e.emMs)} · **${e.nome}** (${seg(e.duracaoMs || 0)})${e.dados ? ` — \`${corta(JSON.stringify(e.dados), 400)}\`` : ''}`);
  l.push('', '## Chamadas ao modelo');
  x.chamadas.forEach((c, i) => {
    l.push(`### ${i + 1}. ${c.para} (etapa ${c.etapa}) · ${seg(c.duracaoMs)}`);
    l.push(`tokens: ${c.tokens.entrada ?? '?'} lidos / ${c.tokens.saida ?? '?'} gerados · leitura ${c.velocidade.leitura ?? '?'} tok/s · geração ${c.velocidade.geracao ?? '?'} tok/s · 1º token ${c.velocidade.primeiroTokenS ?? '?'} s · temp ${c.ajustes.temperatura} · pensar ${c.ajustes.pensar}${c.ajustes.imagens ? ` · ${c.ajustes.imagens} imagem(ns)` : ''}${c.ajustes.audios ? ` · ${c.ajustes.audios} áudio(s)` : ''}${c.erro ? ` · ERRO: ${c.erro}` : ''}`);
    l.push('<details><summary>sistema</summary>', '', '```', c.sistema, '```', '</details>', '');
    if (c.mensagens?.length) l.push('<details><summary>histórico enviado</summary>', '', ...c.mensagens.map((m) => `- ${m}`), '</details>', '');
    l.push(`**Entrada:** ${c.entrada}`, '');
    if (c.pensamento) l.push('<details><summary>raciocínio</summary>', '', c.pensamento, '</details>', '');
    l.push('**Saída:**', '', '```', c.saida, '```', '');
  });
  l.push('## Resposta final', '', x.resposta || '(vazia)', '');
  if (x.fontes?.length) l.push('## Fontes', ...x.fontes.map((f) => `- ${f.titulo} (${f.site})${f.url ? ` ${f.url}` : ''}`), '');
  return l.join('\n');
}
