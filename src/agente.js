/**
 * O agente do AuGPT Android: entender → buscar → ler → escolher os trechos → conferir → (2ª rodada) → escrever.
 *
 * Trazido do AuGPT desktop (src/agent), em versão para um modelo de 2–8B no celular:
 *  - o TIPO do pedido decide por regra de código, não pelo modelo (tipo-de-pedido.js: "o 7B classifica
 *    diferente a cada execução"); aqui: novidade, produto, guia, explicação ou livre;
 *  - as consultas seguem o tipo (novidade: o ano, notícia/patch notes/roadmap e Reddit);
 *  - os trechos das páginas são escolhidos pelo sentido com o EmbeddingGemma, como no desktop
 *    (embed-paginas.js), e páginas fora do assunto caem (mesma margem de 0,25 da melhor);
 *  - antes de escrever, o modelo confere se as fontes respondem; se não, uma 2ª rodada mirada no que falta.
 */
import { cfg, acharModelo } from './estado.js';
import * as ajuda from './ajuda.js';
import * as youtube from './youtube.js';
import * as rapidas from './rapidas.js';
import { nativo as ehNativo } from './ferramentas.js';
import { conversar } from './motor.js';
import { buscar, escolher, ler, dominio, notasPorPalavras, emTrechos, buscarImagens } from './pesquisa.js';
import * as visao from './visao.js';
import * as acoes from './acoes.js';
import * as notas from './notas.js';
import * as ferramentas from './ferramentas.js';
import * as memoria from './memoria.js';
import * as bib from './biblioteca.js';
import * as embeddings from './embeddings.js';

const agora = () => new Date();
const hoje = () => agora().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export const PROFUNDIDADE = {
  rapida: { nome: 'Rápida', paginas: 3, porPagina: 1500, consultas: 2, rodadas: 1 },
  normal: { nome: 'Normal', paginas: 5, porPagina: 1300, consultas: 3, rodadas: 2 },
  funda: { nome: 'Funda', paginas: 8, porPagina: 1100, consultas: 4, rodadas: 2 },
};

const sem = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/* ------------------------------ tipo do pedido (regra de código) ------------------------------ */

const MESES = 'janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';
const NOVIDADE = new RegExp(`\\b(novidades?|lancament\\w*|lanca(r|ra|m)?|vai (sair|lancar|chegar|ter|vir)|vao (sair|chegar|lancar)|quando (sai|chega|lanca|vai)|proxim[oa]s?|futur\\w*|em breve|roadmap|patch\\w*|atualizac\\w*|update\\w*|noticias?|hoje|ontem|essa semana|esta semana|este mes|esse mes|${MESES}|anunci\\w*|rumor\\w*|vazament\\w*|leaks?|temporada|season|evento|202\\d)\\b`);
const EXPLICACAO = /^(por que|porque|pq|como funciona|como funcionam|o que (e|sao|significa)|quem (e|foi)|explique|explica|me explica|qual a diferenca entre|diferenca entre|para que serve|pra que serve|de onde vem)\b|\b(como funciona|o que significa|para que serve)\b/;
const ESCOLHA = /\b(melhor(es)?(?! (forma|maneira|jeito|modo|hora)\b)|top \d+|qual (comprar|escolher|pegar)|recomend\w*|indica\w*|compar\w*|versus|vs|vale (mais )?a pena|qual (e )?(o |a )?melhor|custo ?beneficio|preco|precos|quanto custa|onde comprar|ficha tecnica|especificac\w+|(e|eh) bom( (para|pra)\b)?|presta|review)\b/;
const GUIA = /\b(taticas?|estrategias?|dicas?|tutorial|guia|passo a passo|macetes?|truques?|como (melhorar|jogar|ganhar|treinar|aprender|fazer|configurar))\b/;

export function tipoDoPedido(texto) {
  const t = sem(texto);
  if (EXPLICACAO.test(t) && !NOVIDADE.test(t)) return 'explicacao';
  if (NOVIDADE.test(t)) return 'novidade';
  if (ESCOLHA.test(t)) return 'produto';
  if (GUIA.test(t)) return 'guia';
  return 'livre';
}

/* ------------------------------ histórico ------------------------------ */

/** Estimativa de tokens (português: ~3,5 letras por token). */
export const tokensDe = (t) => Math.ceil(String(t || '').length / 3.5);

/**
 * As últimas mensagens que cabem: no máximo `turnos` idas e voltas, cada uma cortada em `porMensagem` letras,
 * e só até sobrar espaço no contexto do modelo depois do que já está `reservado` (sistema, fontes, resposta).
 */
function historicoCurto(historico, turnos = 4, porMensagem = 1200, reservado = 0, contexto = 0) {
  const todas = historico.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-turnos * 2);
  if (!contexto) return todas.map((m) => ({ role: m.role, content: String(m.content).slice(0, porMensagem) }));
  let livre = contexto - reservado;
  const fica = [];
  for (let i = todas.length - 1; i >= 0; i--) {
    const c = String(todas[i].content).slice(0, porMensagem);
    const t = tokensDe(c) + 8;
    if (t > livre) break;
    livre -= t;
    fica.unshift({ role: todas[i].role, content: c });
  }
  // o Gemma quer começar pelo usuário
  while (fica.length && fica[0].role === 'assistant') fica.shift();
  return fica;
}

/** Resume uma conversa longa em poucas linhas, para continuar numa conversa nova sem perder o fio. */
export async function resumirConversa(mensagens, resumoAnterior = '') {
  const texto = mensagens
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => `${m.role === 'user' ? 'Usuário' : 'AuGPT'}: ${String(m.content).slice(0, 700)}`)
    .join('\n\n')
    .slice(-9000);
  const r = await conversar(
    [
      { role: 'system', content: 'Resuma a conversa abaixo em português do Brasil, em no máximo 8 tópicos curtos: o que o usuário quer, o que já foi respondido (com nomes, números e conclusões) e o que ficou pendente. Só os tópicos, sem introdução.' },
      { role: 'user', content: `${resumoAnterior ? `Resumo do que veio antes:\n${resumoAnterior}\n\n` : ''}Conversa:\n${texto}` },
    ],
    { maxTokens: 400, temperatura: 0.2 },
  );
  return String(r.texto || '').trim();
}

function lerJson(t) {
  const m = String(t).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

/* ------------------------------ 1. entender ------------------------------ */

const DICA_DO_TIPO = {
  novidade: (ano) => `É uma pergunta sobre NOVIDADES/FUTURO. Escreva consultas de notícia, com o ano (${ano}${/dezembro/.test(sem(hoje())) ? ` ou ${ano + 1}` : ''}): uma em português, uma em inglês com termos como "patch notes", "roadmap", "announcement" ou "leak", e uma terminando em "reddit". Não busque catálogos ou bases de dados de itens.`,
  produto: () => 'É uma ESCOLHA DE PRODUTO. Inclua uma consulta pela ficha técnica/review e outra terminando em "reddit" (em inglês), com o uso que o usuário disse.',
  guia: () => 'É um pedido de GUIA/DICAS. Inclua uma consulta em inglês com "guide" ou "tips" e outra terminando em "reddit".',
  explicacao: () => 'É um pedido de EXPLICAÇÃO. 1 ou 2 consultas diretas bastam (enciclopédias e sites de referência são bons).',
  livre: () => '',
};

const PLANEJADOR = (n, tipo) => `Você é o planejador do AuGPT, um assistente de pesquisa. Hoje é ${hoje()}.
Decida se a ÚLTIMA mensagem do usuário precisa de pesquisa na internet.
Precisa: fatos atuais, notícias, lançamentos, preços, produtos, especificações, comparativos, opiniões de usuários, pessoas, lugares, clima, qualquer coisa que possa ter mudado ou que você não saiba com certeza.
Não precisa: conversa casual, cumprimentos, contas, escrita criativa, tradução, explicação de conceitos estáveis.
Se precisar, escreva de 1 a ${n} consultas curtas e DIFERENTES entre si (ângulos diferentes, não a mesma frase reescrita), como alguém digitaria num buscador. Use o contexto da conversa para resolver "ele", "esse", "e o outro?".
${DICA_DO_TIPO[tipo](agora().getFullYear())}
Responda SOMENTE com o JSON numa única linha, sem crases e sem espaços extras: {"pesquisar":true,"consultas":["...","..."]}`;

// no modo automático, isto sempre pesquisa (o modelo pequeno às vezes acha que "sabe" e responde sem):
// produto com nome e modelo (atk z1, rtx 5070, s26), "é bom?", "vale a pena", "recomenda", preço, review…
const FORCA_PESQUISA = /\b([a-z]{1,6}[- ]?\d{1,5}[a-z]{0,4}|\d{2,5}[a-z]{1,3})\b.*\b(e bom|eh bom|presta|vale|recomend\w*|confiavel|qualidade|review|opini\w*|compensa)\b|\b(e bom|eh bom|presta|vale a pena|recomend\w*|confiavel|compensa|review|opini\w*|preco|quanto custa|onde comprar)\b.*\b([a-z]{1,6}[- ]?\d{1,5}[a-z]{0,4})\b/;

const PARECE_PESQUISA = /\b(melhor|melhores|preco|quanto custa|vale a pena|comparar|versus|vs|noticia|hoje|agora|atual|lancament\w*|review|especifica\w*|onde comprar|clima|previsao|quem e|quando|202\d)\b/;

export async function planejar(pergunta, historico, modo, prof, tipo, resumo = '', { leve = false } = {}) {
  if (modo === 'nunca') return { pesquisar: false, consultas: [] };
  let plano = null;
  // modelos leves (450M–2B) não seguem o formato do planejador (repetiam o próprio prompt como busca):
  // decide por regras e busca com as palavras da pessoa
  if (leve) plano = { pesquisar: PARECE_PESQUISA.test(sem(pergunta)) || ehFatual(pergunta), consultas: [] };
  else try {
    const { texto } = await conversar(
      [{ role: 'system', content: PLANEJADOR(prof.consultas, tipo) + (resumo ? `\n\nResumo da conversa até aqui:\n${resumo.slice(0, 1200)}` : '') }, ...historicoCurto(historico, 2, 500), { role: 'user', content: pergunta }],
      { maxTokens: 140, temperatura: 0.2 },
    );
    plano = lerJson(texto);
  } catch (e) {
    console.warn('[agente] planejador falhou', e);
  }
  let consultas = (Array.isArray(plano?.consultas) ? plano.consultas : []).map((c) => String(c).trim()).filter((c) => c.length > 2 && !consultaEstranha(c));
  let pesquisar = plano ? !!plano.pesquisar : PARECE_PESQUISA.test(sem(pergunta));
  if (modo === 'sempre' || tipo === 'novidade') pesquisar = true;
  if (modo === 'auto' && (['produto', 'guia'].includes(tipo) || FORCA_PESQUISA.test(sem(pergunta)))) pesquisar = true;
  if (!pesquisar) return { pesquisar: false, consultas: [] };
  if (!consultas.length) consultas.push(pergunta.slice(0, 120));

  // o que o tipo pede e o modelo pequeno às vezes esquece
  const ano = agora().getFullYear();
  if (tipo === 'novidade' && !consultas.some((c) => /\b20\d\d\b/.test(c))) consultas[0] = `${consultas[0]} ${ano}`;
  if (['novidade', 'produto', 'guia'].includes(tipo) && !consultas.some((c) => /reddit/i.test(c))) {
    consultas.push(`${consultas[consultas.length > 1 ? 1 : 0].replace(/\b20\d\d\b/g, '').trim()} reddit`);
  }
  // sem repetidas
  const vistas = new Set();
  consultas = consultas.filter((c) => { const k = sem(c).replace(/\W+/g, ' ').trim(); if (vistas.has(k)) return false; vistas.add(k); return true; });
  return { pesquisar: true, consultas: consultas.slice(0, prof.consultas + 1) };
}

/**
 * Pergunta de fato (quem, qual, o que disse, quando…): um modelo leve de cabeça inventa
 * ("Balaão disse: vamos começar a ler…"); com as fontes ele acerta. Conversa, opinião, texto criativo e conta não entram.
 */
export function ehFatual(pergunta) {
  const t = sem(pergunta).replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.split(' ').length < 3) return false;
  if (/\b(voce|vc|tu|te|seu nome|achas?|opiniao|prefere|gosta)\b/.test(t)) return false;
  if (/^(escrev|cri[ae]|invent|fa[cz]a? um|me conta uma|conte uma|traduz|resum|corrig|reescrev|calcul)/.test(t) || /\d\s*[-+*/x^]\s*\d/.test(t)) return false;
  return /^(qual|quais|quem|quando|onde|quanto|quantos|quantas|o que|oque|por que|porque|como (foi|era|surgiu|morreu|nasceu|aconteceu|comecou|terminou)|em que ano|de onde)\b/.test(t);
}

/** Consulta que é pedaço do prompt ou modelo de exemplo ("[sua localização]", "mensagem do usuário"…). */
export const consultaEstranha = (c) => /\[[^\]]*\]|mensagem do usu[aá]rio|pesquisa na internet\?|\bjson\b|"pesquisar"|consultas?:/i.test(c);

/** Corta o que for o prompt vazando na resposta (modelos pequenos às vezes continuam escrevendo as regras). */
export function semVazamento(t) {
  const s = String(t || '');
  const m = s.search(/\n\s*(#{1,3}\s*Regras|Regras:\s*\n|-\s*Comece DIRETO|FONTES:\s*\n|Hoje é [^\n]*\nResponda em português)/);
  return (m > 0 ? s.slice(0, m) : s)
    .replace(/^\s*(claro[,!.]?\s*)?(vou|vamos) (falar|responder|dizer)( isso)? em voz alta[:.]?\s*/i, '') // o 450M narrava o prompt de voz
    .trim();
}

/* ------------------------------ 2. buscar e ler ------------------------------ */

/** Os 2 melhores vídeos (com fala) viram fontes como as páginas: título, canal e o que é dito, com horários. */
async function videosDaPesquisa(consulta, ui) {
  const achados = (await youtube.buscar(consulta, 6)).filter((v) => v.duracao >= 45 && v.duracao <= 40 * 60).slice(0, 3);
  if (!achados.length) return [];
  ui.etapa('youtube', { texto: 'Assistindo vídeos do YouTube', videos: achados.map((v) => v.titulo) });
  const lidos = await Promise.all(achados.map((v) => youtube.assistir(v.url, { ouvir: false, comentarios: 8 }).catch(() => null)));
  return lidos.filter((v) => v && !v.semFala).slice(0, 2).map((v) => {
    const trechos = [];
    for (let i = 0; i < v.texto.length; i += 1100) trechos.push(v.texto.slice(i, i + 1200));
    return { url: v.url, site: v.fonte.site, titulo: v.nome, trechos, video: true };
  });
}

async function coletar(consultas, quantas, { tipo, excluir, ui, minimo, pergunta }) {
  ui.etapa('buscar', { consultas });
  const listas = await Promise.all(consultas.map((q) => buscar(q).catch(() => [])));
  const candidatos = escolher(listas, quantas + 6, { tipo, excluir });
  if (!candidatos.length) return { lidas: [], candidatos };

  ui.etapa('ler', { paginas: candidatos.slice(0, quantas).map((c) => ({ url: c.url, site: c.site })) });
  const lidas = [];
  let proxima = quantas;
  const tentar = async (c) => {
    excluir.add(c.url.replace(/#.*$/, '').replace(/\/$/, ''));
    try {
      const p = await ler(c);
      const pagina = { ...c, ...p };
      lidas.push(pagina);
      if (pergunta) adiantarNotas(pagina, pergunta);
      ui.etapa('pagina', { url: c.url, ok: true });
    } catch (e) {
      ui.etapa('pagina', { url: c.url, ok: false, erro: e.message });
      // falhou: vai para a próxima candidata, até completar o que se pediu
      if (proxima < candidatos.length) {
        const reserva = candidatos[proxima++];
        ui.etapa('pagina', { url: reserva.url, site: reserva.site, nova: true });
        await tentar(reserva);
      }
    }
  };
  await Promise.all(candidatos.slice(0, quantas).map(tentar));
  // ainda abaixo do mínimo (muitas falharam): mais uma leva das que sobraram
  while (lidas.length < minimo && proxima < candidatos.length) {
    const lote = candidatos.slice(proxima, proxima + (minimo - lidas.length));
    proxima += lote.length;
    lote.forEach((c) => ui.etapa('pagina', { url: c.url, site: c.site, nova: true }));
    await Promise.all(lote.map(tentar));
  }
  return { lidas, candidatos };
}

/* ------------------------------ 3. escolher os trechos ------------------------------ */

/**
 * Para cada página, os trechos mais ligados à pergunta (pelo sentido com o EmbeddingGemma, ou pelas palavras),
 * na ordem original, até `porPagina` letras. Página bem abaixo da melhor (fora do assunto) sai.
 */
// notas do EmbeddingGemma já calculadas (pergunta + trecho → nota): a 2ª rodada e as páginas pontuadas
// enquanto as outras ainda baixavam não são recalculadas
const notasCache = new Map();
let filaNotas = Promise.resolve();
const POR_PAGINA_EMBED = 16; // trechos por página que vão para o embedding (pré-filtro pelas palavras)
const chaveNota = (pergunta, titulo, texto) => `${pergunta}\u0000${titulo}\u0000${texto}`;

function candidatosDaPagina(l, pergunta) {
  const notasP = notasPorPalavras(l.trechos, pergunta);
  return l.trechos.map((_, i) => i).sort((a, b) => notasP[b] - notasP[a]).slice(0, POR_PAGINA_EMBED);
}

/** Pontua só o que ainda não está no cache, um pedido por vez no nativo. */
function pontuarComCache(pergunta, lista) {
  const faltam = lista.filter((x) => !notasCache.has(chaveNota(pergunta, x.titulo, x.texto)));
  const tarefa = filaNotas.then(async () => {
    const ainda = faltam.filter((x) => !notasCache.has(chaveNota(pergunta, x.titulo, x.texto)));
    if (ainda.length) {
      const notas = await embeddings.pontuar(pergunta, ainda);
      ainda.forEach((x, k) => notasCache.set(chaveNota(pergunta, x.titulo, x.texto), notas[k]));
      if (notasCache.size > 4000) [...notasCache.keys()].slice(0, 1500).forEach((k) => notasCache.delete(k));
    }
    return lista.map((x) => notasCache.get(chaveNota(pergunta, x.titulo, x.texto)) ?? -1);
  });
  filaNotas = tarefa.catch(() => {});
  return tarefa;
}

/** Começa a pontuar uma página assim que ela chega (enquanto as outras ainda baixam). */
async function adiantarNotas(l, pergunta) {
  try {
    if (!(await embeddings.disponivel())) return;
    await pontuarComCache(pergunta, candidatosDaPagina(l, pergunta).map((i) => ({ texto: l.trechos[i], titulo: l.titulo })));
  } catch { /* na hora de escolher tenta de novo */ }
}

async function escolherTrechos(lidas, pergunta, porPagina, ui) {
  let comSentido = false;
  if (await embeddings.disponivel()) {
    try {
      ui.etapa('trechos', { modelo: (await embeddings.motor()) === 'eg2' ? 'EmbeddingGemma 2' : 'EmbeddingGemma' });
      const lista = [];
      for (const [p, l] of lidas.entries()) {
        for (const i of candidatosDaPagina(l, pergunta)) lista.push({ p, i, texto: l.trechos[i], titulo: l.titulo });
      }
      const notas = await pontuarComCache(pergunta, lista);
      lidas.forEach((l) => { l.notas = new Array(l.trechos.length).fill(-1); });
      lista.forEach((x, k) => { lidas[x.p].notas[x.i] = notas[k]; });
      comSentido = true;
    } catch (e) {
      console.warn('[agente] EmbeddingGemma falhou, usando palavras', e);
    }
  }
  if (!comSentido) lidas.forEach((l) => { l.notas = notasPorPalavras(l.trechos, pergunta); });

  for (const l of lidas) l.relevancia = Math.max(...l.notas);
  // fora do assunto: com o EmbeddingGemma, a página certa ficou a no máximo ~0,10 da melhor no desktop; 0,25 corta
  const melhor = Math.max(...lidas.map((l) => l.relevancia));
  const margem = comSentido ? 0.25 : 0.5;
  let ficam = lidas.filter((l) => l.relevancia >= melhor - margem);
  if (ficam.length < 2) ficam = [...lidas].sort((a, b) => b.relevancia - a.relevancia).slice(0, 2);

  for (const l of ficam) {
    const ordem = l.trechos.map((_, i) => i).sort((a, b) => l.notas[b] - l.notas[a]);
    const escolhidos = new Set();
    let total = 0;
    for (const i of ordem) {
      if (l.notas[i] < 0 && comSentido) continue;
      const t = l.trechos[i].length;
      if (total + t > porPagina) continue;
      escolhidos.add(i);
      total += t;
    }
    l.texto = l.trechos.filter((_, i) => escolhidos.has(i)).join('\n');
  }
  return { fontes: ficam.sort((a, b) => b.relevancia - a.relevancia), comSentido };
}

/* ------------------------------ 4. conferir ------------------------------ */

const CONFERENTE = (pergunta) => `Hoje é ${hoje()}. Pergunta do usuário: "${pergunta}"
Abaixo estão trechos de páginas lidas agora. Eles RESPONDEM a pergunta?
Responda SOMENTE com JSON numa única linha, sem crases:
- se respondem: {"responde":"sim"}
- se não: {"responde":"parcial" ou "nao","consulta":"uma busca nova e curta (até 8 palavras), diferente das já feitas, para achar o que falta"}`;

async function conferir(pergunta, fontes, consultasFeitas) {
  const resumo = fontes.map((f, i) => `[${i + 1}] ${f.titulo}${f.data ? ` (${f.data})` : ''}\n${f.texto.slice(0, 450)}`).join('\n\n');
  try {
    const { texto } = await conversar(
      [{ role: 'system', content: CONFERENTE(pergunta) }, { role: 'user', content: `${resumo}\n\nConsultas já feitas: ${consultasFeitas.join(' | ')}` }],
      { maxTokens: 60, temperatura: 0.1 },
    );
    const j = lerJson(texto);
    if (!j) return null;
    let consulta = String(j.consulta || '').trim();
    // o modelo pequeno às vezes copia a instrução ou escreve uma frase inteira
    if (/nova consulta|diferente das|para achar|\?$/i.test(consulta) || consulta.split(/\s+/).length > 12) consulta = '';
    const repetida = consultasFeitas.some((c) => sem(c) === sem(consulta));
    return { responde: String(j.responde || '').toLowerCase(), falta: String(j.falta || ''), consulta: repetida ? '' : consulta };
  } catch (e) {
    console.warn('[agente] conferência falhou', e);
    return null;
  }
}

/* ------------------------------ 5. escrever ------------------------------ */

const REGRAS_DO_TIPO = {
  novidade: `- Separe o que JÁ FOI ANUNCIADO oficialmente (com a data) do que é rumor ou vazamento (diga que é rumor).
- Se nada foi anunciado para o período perguntado, diga isso numa frase e depois conte o mais recente que se sabe (o último lançamento parecido, com data) e o ritmo em que essas novidades costumam sair.`,
  produto: '- Produtos: diga por que cada um foi escolhido e o que a comunidade (Reddit, fóruns) fala dele.',
  guia: '- Dicas práticas, em ordem de importância, com o que a comunidade e os profissionais fazem.',
  explicacao: '- Explique de forma clara e curta; use exemplo concreto se ajudar.',
  livre: '',
};

const ESCRITOR = (fontes, tipo) => `Você é o AuGPT, assistente de pesquisa rodando no celular do usuário. Hoje é ${hoje()}.
Responda em português do Brasil, usando as FONTES abaixo (páginas lidas agora na internet).
Regras:
- Comece DIRETO pela resposta. Não cumprimente, não se apresente, não diga "analisei as fontes" nem "as fontes fornecidas" — fale do assunto, não do processo.
- Fatos, números, datas, preços e opiniões vêm das fontes; cite logo depois de cada informação no formato [1], [2].
- Fontes com data: prefira as mais recentes e diga a data quando ela importa.
- O que as fontes não cobrem, diga em uma frase, sem inventar.
- Respostas longas: tópicos com títulos curtos (##) e listas.
${REGRAS_DO_TIPO[tipo] || ''}
- Termine com uma conclusão direta, com o seu ponto de vista.

FONTES:
${fontes}`;

/** Para modelos leves e para a voz: poucas regras (o 450M copiava as regras longas na resposta). */
const ESCRITOR_CURTO = (fontes, voz) => `Você é o AuGPT. Hoje é ${hoje()}. Responda em português do Brasil, direto, usando só os TEXTOS abaixo (lidos agora na internet).${voz ? ' Responda em 1 a 3 frases, sem listas e sem números entre colchetes.' : ' Cite com [1], [2] depois de cada fato.'} Se os textos não responderem, diga que não achou.

TEXTOS:
${fontes}`;

const CONVERSA = `Você é o AuGPT, assistente pessoal rodando localmente no celular do usuário (sem internet nesta resposta). Hoje é ${hoje()}.
Responda em português do Brasil, de forma direta e útil, sem se apresentar. Se a pergunta depender de informação atual ou de um produto que você não conhece bem, diga o que sabe e deixe claro o que pode estar desatualizado; não peça para o usuário ligar nada.`;

/**
 * Responde uma pergunta. `ui` recebe o andamento:
 *   ui.etapa(nome, dados) — 'entender' | 'buscar' | 'ler' | 'pagina' | 'trechos' | 'conferir' | 'escrever'
 *   ui.texto(parcial)     — resposta sendo escrita
 */
/** "…/BenQ-Shielding-Tecnologia-Vibrance-eQualizer/dp/B0D5…" → "BenQ Shielding Tecnologia Vibrance eQualizer". */
export function nomeDoLink(url) {
  try {
    const partes = new URL(url).pathname.split('/').map(decodeURIComponent).filter((p) => /[a-z].*-.*[a-z]/i.test(p) && p.length > 8 && !/^ref=|^dp$/i.test(p));
    const melhor = partes.sort((a, b) => b.split('-').length - a.split('-').length)[0];
    return melhor ? melhor.replace(/\.(html?|php)$/i, '').replace(/[-_]+/g, ' ').trim() : '';
  } catch { return ''; }
}

/* ------------------------------ rotas especiais (antes da pesquisa) ------------------------------ */

const semAnexo = (c) => !c.imagens.length && !c.documentos.length;
export const linksDa = (pergunta) => [...new Set((String(pergunta).match(/https?:\/\/[^\s<>"')\]]+/g) || []).map((u) => u.replace(/[.,;:!?]+$/, '')))].slice(0, 2);

/** Pergunta sobre o próprio app: mapa das telas e botões para abrir. */
async function rotaAjuda(c) {
  c.ui.etapa('escrever', { semPesquisa: true });
  const { sis: base, atalhos } = ajuda.prompt(c.pergunta, acharModelo(cfg.modelo)?.nome);
  const sis = c.comResumo(base);
  const r = await conversar(
    [{ role: 'system', content: sis }, ...c.hist(sis, 700, 2, 600), { role: 'user', content: c.pergunta }],
    c.final({ maxTokens: 700, temperatura: 0.3, aoToken: c.ui.texto }),
  );
  return { ...r, fontes: [], atalhos, tipo: 'ajuda' };
}

/** Link na pergunta: lê a página (ou assiste ao vídeo do YouTube) e responde com ela. */
async function rotaLink(c) {
  const { ui, imagens } = c;
  const links = linksDa(c.pergunta);
  const lidos = [];
  const videos = [];
  ui.etapa('ler', { paginas: links.map((url) => ({ url, site: dominio(url) })) });
  for (const url of links) {
    try {
      if (youtube.ehYoutube(url)) {
        // YouTube: legenda com horários, descrição e comentários (sem legenda, o Gemma ouve o áudio)
        const v = await youtube.assistir(url, { transcrever, ui });
        lidos.push({ nome: v.nome, texto: v.texto, url: v.url });
        videos.push(v);
        ui.etapa('pagina', { url, ok: true });
        continue;
      }
      const p = await ler({ url, site: dominio(url), titulo: url });
      lidos.push({ nome: p.titulo || dominio(url), texto: `${url}\n${p.data ? `Publicado em ${p.data}\n` : ''}\n${p.trechos.join('\n\n')}`, url });
      ui.etapa('pagina', { url, ok: true });
    } catch (e) {
      console.warn('[agente] não abriu o link', url, e);
      ui.etapa('pagina', { url, ok: false });
      if (youtube.ehYoutube(url)) return { texto: `Não consegui abrir esse vídeo: ${e.message || e}`, fontes: [] };
    }
  }
  if (lidos.length) {
    const doc = await fontesDosDocumentos(lidos, c.pergunta, c.contexto, imagens.length, ui);
    doc.fontes = doc.fontes.map((f, i) => {
      const v = videos.find((x) => x.url === lidos[i]?.url);
      return v ? { ...f, ...v.fonte } : { ...f, url: lidos[i]?.url || f.url, site: dominio(lidos[i]?.url || '') || f.site };
    });
    ui.etapa('escrever', { documentos: lidos.length });
    const sis = c.comResumo(DOCUMENTOS(doc.bloco, imagens.length, doc.geral, doc.notas));
    const r = await conversar(
      [{ role: 'system', content: sis }, ...c.hist(sis, doc.geral ? 2600 : 1500, 4, 900), { role: 'user', content: c.pergunta }],
      c.final({ maxTokens: doc.geral ? 2600 : 1500, temperatura: 0.4, aoToken: ui.texto, imagens }),
    );
    // um vídeo só: "[4:32]" na resposta abre o vídeo naquele ponto
    const texto = videos.length === 1 && lidos.length === 1 ? youtube.linkarHorarios(semPreambulo(r.texto), videos[0].url) : semPreambulo(r.texto);
    return { ...r, texto, fontes: doc.fontes, tipo: 'link' };
  }
  // o site bloqueou a leitura (Amazon e outras lojas bloqueiam robôs): pesquisa pelo nome que está no link
  const nomes = links.filter((u) => !youtube.ehYoutube(u)).map(nomeDoLink).filter(Boolean);
  if (!nomes.length) return null;
  let resto = String(c.pergunta);
  for (const u of links) resto = resto.replace(u, '').trim();
  return { reescrever: `${resto || 'O que é este produto, principais características e preço'}: ${nomes.join('; ')}` };
}

/** Anexos: imagem → o modelo olha direto; arquivos → viram as fontes (sem web). */
async function rotaAnexo(c) {
  const { ui, imagens, documentos, pergunta } = c;
  const doc = documentos.length ? await fontesDosDocumentos(documentos, pergunta, c.contexto, imagens.length, ui) : { bloco: '', fontes: [] };
  let ocrs = '';
  if (imagens.length) {
    ui.etapa('ver', { imagens: imagens.length });
    const lidos = await Promise.all(imagens.map((x) => visao.lerTextoDaFoto(x)));
    ocrs = lidos.map((t, i) => (t ? `Imagem ${i + 1}: ${t}` : '')).filter(Boolean).join('\n');
  }
  ui.etapa('escrever', { documentos: doc.fontes.length, imagens: imagens.length });
  const extraOcr = ocrs ? `\n\nTexto lido nas imagens por um leitor automático (pode ter pequenos erros; use para ler marcas, números e documentos com precisão):\n${ocrs}` : '';
  const sis = c.comResumo((imagens.length && !doc.bloco ? VISAO : DOCUMENTOS(doc.bloco, imagens.length, doc.geral, doc.notas)) + extraOcr);
  const r = await conversar(
    [{ role: 'system', content: sis }, ...c.hist(sis, doc.geral ? 2600 : 1500, 4, 900), { role: 'user', content: pergunta || (imagens.length ? 'Descreva a imagem.' : 'Resuma o arquivo.') }],
    c.final({ maxTokens: doc.geral ? 2600 : 1500, temperatura: 0.4, aoToken: ui.texto, imagens }),
  );
  return { ...r, texto: semPreambulo(r.texto), fontes: doc.fontes, tipo: 'anexo' };
}

const avisarErro = (onde) => (e) => { console.warn(`[${onde}]`, e); return null; };

/**
 * Ordem das rotas: quem vem antes ganha. quando(c) só olha o pedido (rápido, sem modelo);
 * rodar(c) devolve a resposta, null (não serviu: segue) ou { reescrever } (troca a pergunta e segue).
 */
export const ROTAS = [
  // "que horas são", "que dia é hoje", "previsão do tempo amanhã": responde na hora, sem o modelo
  { nome: 'rapida', quando: (c) => semAnexo(c) && !c.audios.length && !!rapidas.tipoRapido(c.pergunta), rodar: (c) => rapidas.responder(c.pergunta) },
  // áudio anexado (gravação, áudio do WhatsApp, música…): o Gemma 4 ouve direto
  { nome: 'audio', quando: (c) => c.audios.length > 0, rodar: (c) => responderAudio(c.pergunta, c.audios, c) },
  // "mostra fotos da Torre Eiffel": busca imagens na internet
  { nome: 'imagens-web', quando: (c) => semAnexo(c) && pedidoDeImagens(c.pergunta), rodar: (c) => responderImagens(c.pergunta, c.historico, c.ui) },
  // "onde mudo o tema?"
  { nome: 'ajuda', quando: (c) => semAnexo(c) && ajuda.sobreOApp(c.pergunta), rodar: rotaAjuda },
  // "me acorda às 6", "manda pro Djeison…": cartão para confirmar
  { nome: 'acao',
    quando: (c) => c.celular && semAnexo(c) && acoes.provavel(c.pergunta),
    rodar: (c) => responderAcao(c.pergunta, c.historico, { ...c, conversaAtual: c.conversaId }).catch((e) => ({ texto: `Não consegui preparar isso: ${e.message || e}`, fontes: [] })) },
  // Biblioteca ligada: conhecimento offline (se tiver algo sobre o assunto)
  { nome: 'biblioteca', quando: (c) => c.biblioteca.length > 0 && semAnexo(c), rodar: (c) => responderBiblioteca(c.pergunta, c.historico, c.biblioteca, c).catch(avisarErro('biblioteca')) },
  // "o que é isso?" com uma foto: identifica em etapas
  { nome: 'identificar',
    quando: (c) => c.imagens.length === 1 && !c.documentos.length && ehIdentificacao(c.pergunta),
    rodar: (c) => identificar(c.pergunta, c.imagens, c.foto || c.imagens[0], c).catch(avisarErro('identificar')) },
  // link na pergunta: lê a página em vez de buscar
  { nome: 'link', quando: (c) => !c.documentos.length && linksDa(c.pergunta).length > 0, rodar: rotaLink },
  { nome: 'anexo', quando: (c) => c.imagens.length > 0 || c.documentos.length > 0, rodar: rotaAnexo },
];

/** Qual rota um pedido pegaria (para os testes e para o registro de Execuções). */
export function rotaDe({ pergunta = '', imagens = [], documentos = [], audios = [], biblioteca = [], celular = true } = {}) {
  const c = { pergunta, imagens, documentos, audios, biblioteca, celular };
  return ROTAS.find((r) => r.quando(c))?.nome || 'pesquisa';
}

/** Conversa por voz: a resposta vai ser OUVIDA, não lida. */
const FALADA = `A pessoa está conversando por VOZ: a sua resposta vai ser lida em voz alta, não vista.
- Responda como numa conversa falada: de 1 a 3 frases curtas e diretas, a resposta logo na primeira frase.
- Nada de listas, tópicos, títulos, tabelas, negrito, emojis, links ou "[1]". Se precisar enumerar, fale corrido ("primeiro…, depois…").
- Números, horários e valores como se fala ("três e meia da tarde", "cerca de duzentos reais"). Sem siglas difíceis de pronunciar.
- Se o assunto pede mais detalhe, dê o essencial e termine com uma pergunta curta, por exemplo "Quer que eu detalhe?".
- O texto veio de um ditado e pode ter palavras trocadas ou faltando: entenda pelo sentido mais provável. Se não der para entender, pergunte numa frase curta o que a pessoa quis dizer, sem inventar.
- A pessoa pode te chamar de "Jarvis" (é a palavra que acorda você): é com você mesmo, o AuGPT. Não comente o nome.`;

export async function responder(pergunta, historico, { modo = 'auto', profundidade = 'normal', contexto = 8192, resumo = '', imagens = [], documentos = [], pensar = false, geracao = {}, foto = '', celular = true, biblioteca = [], audios = [], conversaId = '', voz = false, bloqueado = false, leve = false, semRotas = false } = {}, ui) {
  const prof = { ...(PROFUNDIDADE[profundidade] || PROFUNDIDADE.normal) };
  // contexto pequeno (modelos leves, 4096): trechos menores para caber pedido + fontes + resposta
  if (contexto <= 4096) { prof.porPagina = Math.min(prof.porPagina, 1000); prof.paginas = Math.min(prof.paginas, 3); }
  // memória pessoal: fatos que o usuário pediu para guardar (os mais ligados à pergunta)
  // com o celular bloqueado (modo voz por cima da tela de bloqueio) não fala fatos pessoais em voz alta
  const memo = bloqueado ? '' : await memoria.paraPrompt(pergunta).catch(() => '');
  const comResumo = (sis) => {
    let t = sis;
    if (geracao.sistema?.trim()) t += `\n\nInstruções do usuário (siga sempre):\n${geracao.sistema.trim()}`;
    if (memo) t += `\n\nO que você sabe sobre o usuário (ele pediu para lembrar; use quando ajudar a responder, sem dizer que veio da memória):\n${memo}`;
    if (resumo) t += `\n\nResumo da conversa até aqui (o usuário pode se referir a isso):\n${resumo}`;
    if (voz) t += `\n\n${FALADA}`;
    return t;
  };
  // ajustes do usuário (Ajustes → Geração) valem para a resposta final; o planejador e a conferência ficam como estão
  const final = (base) => ({
    ...base,
    dicaPensar: pensar ? 'Ao raciocinar, pense em português e seja breve: no máximo 10 linhas curtas, só o essencial.' : '',
    temperatura: geracao.temperatura ?? base.temperatura,
    // falando: resposta curta (o texto completo de detalhe fica para quando a pessoa pedir)
    maxTokens: voz ? Math.min(geracao.maxTokens || base.maxTokens || 400, 420) : geracao.maxTokens || base.maxTokens,
    pensar,
    amostra: geracao,
    aoPensamento: ui.pensamento,
  });
  // quanto da conversa entrou na resposta, para a tela avisar quando o começo já não cabe
  const uso = { lembra: 0, tokens: 0 };
  const hist = (sis, saida, turnos = 6, porMensagem = 1200) => {
    const reservado = tokensDe(sis) + tokensDe(pergunta) + saida + 64;
    const h = historicoCurto(historico, turnos, porMensagem, reservado, contexto);
    // cortou por falta de espaço (não só pelo limite de idas e voltas)?
    uso.cortou = h.length < historicoCurto(historico, turnos, porMensagem).length;
    uso.lembra = h.length;
    uso.tokens = reservado - saida + h.reduce((n, m) => n + tokensDe(m.content) + 8, 0);
    return h;
  };
  const tipo = tipoDoPedido(pergunta);

  // rotas especiais, na ordem (a 1ª que servir responde; se devolver nada, segue para a próxima e por fim a pesquisa)
  const c = { pergunta, historico, imagens, documentos, audios, biblioteca, celular: celular && !bloqueado, foto, modo, contexto, conversaId, ui, comResumo, final, hist };
  // aprofundar/pesquisar/resumir: o pedido é montado pelo app, vai direto ao modelo (sem ajuda, ações…)
  for (const rota of semRotas ? [] : ROTAS) {
    if (!rota.quando(c)) continue;
    const r = await rota.rodar(c);
    if (r?.reescrever) { c.pergunta = pergunta = r.reescrever; continue; } // ex.: link bloqueado vira pesquisa pelo nome
    if (r) return { ...r, uso, rota: rota.nome };
  }

  ui.etapa('entender', { tipo });
  const plano = await planejar(pergunta, historico, modo, prof, tipo, [resumo, memo && `Sobre o usuário:\n${memo}`].filter(Boolean).join('\n\n'), { leve });

  if (!plano.pesquisar) {
    ui.etapa('escrever', { semPesquisa: true });
    const sis = comResumo(CONVERSA);
    const r = await conversar(
      [{ role: 'system', content: sis }, ...hist(sis, 1200), { role: 'user', content: pergunta }],
      final({ maxTokens: 1200, temperatura: 0.7, aoToken: ui.texto }),
    );
    return { ...r, texto: semVazamento(r.texto), fontes: [], uso };
  }

  // produto: fotos do item em paralelo com a pesquisa (como no AuGPT do PC)
  const fotosProduto = tipo === 'produto' && cfg.imagensNasRespostas !== false ? fotosDoProduto(pergunta).catch(() => null) : null;
  const excluir = new Set();
  const consultasFeitas = [...plano.consultas];
  const minimo = Math.min(3, prof.paginas);
  // review, tutorial, "como fazer", produto: também assiste aos melhores vídeos do YouTube (em paralelo)
  const videosP = youtube.valeVideo(pergunta, tipo) && ehNativo ? videosDaPesquisa(plano.consultas[0] || pergunta, ui).catch(() => []) : Promise.resolve([]);
  let { lidas, candidatos } = await coletar(plano.consultas, prof.paginas, { tipo, excluir, ui, minimo, pergunta });
  const videosLidos = await videosP;
  if (videosLidos.length) lidas = [...lidas, ...videosLidos];

  if (!lidas.length && !candidatos.length) {
    ui.etapa('escrever', { semResultados: true });
    const sis = comResumo(`${CONVERSA}\nA busca na internet não devolveu nada agora (sem conexão ou buscadores bloqueados). Avise isso em uma frase e responda com o que você sabe, deixando claro o que pode estar desatualizado.`);
    const r = await conversar(
      [{ role: 'system', content: sis }, ...hist(sis, 1000), { role: 'user', content: pergunta }],
      final({ maxTokens: 1000, temperatura: 0.6, aoToken: ui.texto }),
    );
    return { ...r, fontes: [], uso };
  }

  let escolha = lidas.length ? await escolherTrechos(lidas, pergunta, prof.porPagina, ui) : { fontes: [] };

  // 2ª rodada: o modelo confere se as fontes respondem; se não, busca o que falta
  if (prof.rodadas > 1 && escolha.fontes.length) {
    ui.etapa('conferir');
    const c = await conferir(pergunta, escolha.fontes, consultasFeitas);
    if (c && c.responde !== 'sim' && c.consulta) {
      consultasFeitas.push(c.consulta);
      const extra = await coletar([c.consulta], 3, { tipo, excluir, ui, minimo: 1, pergunta });
      if (extra.lidas.length) {
        lidas = [...lidas, ...extra.lidas];
        escolha = await escolherTrechos(lidas, pergunta, prof.porPagina, ui);
      }
    }
  }

  const usadas = escolha.fontes.slice(0, prof.paginas + 2);
  const fontes = usadas.map((l, i) => ({ n: i + 1, url: l.url, titulo: l.titulo, site: l.site || dominio(l.url), data: l.data || '' }));
  let blocoFontes = usadas.map((l, i) => `[${i + 1}] ${l.titulo} — ${l.site}${l.data ? ` (publicado em ${l.data})` : ''}\n${l.texto}`).join('\n\n');
  if (!usadas.length) {
    // nenhuma página abriu: escreve com os resumos do buscador
    const resumos = candidatos.slice(0, 6);
    blocoFontes = resumos.map((c, i) => `[${i + 1}] ${c.titulo} — ${c.site}\nResumo do buscador: ${c.resumo}`).join('\n\n');
    fontes.push(...resumos.map((c, i) => ({ n: i + 1, url: c.url, titulo: c.titulo, site: c.site })));
  }

  ui.etapa('escrever', { fontes: fontes.length, comSentido: escolha.comSentido });
  const sis = comResumo(leve || voz ? ESCRITOR_CURTO(blocoFontes, voz) : ESCRITOR(blocoFontes, tipo));
  const r = await conversar(
    [{ role: 'system', content: sis }, ...hist(sis, 1500, 2, 800), { role: 'user', content: pergunta }],
    final({ maxTokens: 1500, temperatura: 0.5, aoToken: ui.texto }),
  );
  const fotos = fotosProduto ? await Promise.race([fotosProduto, new Promise((ok) => setTimeout(() => ok(null), 4000))]) : null;
  return { ...r, texto: semVazamento(semPreambulo(r.texto)), fontes, consultas: consultasFeitas, tipo, uso, ...(fotos ? { imagensWeb: [fotos] } : {}) };
}

/* ------------------------------ anexos ------------------------------ */

const VISAO = `Você é o AuGPT, assistente rodando no celular do usuário. Hoje é ${hoje()}.
Responda em português do Brasil, direto, sem se apresentar. O usuário mandou imagem(ns).
Antes de concluir, olhe com atenção: cores, formas, texturas, tamanho em relação ao que está em volta, e qualquer texto (leia com cuidado).
Se não der para ver algo com certeza, diga. Não invente detalhes que não estão na imagem.`;

/* ------------------------------ áudio ------------------------------ */

const TRANSCRITOR = `TRANSCRITOR: transcreva EXATAMENTE o que é falado neste áudio, no idioma original, com pontuação.
Sem comentários, sem resumo, sem traduzir. Se tiver mais de uma pessoa, comece cada fala com "—".
Se não houver fala (só música, ruído ou silêncio), escreva entre colchetes o que se ouve, ex.: [música instrumental].`;

const AUDIO_DIRETO = `Você é o AuGPT, rodando no celular do usuário. Hoje é ${hoje()}.
O usuário mandou um ÁUDIO. Ouça com atenção e responda em português do Brasil, direto, sem se apresentar.
Se ele não pediu nada específico, diga em 1–2 frases do que se trata e depois o conteúdo principal.
Se for fala, entenda o que a pessoa disse (nomes, números, horários). Se for música ou som, descreva o que ouve.
Não invente o que não dá para ouvir.`;

/** "transcreve", "o que ele disse palavra por palavra"… */
const querTranscricao = (p) => /\b(transcrev\w*|transcri\w*|palavra por palavra|escreve o que (ele|ela|eles|foi) (disse|falou|dito)|passa pra texto|em texto)\b/.test(sem(p));

/**
 * Áudio curto (até ~30 s, um pedaço): vai direto para o modelo junto com a pergunta.
 * Longo: transcreve pedaço por pedaço e responde a partir da transcrição (como um documento).
 */
async function responderAudio(pergunta, audios, { ui, comResumo, final, hist, contexto, imagens }) {
  const pedacos = audios.flatMap((a) => a.pedacos.map((p, i) => ({ caminho: p, nome: a.nome, i, total: a.pedacos.length })));
  const duracao = audios.reduce((n, a) => n + (a.duracao || 0), 0);
  ui.etapa('ouvir', { nomes: audios.map((a) => `${a.nome} · ${a.duracaoTxt || ''}`), duracao });

  if (pedacos.length === 1 && !querTranscricao(pergunta)) {
    ui.etapa('escrever', { imagens: imagens.length, documentos: 1 });
    const sis = comResumo(AUDIO_DIRETO);
    const r = await conversar(
      [{ role: 'system', content: sis }, ...hist(sis, 1200, 3, 600), { role: 'user', content: pergunta || 'O que tem neste áudio?' }],
      final({ maxTokens: 1200, temperatura: 0.3, aoToken: ui.texto, audios: [pedacos[0].caminho], imagens }),
    );
    return { ...r, texto: semPreambulo(r.texto), fontes: [], tipo: 'audio' };
  }

  // transcrição por pedaços de 30 s
  const linhas = [];
  for (let k = 0; k < pedacos.length; k++) {
    const p = pedacos[k];
    ui.etapa('transcrever', { i: k + 1, n: pedacos.length });
    const r = await conversar([{ role: 'system', content: TRANSCRITOR }, { role: 'user', content: 'Transcreva este trecho.' }], { maxTokens: 450, temperatura: 0, audios: [p.caminho] });
    const ini = p.i * 30;
    const marca = `[${Math.floor(ini / 60)}:${String(ini % 60).padStart(2, '0')}]`;
    linhas.push(`${audios.length > 1 && p.i === 0 ? `### ${p.nome}\n` : ''}${marca} ${String(r.texto || '').trim()}`);
  }
  const transcricao = linhas.join('\n');
  if (querTranscricao(pergunta) && !/resum|analis|o que|quem|quando|qual/.test(sem(pergunta))) {
    ui.texto(transcricao);
    return { texto: transcricao, fontes: [], tipo: 'audio', transcricao };
  }
  // responde a partir da transcrição (como um documento)
  const doc = { nome: audios.map((a) => a.nome).join(', '), texto: transcricao };
  const geral = pedidoGeral(pergunta);
  ui.etapa('escrever', { documentos: 1 });
  const sis = comResumo(`${DOCUMENTOS(`[1] Transcrição de ${doc.nome} (${Math.round(duracao)} s)\n${doc.texto.slice(0, Math.floor(contexto * 0.55 * 3.5))}`, 0, geral)}
Isto é a TRANSCRIÇÃO automática de um áudio (pode ter pequenos erros de palavras). Quando citar, use o tempo [m:ss].`);
  const r = await conversar(
    [{ role: 'system', content: sis }, ...hist(sis, geral ? 2200 : 1400, 3, 600), { role: 'user', content: pergunta || 'Do que se trata este áudio? Resuma.' }],
    final({ maxTokens: geral ? 2200 : 1400, temperatura: 0.35, aoToken: ui.texto, imagens }),
  );
  // reunião: tira as tarefas (quem, o quê, até quando) para salvar em Notas com um toque
  let acao = null;
  if (audios.some((a) => a.reuniao) || /\breuni/.test(sem(pergunta))) {
    try {
      ui.etapa('tarefas');
      const t = await conversar([{ role: 'system', content: TAREFAS() }, { role: 'user', content: transcricao.slice(0, Math.floor(contexto * 0.6 * 3.5)) }], { maxTokens: 500, temperatura: 0.1 });
      const j = lerJson(t.texto);
      const itens = (Array.isArray(j?.tarefas) ? j.tarefas : []).filter((x) => x && String(x.texto || '').trim()).slice(0, 12)
        .map((x) => ({ texto: String(x.texto).trim(), quem: String(x.quem || '').trim(), data: /^\d{4}-\d{2}-\d{2}$/.test(x.data || '') ? x.data : '', hora: String(x.hora || '') }));
      if (itens.length) acao = { tipo: 'tarefas', itens };
    } catch (e) {
      console.warn('[reunião] tarefas', e);
    }
  }
  return { ...r, texto: semPreambulo(r.texto), fontes: [], tipo: 'audio', transcricao, ...(acao ? { acao } : {}) };
}

/* ------------------------------ imagens da internet ------------------------------ */

const VERBO_IMG = /\b(bus[cq]\w*|procur\w*|pesquis\w*|mostr\w*|me (mostra|manda|envia|traz)|quero ver|queria ver|ver (as |umas? )?(fotos?|imagens?)|traga|traz|encontr\w*|ach\w*|mand\w*|envi\w*|exib\w*|como e|cara de)\b/;
const PALAVRA_IMG = /\b(imagem|imagens|foto|fotos|fotografia|fotografias|figura|figuras|wallpapers?|papel de parede|aparencia|como (ele |ela |isso )?e visualmente)\b/;
const CRIAR_IMG = /\b(cri[ae]\w*|ger[ae]\w*|desenh\w*|pint\w*|ilustr\w*|edit\w*)\b/;
const DO_USUARIO_IMG = /\b(meu|minha|meus|minhas) (celular|galeria|fotos|imagens|arquivos|pasta)\b|\bque eu (tirei|fotografei)\b|\bna (minha )?galeria\b|\bno (meu )?celular\b|\banex\w*/;

/** O pedido é para ver imagens da internet (e não criar, nem achar fotos do próprio celular)? */
export function pedidoDeImagens(texto) {
  const t = sem(texto);
  return PALAVRA_IMG.test(t) && VERBO_IMG.test(t) && !CRIAR_IMG.test(t) && !DO_USUARIO_IMG.test(t);
}

/** Itens numerados da resposta anterior ("### 1. Simgot EM6L") para "imagens desses". */
function itensDaResposta(texto) {
  return [...String(texto || '').matchAll(/^(?:#{2,5}\s+)?(?:\*\*)?\d+\.\s+(?:\*\*)?([^\n*]{3,60})/gm)].map((m) => m[1].replace(/[*_`]/g, '').replace(/\s*[—–:(].*$/, '').trim()).filter(Boolean).slice(0, 6);
}

/** Palavras do nome que a foto precisa citar: as com dígito ("em6l", "5080") todas; das outras, a metade. */
function tituloCita(titulo, nome) {
  const t = ` ${sem(titulo).replace(/[^a-z0-9]+/g, ' ')} `;
  const termos = sem(nome).split(/[^a-z0-9]+/).filter((x) => x.length >= 3 || /\d/.test(x));
  if (!termos.length) return true;
  const colado = t.replace(/ /g, '');
  if (colado.includes(termos.join(''))) return true;
  const tem = (x) => t.includes(` ${x} `) || (/\d/.test(x) && colado.includes(x));
  const dig = termos.filter((x) => /\d/.test(x));
  if (!dig.every(tem)) return false;
  const outras = termos.filter((x) => !/\d/.test(x));
  return !outras.length || outras.filter(tem).length >= Math.ceil(outras.length / 2);
}

/** O item de uma pergunta de produto ("O mouse atk z1 ultra é bom?" → "mouse atk z1 ultra"). */
function assuntoDoProduto(pergunta) {
  return sem(pergunta)
    .replace(/\?|!|\./g, ' ')
    .replace(/\b(o|a|os|as|um|uma|qual|quais|e|eh|bom|boa|bons|vale|a pena|pena|presta|compensa|recomenda\w*|review|analise|opiniao|o que acha|voce acha|preco|precos|quanto custa|onde comprar|melhor|melhores|ou|vs|versus|para|pra|jogar|jogos|comprar|devo|vale a pena)\b/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** Até 4 fotos do produto, só as que citam o nome no título. */
async function fotosDoProduto(pergunta) {
  const nome = assuntoDoProduto(pergunta);
  if (!nome || nome.split(' ').length > 7 || !/\d|[a-z]{3,}/.test(nome)) return null;
  const achadas = (await buscarImagens(nome, 12)).filter((x) => tituloCita(x.titulo, nome.replace(/\b(mouse|fone|teclado|celular|monitor|placa|notebook|headset|cadeira)\b/g, '').trim() || nome));
  return achadas.length ? { nome, imagens: achadas.slice(0, 4) } : null;
}

const PLANO_IMAGENS = (pergunta, itens) => `O usuário quer VER IMAGENS (fotos da internet). Diga o que buscar.
Pedido: ${pergunta}
${itens.length ? `Itens da última resposta do AuGPT: ${itens.join(' | ')}\n` : ''}Responda SOMENTE com JSON numa única linha, sem crases: {"itens":[{"nome":"Fusca 1975","busca":"Volkswagen Beetle 1975"}]}
- "nome": em português, para o usuário ler. "busca": curta, em inglês se ajudar, com o assunto junto.
- Um item para cada coisa que ele quer ver (até 4); se ele se refere à resposta anterior ("desses", "deles"), um item por item dela.`;

async function responderImagens(pergunta, historico, ui) {
  ui.etapa('imagens');
  const anterior = [...historico].reverse().find((m) => m.role === 'assistant')?.content || '';
  const itensAnt = /\b(desses|dessas|deles|delas|dele|dela|disso|destes|destas)\b/.test(sem(pergunta)) ? itensDaResposta(anterior) : [];
  let itens = [];
  try {
    const { texto } = await conversar([{ role: 'system', content: PLANO_IMAGENS(pergunta, itensAnt) }, { role: 'user', content: pergunta }], { maxTokens: 220, temperatura: 0.2 });
    const j = lerJson(texto);
    itens = (Array.isArray(j?.itens) ? j.itens : []).filter((x) => x && (x.busca || x.nome)).slice(0, 4).map((x) => ({ nome: String(x.nome || x.busca).trim(), busca: String(x.busca || x.nome).trim() }));
  } catch { /* usa a frase */ }
  if (!itens.length) {
    const q = sem(pergunta).replace(VERBO_IMG, ' ').replace(PALAVRA_IMG, ' ').replace(/\b(me|de|da|do|das|dos|uma?|umas?|algumas?|por favor|pra|para|o|a)\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) return null;
    itens = [{ nome: q, busca: q }];
  }
  ui.etapa('buscar', { consultas: itens.map((i) => i.busca) });
  const grupos = await Promise.all(itens.map(async (i) => ({ nome: i.nome, imagens: (await buscarImagens(i.busca, 8).catch(() => [])).slice(0, itens.length > 1 ? 6 : 9) })));
  const imagensWeb = grupos.filter((g) => g.imagens.length);
  const texto = imagensWeb.length
    ? (imagensWeb.length > 1 ? 'Aqui estão as imagens:' : `Imagens de **${imagensWeb[0].nome}**:`)
    : 'Não consegui buscar imagens agora (sem internet ou a busca falhou).';
  return { texto, fontes: [], tipo: 'imagens', imagensWeb };
}

const TAREFAS = () => `Você lê a transcrição de uma reunião e lista as TAREFAS combinadas. Hoje é ${hoje()}.
Responda SOMENTE com JSON numa única linha, sem crases: {"tarefas":[{"texto":"o que fazer, curto","quem":"responsável ou vazio","data":"AAAA-MM-DD ou vazio","hora":"HH:MM ou vazio"}]}
Só o que foi realmente combinado na conversa; prazos relativos ("sexta", "semana que vem") viram datas. Sem tarefas: {"tarefas":[]}`;

/** Só transcreve (para o ditado offline com o Gemma). */
export async function transcrever(caminhos) {
  const partes = [];
  for (const c of caminhos) {
    const r = await conversar([{ role: 'system', content: TRANSCRITOR }, { role: 'user', content: 'Transcreva este trecho.' }], { maxTokens: 450, temperatura: 0, audios: [c] });
    partes.push(String(r.texto || '').trim().replace(/^\[[^\]]*\]$/, ''));
  }
  return partes.join(' ').replace(/\s+/g, ' ').trim();
}

/* ------------------------------ Biblioteca (conhecimento offline) ------------------------------ */

const LIMIAR_BIBLIOTECA = 0.42; // cosseno do EmbeddingGemma: abaixo disso o trecho não é sobre o assunto

const BIBLIOTECA = (descricoes, bloco) => `Você é o AuGPT, rodando no celular do usuário, sem depender da internet. Hoje é ${hoje()}.
Responda em português do Brasil usando a BIBLIOTECA do usuário: conteúdo que ele mesmo importou e confia.
O que tem nas categorias consultadas:
${descricoes}

Regras:
- Comece DIRETO pela resposta, sem cumprimentar.
- Use SÓ os trechos abaixo. Copie números, doses, valores e termos técnicos exatamente como estão.
- Diga de onde veio entre parênteses, com o nome do documento e a página quando houver: (Manual de X, p. 12).
- Se os trechos não respondem tudo, diga o que falta e sugira pesquisar na internet; não complete com chute.
- Explique com clareza; use tópicos e títulos (##) quando a resposta tiver várias partes.

TRECHOS:
${bloco}`;

async function responderBiblioteca(pergunta, historico, cats, { ui, comResumo, final, hist, contexto }) {
  ui.etapa('biblioteca', { nomes: cats.map((c) => `${c.icone} ${c.nome}`) });
  // pergunta curta de continuação ("e a dose?") leva junto a anterior para a busca
  const anterior = [...historico].reverse().find((m) => m.role === 'user')?.content || '';
  const consulta = pergunta.length < 45 && anterior ? `${anterior}\n${pergunta}` : pergunta;
  const achados = await bib.buscar(consulta, cats, 12);
  const melhor = achados[0]?.nota || 0;
  if (melhor < LIMIAR_BIBLIOTECA) {
    ui.etapa('bibliotecaNada');
    return null;
  }
  // os melhores, sem trechos colados repetidos, até caber no contexto
  const corte = Math.max(LIMIAR_BIBLIOTECA * 0.9, melhor - 0.15);
  let escolhidos = achados.filter((a) => a.nota >= corte);
  escolhidos = escolhidos.filter((a) => !escolhidos.some((b) => b !== a && b.doc === a.doc && b.i === a.i - 1));
  const comViz = await bib.comVizinhos(escolhidos.slice(0, 7), 1);
  const orcamento = Math.floor(contexto * 0.5 * 3.5);
  const blocos = [];
  let usado = 0;
  for (const a of comViz) {
    const ref = `${a.docNome.replace(/\.[^.]+$/, '')}${a.pagina ? `, p. ${a.pagina}` : ''}`;
    const t = `[${blocos.length + 1}] (${a.catNome} · ${ref})\n${a.texto}`;
    if (usado + t.length > orcamento) break;
    blocos.push(t);
    usado += t.length;
  }
  const docs = [...new Set(comViz.slice(0, blocos.length).map((a) => a.docNome.replace(/\.[^.]+$/, '')))];
  ui.etapa('bibliotecaAchou', { n: blocos.length, docs });
  const descricoes = cats.map((c) => `- ${c.icone} ${c.nome}: ${(c.descricao || 'sem descrição').replace(/\n+/g, ' ').slice(0, 500)}`).join('\n');
  ui.etapa('escrever', { documentos: blocos.length });
  const sis = comResumo(BIBLIOTECA(descricoes, blocos.join('\n\n')));
  const r = await conversar(
    [{ role: 'system', content: sis }, ...hist(sis, 1800, 3, 700), { role: 'user', content: pergunta }],
    final({ maxTokens: 1800, temperatura: 0.35, aoToken: ui.texto }),
  );
  const fontes = comViz.slice(0, blocos.length).map((a, i) => ({ n: i + 1, url: '', titulo: `${a.docNome.replace(/\.[^.]+$/, '')}${a.pagina ? ` · p. ${a.pagina}` : ''}`, site: `${a.catNome}` }));
  return { ...r, texto: semPreambulo(r.texto), fontes, tipo: 'biblioteca' };
}

/* ------------------------------ ações no celular ------------------------------ */

const AGENDA = (eventos, periodo) => `Você é o AuGPT, rodando no celular do usuário. Agora é ${hoje()}, ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.
Responda em português do Brasil, curto e direto, usando SÓ os compromissos abaixo (da agenda do celular, ${periodo}).
Se não tiver nada, diga que a agenda está livre. Não invente compromissos.

AGENDA:
${eventos}`;

async function responderAcao(pergunta, historico, { ui, comResumo, final, hist, conversaAtual = '' }) {
  ui.etapa('acao');
  const j = await acoes.extrair(pergunta, historico);
  if (!j) return null; // não era ação: segue o caminho normal
  const p = await acoes.preparar(j);
  if (!p) return null;
  if (p.leitura === 'agenda') {
    ui.etapa('agenda');
    const eventos = await acoes.lerAgenda(p.de, p.ate);
    const periodo = p.de.toDateString() === p.ate.toDateString()
      ? p.de.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
      : `de ${p.de.toLocaleDateString('pt-BR')} a ${p.ate.toLocaleDateString('pt-BR')}`;
    ui.etapa('escrever', { semPesquisa: true });
    const sis = comResumo(AGENDA(acoes.eventosComoTexto(eventos), periodo));
    const r = await conversar([{ role: 'system', content: sis }, ...hist(sis, 600, 2, 400), { role: 'user', content: pergunta }], final({ maxTokens: 600, temperatura: 0.3, aoToken: ui.texto }));
    return { ...r, texto: semPreambulo(r.texto), fontes: [], tipo: 'agenda' };
  }
  if (p.leitura === 'pendencias') {
    const l = await notas.pendentes();
    const resto = (await notas.lista()).filter((n) => !n.feito && !l.includes(n)).slice(0, 8);
    const texto = !l.length && !resto.length
      ? 'Você não tem notas nem lembretes pendentes. Diga "anota que…" ou "me lembra de…" para criar.'
      : `${l.length ? `**Pendentes (${l.length})**\n${notas.emMarkdown(l)}` : 'Nada pendente com horário.'}${resto.length ? `\n\n**Outras notas recentes**\n${notas.emMarkdown(resto)}` : ''}`;
    return { texto, fontes: [], tipo: 'notas', acao: { tipo: 'abrirNotas' } };
  }
  if (p.leitura === 'buscar_nota') {
    ui.etapa('notas');
    const achadas = await notas.buscar(p.busca || pergunta);
    const texto = achadas.length ? `Achei nas suas notas:\n${notas.emMarkdown(achadas)}` : `Não achei nada sobre “${p.busca}” nas suas notas.`;
    return { texto, fontes: [], tipo: 'notas', acao: { tipo: 'abrirNotas' } };
  }
  if (p.leitura === 'memorizar') {
    const iguais = await memoria.parecidos(p.texto);
    const mesmo = iguais.find((x) => sem(x.texto).replace(/\W+/g, ' ').trim() === sem(p.texto).replace(/\W+/g, ' ').trim());
    if (mesmo) return { texto: `Eu já sei disso: “${mesmo.texto}”.`, fontes: [], tipo: 'memoria', acao: { tipo: 'abrirMemoria' } };
    const f = await memoria.salvar({ texto: p.texto, origem: 'chat' });
    return { texto: iguais.length ? 'Guardei. Achei uma coisa parecida que eu já sabia; quer que a nova substitua?' : 'Guardado, vou lembrar disso.', fontes: [], tipo: 'acao', acao: { tipo: 'memoria', id: f.id, texto: f.texto, antigos: iguais.slice(0, 2).map((x) => ({ id: x.id, texto: x.texto })) } };
  }
  if (p.leitura === 'esquecer') {
    const achados = await memoria.parecidos(p.busca, 0.5);
    if (!achados.length) return { texto: `Não achei nada sobre “${p.busca}” no que eu guardei.`, fontes: [], tipo: 'memoria', acao: { tipo: 'abrirMemoria' } };
    const f = achados[0];
    await memoria.apagar(f.id);
    return { texto: `Esqueci: “${f.texto}”.`, fontes: [], tipo: 'acao', acao: { tipo: 'esquecido', texto: f.texto } };
  }
  if (p.leitura === 'memoria') {
    const l = await memoria.lista();
    return { texto: l.length ? `O que você me pediu para lembrar:\n${l.map((f) => `- ${f.texto}`).join('\n')}` : 'Ainda não guardei nada sobre você. Diga “lembra que eu…” para eu guardar.', fontes: [], tipo: 'memoria', acao: { tipo: 'abrirMemoria' } };
  }
  if (p.leitura === 'conversas') {
    ui.etapa('conversas');
    const achados = await memoria.buscarConversas(p.busca || pergunta, { excluir: conversaAtual });
    if (!achados.length) return { texto: 'Não achei nada sobre isso nas conversas anteriores.', fontes: [], tipo: 'conversas' };
    const unicas = [...new Map(achados.map((a) => [a.conversa.id, a.conversa])).values()];
    const bloco = achados.map((a, i) => `[${i + 1}] Conversa “${a.conversa.titulo}” (${new Date(a.conversa.atualizada).toLocaleDateString('pt-BR')}) — ${a.papel === 'user' ? 'o usuário disse' : 'o AuGPT respondeu'}: ${a.texto}`).join('\n\n');
    ui.etapa('escrever', { semPesquisa: true });
    const sis = comResumo(`Você é o AuGPT, no celular do usuário. Hoje é ${hoje()}.
O usuário quer lembrar de algo que vocês já conversaram. Abaixo estão trechos de conversas antigas.
Responda em português do Brasil, direto: diga o que foi falado, de qual conversa e quando. Se não estiver nos trechos, diga que não achou.

${bloco}`);
    const r = await conversar([{ role: 'system', content: sis }, { role: 'user', content: pergunta }], final({ maxTokens: 700, temperatura: 0.3, aoToken: ui.texto }));
    return { ...r, texto: semPreambulo(r.texto), fontes: [], tipo: 'conversas', acao: { tipo: 'conversas', lista: unicas.slice(0, 5) } };
  }
  if (p.leitura === 'foto') {
    return { texto: `Fotos da sua galeria parecidas com “${p.busca}”:`, fontes: [], tipo: 'acao', acao: { tipo: 'galeria', busca: p.busca } };
  }
  if (p.leitura === 'estado') {
    const e = await ferramentas.estado();
    return { texto: ferramentas.estadoComoTexto(e), fontes: [], tipo: 'celular' };
  }
  if (p.leitura === 'digitalizar') {
    return { texto: 'Abra o scanner, enquadre o documento e tire as fotos das páginas. Depois eu leio o texto e você escolhe o que fazer.', fontes: [], tipo: 'acao', acao: { tipo: 'digitalizar' } };
  }
  if (p.leitura === 'traduzir' && p.texto.trim()) {
    ui.etapa('traduzir');
    try {
      const r = await ferramentas.traduzir(p.texto, p.para);
      return { texto: `${r.texto}\n\n— tradução offline (${ferramentas.nomeIdioma(r.de)} → ${ferramentas.nomeIdioma(r.para)})`, fontes: [], tipo: 'traducao', acao: { tipo: 'traducao', original: p.texto, para: r.para, de: r.de } };
    } catch (e) {
      console.warn('[traduzir] offline falhou, o modelo traduz', e);
      return null;
    }
  }
  if (p.leitura === 'notificacoes') {
    if (!(await ferramentas.notificacoesPermitidas())) {
      return { texto: 'Para eu ler e resumir suas notificações, libere o **Acesso às notificações** para o AuGPT. Tudo fica só no celular: eu guardo o texto das notificações das últimas 48 horas e nada é enviado para fora.', fontes: [], tipo: 'acao', acao: { tipo: 'permissaoNotif' } };
    }
    ui.etapa('notificacoes');
    const lista = await ferramentas.notificacoes(p.horas);
    if (!lista.length) return { texto: `Nenhuma notificação guardada nas últimas ${p.horas} horas. (Eu só vejo as que chegam depois que o acesso foi liberado.)`, fontes: [], tipo: 'celular' };
    ui.etapa('escrever', { semPesquisa: true });
    const sis = comResumo(NOTIFICACOES(ferramentas.notificacoesComoTexto(lista), p.horas, lista.length));
    const r = await conversar([{ role: 'system', content: sis }, { role: 'user', content: pergunta }], final({ maxTokens: 900, temperatura: 0.3, aoToken: ui.texto }));
    return { ...r, texto: semPreambulo(r.texto), fontes: [], tipo: 'notificacoes' };
  }
  // nota, lembrete e controles do celular: faz na hora (o cartão mostra o resultado)
  if (p.auto) {
    try {
      const r = await acoes.executar(p.nativo);
      p.estado = 'feito';
      p.notaId = r.nota;
      if (p.tipo === 'controle' && r.nivel != null && /: (mais|menos|mudo|som|ajustado)$/.test(p.titulo)) p.titulo = p.titulo.replace(/: [^:]+$/, `: ${r.nivel}%`);
      return { texto: p.tipo === 'nota' ? 'Anotado.' : p.tipo === 'lembrete' ? 'Pronto, vou te lembrar.' : 'Feito.', fontes: [], tipo: 'acao', acao: p };
    } catch (e) {
      p.aviso = e.message;
      p.permissao = e.permissao || '';
      return { texto: 'Preciso de uma permissão para isso:', fontes: [], tipo: 'acao', acao: p };
    }
  }
  if (p.leitura === 'contato') {
    const contatos = await acoes.buscarContatos(p.nome);
    return {
      texto: contatos.length ? `Achei ${contatos.length === 1 ? 'este contato' : `${contatos.length} contatos`} com “${p.nome}”:` : `Não achei “${p.nome}” nos seus contatos.`,
      fontes: [], tipo: 'contato', acao: contatos.length ? { tipo: 'contatos', contatos } : null,
    };
  }
  return { texto: p.aviso ? p.aviso : 'Confira e confirme:', fontes: [], tipo: 'acao', acao: p };
}

/* ------------------------------ identificar o que está na foto ------------------------------ */

const sem2 = (t) => sem(t);
/** Pedido de identificação ("o que é isso?", "que planta é essa", foto sem texto…). */
export function ehIdentificacao(pergunta) {
  const t = sem2(pergunta).trim();
  if (!t) return true;
  return /\b(o que (e|eh|seria|sao|sera) (isso|isto|esse|essa|este|esta|aqui|aquilo)|o que (e|eh) (isso|isto)|que (coisa|planta|bicho|animal|fruta|comida|alimento|inseto|objeto|peca|flor|arvore|raca|marca|modelo|tipo|especie|passaro|ave|cobra|aranha|cogumelo|semente|castanha|pedra|mineral|carro|moto|peixe) (e|eh|seria) (essa|esse|isso|esta|este)|identifi\w*|reconhe\w*|sabe o que (e|eh)|qual (e|eh) (esse|essa|isso|o nome)|como (se )?chama (isso|esse|essa)|nome d(isso|esse|essa|e (isso|esse|essa))|o que (tem|aparece) na (foto|imagem)|que (e|eh) isso)\b/.test(t) || /^(o que e|que e|oq e|oque e)\b/.test(t) || /\bo que (e|eh)\s*\?*\s*$/.test(t);
}

const NOTIFICACOES = (lista, horas, n) => `Você é o AuGPT, no celular do usuário. Hoje é ${hoje()}.
Abaixo estão as ${n} notificações das últimas ${horas} horas, agrupadas por app (mais recentes primeiro).
Faça um RESUMO em português do Brasil, direto, sem se apresentar:
1. **Importante**: mensagens de pessoas que pedem resposta, compromissos, prazos, cobranças, códigos, entregas, alertas de banco/segurança.
2. **Conversas**: quem mandou mensagem e o assunto, em uma linha por pessoa ou grupo.
3. **O resto**: uma linha juntando promoções, avisos de apps e redes sociais (não liste um por um).
No fim, se houver compromisso ou prazo, sugira: "Quer que eu crie um lembrete para …?".
Não invente nada que não esteja nas notificações. Não repita códigos de verificação inteiros.

${lista}`;

const OBSERVADOR = `Você identifica o que aparece em fotos. Olhe com MUITA atenção antes de concluir.
Responda SOMENTE com JSON, neste formato:
{"descricao": "o que você vê: cores, formas, texturas, tamanho, detalhes marcantes (2 frases curtas, em português)",
 "hipoteses": [
   {"nome": "nome em português", "ingles": "the common English name", "porque": "até 10 palavras"},
   ...]}
Dê 4 hipóteses de CATEGORIAS DIFERENTES, da mais provável para a menos: não repita variações da mesma coisa
(errado: "batata assada", "batata doce", "batata frita"). Pense em tudo que tem cor, forma e textura parecidas.
Para comida, considere categorias como: legumes e tubérculos, castanhas e sementes, frutas e frutas secas, grãos, pães e massas, doces, carnes.
Para seres vivos e objetos, espécies, raças, peças ou modelos parecidos.
Nomes específicos, não genéricos ("jiboia", não "cobra"; "pão de queijo", não "comida").
JSON numa única linha, sem crases.`;

const IDENTIFICADOR = (obs, linhas, confianca) => `Você é o AuGPT, rodando no celular do usuário. Hoje é ${hoje()}.
Responda em português do Brasil, direto, sem se apresentar e sem falar de "hipóteses", "notas" ou "modelo de comparação".
O usuário quer saber o que aparece na foto.

O que se vê na foto: ${obs}

Candidatos, já conferidos${linhas.some((l) => l.includes('%')) ? ' (a porcentagem é a semelhança medida com a foto e com fotos de referência da internet; é a evidência mais confiável)' : ''}:
${linhas.join('\n')}

Escreva:
1. Na primeira linha, o que é, em negrito, e a confiança (${confianca}).
2. Em 2 a 4 frases, os detalhes visíveis que confirmam isso.
3. Se a confiança não for alta, uma linha "Também pode ser: …" com as alternativas.
Se a pergunta do usuário pedir mais (para que serve, se pode comer, como cuidar…), responda isso também.`;

async function identificar(pergunta, imagens, foto, { modo, ui, comResumo, final, hist }) {
  ui.etapa('observar');
  const ocr = await visao.lerTextoDaFoto(foto);
  if (ocr) ui.etapa('ocr', { texto: ocr });
  ui.etapa('descrever');
  const pistaOcr = ocr ? `\n\nTEXTO LIDO NA FOTO por um leitor automático (marcas, rótulos, botões; pode ter pequenos erros): ${ocr}\nUse esse texto como pista forte: marca e palavras dos botões costumam dizer exatamente o que o objeto é.` : '';
  const o = await conversar(
    [{ role: 'system', content: OBSERVADOR + pistaOcr }, { role: 'user', content: pergunta || 'O que é isso?' }],
    { maxTokens: 340, temperatura: 0.2, imagens },
  );
  const j = lerJson(o.texto);
  const hipoteses = (j?.hipoteses || [])
    .filter((h) => h && h.nome)
    .slice(0, 4)
    .map((h) => ({ nome: String(h.nome).trim(), ingles: String(h.ingles || h.nome).trim(), porque: String(h.porque || '').trim() }));
  if (!hipoteses.length) throw new Error('observação sem hipóteses');
  const descricao = String(j.descricao || '').trim();
  ui.etapa('hipoteses', { nomes: hipoteses.map((h) => h.nome) });

  // conferência com o MobileCLIP: foto × nome de cada hipótese, e foto × imagens da web de cada hipótese
  let notas = null;
  let referencias = [];
  if (await visao.disponivel()) {
    let urls = hipoteses.map(() => []);
    if (modo !== 'nunca') {
      ui.etapa('referencias');
      const achadas = await Promise.all(hipoteses.map((h) => buscarImagens(h.ingles, 4).catch(() => [])));
      urls = achadas.map((l) => l.map((x) => x.miniatura));
      referencias = achadas;
    }
    ui.etapa('comparar');
    try {
      const r = await visao.comparar(foto, hipoteses.map((h) => `a photo of ${h.ingles}.`), urls);
      const pTexto = visao.probabilidades(r.texto);
      const medias = (r.imagens || []).map((l) => {
        const v = [...l].filter((x) => x > -1.5).sort((a, b) => b - a).slice(0, 2);
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : -2;
      });
      const temImgs = medias.some((x) => x > -1.5);
      const pImg = temImgs ? visao.probabilidades(medias, 40) : null;
      notas = pTexto.map((p, i) => (pImg ? 0.5 * p + 0.5 * pImg[i] : p));
    } catch (e) {
      console.warn('[identificar] MobileCLIP falhou', e);
    }
  }

  const ordem = hipoteses.map((h, i) => ({ ...h, nota: notas ? notas[i] : null, refs: referencias[i] || [] }));
  if (notas) ordem.sort((a, b) => b.nota - a.nota);
  const melhor = ordem[0];
  // sem a conferência do MobileCLIP, o modelo pequeno não tem como saber se acertou: no máximo "média"
  const confianca = melhor.nota == null ? 'média ou baixa — não houve conferência, então NÃO diga "alta"' : melhor.nota >= 0.6 ? 'alta' : melhor.nota >= 0.35 ? 'média' : 'baixa';
  const linhas = ordem.map((h, i) => `${i + 1}. ${h.nome}${h.nota != null ? ` — ${Math.round(h.nota * 100)}%` : ''}${h.porque ? ` (combina: ${h.porque})` : ''}`);

  ui.etapa('escrever', { imagens: 1 });
  const sis = comResumo(IDENTIFICADOR(descricao + (ocr ? `\nTexto visível na foto: ${ocr}` : ''), linhas, confianca));
  const r = await conversar(
    [{ role: 'system', content: sis }, ...hist(sis, 900, 2, 600), { role: 'user', content: pergunta || 'O que é isso?' }],
    final({ maxTokens: 900, temperatura: 0.3, aoToken: ui.texto, imagens }),
  );
  return {
    ...r,
    texto: semPreambulo(r.texto),
    fontes: [],
    tipo: 'identificar',
    identificacao: ordem.map((h) => ({ nome: h.nome, nota: h.nota, miniaturas: h.refs.slice(0, 3).map((x) => x.miniatura), paginas: h.refs.slice(0, 3).map((x) => x.pagina) })),
  };
}

const DOCUMENTOS = (bloco, imagens, geral = false, notas = false) => `Você é o AuGPT, assistente rodando no celular do usuário. Hoje é ${hoje()}.
Responda em português do Brasil usando os ARQUIVOS abaixo (enviados pelo usuário)${imagens ? ' e a(s) imagem(ns) que ele mandou' : ''}.
${notas ? 'O arquivo era grande: abaixo estão as anotações de CADA PARTE dele, na ordem. Junte tudo numa resposta só.\n' : ''}Regras:
- Comece DIRETO pela resposta, sem cumprimentar e sem dizer "analisei o arquivo".
- Use SÓ o que está nos arquivos. Se não trazem a resposta, diga isso em uma frase; não invente.
- Copie números, valores, datas e nomes exatamente como estão.
${geral ? `- O usuário quer uma ANÁLISE COMPLETA, não uma lista curta. Organize com títulos (##):
  ## Visão geral — o que é o documento, de quem/para quê, período ou data.
  ## Pontos principais — tudo que importa, com os números.
  ## O que cada item significa — explique termos, siglas e cálculos (ex.: descontos, cláusulas, fórmulas, resultados).
  ## Pontos de atenção — algo estranho, alto, faltando, prazos, riscos, o que vale conferir.
  ## Conclusão — em 2 ou 3 frases.
  Pule uma seção só se ela não fizer sentido para o tipo de documento.` : '- Responda o que foi perguntado com todos os detalhes do arquivo que ajudam (números, condições, exceções); depois, se útil, uma linha com algo relacionado que chama atenção.'}

ARQUIVOS:
${bloco}`;

/** "Resume", "analisa", "do que se trata"… (pedido sobre o arquivo todo) × pergunta pontual. */
export function pedidoGeral(pergunta) {
  const t = sem(pergunta).trim();
  if (!t || t.length < 4) return true;
  return /\b(resum\w*|analis\w*|anali[sz]a|explica (o|esse|este|essa|esta|meu|minha)|o que (diz|fala|tem)|do que (se )?trata|sobre o que|principais|pontos? (principais|importantes)|revis\w*|avali\w*|corrig\w*|me fala (sobre|do|da)|destrincha|detalh\w*|interpret\w*|confer\w*|verific\w*|esta (certo|correto)|ta (certo|correto)|o que voce acha)\b/.test(t);
}

const PARTE = (nome, i, n, pergunta) => `Você está lendo a parte ${i} de ${n} do arquivo "${nome}".
Anote em português, em tópicos curtos, TUDO desta parte que importa para: "${pergunta || 'uma análise completa do arquivo'}".
Inclua números, valores, datas, nomes, definições, conclusões e páginas (quando aparecer "## Página N").
Não comente que é uma parte, não cumprimente. No máximo 220 palavras.`;

/**
 * Transforma os arquivos anexados em fontes: inteiros se couberem; senão, os trechos mais ligados à pergunta
 * (EmbeddingGemma ou palavras), como nas páginas da pesquisa.
 */
async function fontesDosDocumentos(documentos, pergunta, contexto, nImagens, ui) {
  // ~55% do contexto para os arquivos (cada imagem gasta uns 300 tokens)
  const orcamento = Math.max(2500, Math.floor((contexto * 0.55 - nImagens * 300) * 3.5));
  const total = documentos.reduce((n, d) => n + d.texto.length, 0);
  const geral = pedidoGeral(pergunta);
  ui.etapa('documentos', { nomes: documentos.map((d) => d.nome), inteiros: total <= orcamento, partes: total > orcamento && geral });
  let usados;
  if (total <= orcamento) {
    usados = documentos.map((d) => ({ titulo: d.nome, texto: d.texto }));
  } else if (geral) {
    // pedido sobre o arquivo todo: lê em partes, anota cada uma e junta (nada fica de fora)
    const tamParte = Math.max(4000, Math.floor(contexto * 0.5 * 3.5));
    const partes = [];
    for (const d of documentos) {
      for (let i = 0; i < d.texto.length; i += tamParte) partes.push({ nome: d.nome, texto: d.texto.slice(i, i + tamParte) });
    }
    // muito grande: junta pedaços vizinhos para caber em até 12 leituras
    const maxPartes = 12;
    let lista = partes;
    if (partes.length > maxPartes) {
      const passo = partes.length / maxPartes;
      lista = Array.from({ length: maxPartes }, (_, k) => partes[Math.floor(k * passo)]);
    }
    const notasPorDoc = new Map();
    for (let k = 0; k < lista.length; k++) {
      const p = lista[k];
      ui.etapa('parte', { i: k + 1, n: lista.length });
      const r = await conversar([{ role: 'system', content: PARTE(p.nome, k + 1, lista.length, pergunta) }, { role: 'user', content: p.texto }], { maxTokens: 420, temperatura: 0.2 });
      notasPorDoc.set(p.nome, `${notasPorDoc.get(p.nome) || ''}\n### Parte ${k + 1}\n${String(r.texto || '').trim()}`);
    }
    usados = documentos.map((d) => ({ titulo: d.nome, texto: (notasPorDoc.get(d.nome) || '').trim() + (partes.length > maxPartes ? '\n(arquivo muito grande: algumas partes do meio foram lidas por amostragem)' : '') }));
    usados.notas = true;
  } else {
    const lidas = documentos.map((d) => ({
      url: `arquivo:${d.nome}`, titulo: d.nome, site: 'arquivo',
      trechos: emTrechos(d.texto.split(/\n+/).map((b) => b.trim()).filter(Boolean), 600),
    }));
    const pergunta2 = pergunta || 'resumo dos pontos principais';
    const { fontes } = await escolherTrechos(lidas, pergunta2, Math.floor(orcamento / documentos.length), ui);
    // arquivo nenhum fica de fora: quem o usuário mandou é fonte mesmo com nota baixa
    usados = documentos.map((d) => fontes.find((f) => f.titulo === d.nome) || lidas.find((l) => l.titulo === d.nome)).map((l) => ({ titulo: l.titulo, texto: l.texto || l.trechos.slice(0, 6).join('\n') }));
  }
  const bloco = usados.map((u, i) => `[${i + 1}] ${u.titulo}\n${u.texto}`).join('\n\n');
  const fontes = usados.map((u, i) => ({ n: i + 1, url: '', titulo: u.titulo, site: 'arquivo' }));
  return { bloco, fontes, geral, notas: !!usados.notas };
}

/** Tira o cumprimento/"analisei as fontes" que modelos pequenos insistem em pôr no começo. */
export function semPreambulo(t) {
  return String(t || '').replace(/^\s*(ol[áa]|oi)[!,.]?\s+(como (o )?augpt,?\s*)?[^\n]{0,160}?(analisei|com base n|segundo as fontes|vou te)[^\n]*\n+/i, '').replace(/^\s*como (o )?augpt,[^\n]*\n+/i, '');
}
