/**
 * O agente do AuGPT Android: entender → (pesquisar → ler) → escrever.
 * Versão enxuta do motor de pesquisa do desktop, pensada para um modelo de 4–8B rodando no celular.
 */
import { conversar } from './motor.js';
import { buscar, escolher, ler, dominio } from './pesquisa.js';

const hoje = () => new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export const PROFUNDIDADE = {
  rapida: { nome: 'Rápida', paginas: 3, porPagina: 1700, consultas: 2 },
  normal: { nome: 'Normal', paginas: 5, porPagina: 1500, consultas: 3 },
  funda: { nome: 'Funda', paginas: 8, porPagina: 1300, consultas: 3 },
};

/** Últimas trocas da conversa, cortadas para não estourar o contexto. */
function historicoCurto(historico, turnos = 4, porMensagem = 1200) {
  return historico
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-turnos * 2)
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, porMensagem) }));
}

/* ------------------------------ 1. entender ------------------------------ */

const PLANEJADOR = (n) => `Você é o planejador do AuGPT, um assistente de pesquisa. Hoje é ${hoje()}.
Decida se a ÚLTIMA mensagem do usuário precisa de pesquisa na internet.
Precisa: fatos atuais, notícias, preços, produtos, especificações, comparativos, opiniões de usuários, pessoas, lugares, clima, qualquer coisa que possa ter mudado ou que você não saiba com certeza.
Não precisa: conversa casual, cumprimentos, contas, escrita criativa, tradução, explicação de conceitos estáveis.
Se precisar, escreva de 1 a ${n} consultas curtas, como alguém digitaria num buscador. Use o contexto da conversa para resolver "ele", "esse", "e o outro?".
Para produtos ("melhor X", "X vale a pena", "X ou Y") inclua uma consulta terminando em "reddit" (em inglês) e outra pela ficha técnica.
Responda SOMENTE com JSON, sem mais nada: {"pesquisar": true, "consultas": ["...", "..."]}`;

function lerJson(t) {
  const m = String(t).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

const PARECE_PESQUISA = /\b(melhor|melhores|pre[cç]o|quanto custa|vale a pena|comparar|compara|versus|vs\.?|not[ií]cia|hoje|agora|atual|lan[cç]amento|review|an[aá]lise|especifica|ficha t[eé]cnica|onde comprar|clima|previs[aã]o|quem [eé]|quando|202\d)\b/i;

export async function planejar(pergunta, historico, modo, prof) {
  if (modo === 'nunca') return { pesquisar: false, consultas: [] };
  let plano = null;
  try {
    const { texto } = await conversar(
      [{ role: 'system', content: PLANEJADOR(prof.consultas) }, ...historicoCurto(historico, 2, 500), { role: 'user', content: pergunta }],
      { maxTokens: 160, temperatura: 0.2 },
    );
    plano = lerJson(texto);
  } catch (e) {
    console.warn('[agente] planejador falhou', e);
  }
  const consultas = (Array.isArray(plano?.consultas) ? plano.consultas : [])
    .map((c) => String(c).trim())
    .filter((c) => c.length > 2)
    .slice(0, prof.consultas);
  let pesquisar = plano ? !!plano.pesquisar : PARECE_PESQUISA.test(pergunta);
  if (modo === 'sempre') pesquisar = true;
  if (pesquisar && !consultas.length) consultas.push(pergunta.slice(0, 120));
  return { pesquisar, consultas };
}

/* ------------------------------ 3. escrever ------------------------------ */

const ESCRITOR = (fontes) => `Você é o AuGPT, assistente de pesquisa rodando localmente no celular do usuário. Hoje é ${hoje()}.
Responda em português do Brasil usando as FONTES abaixo, lidas agora na internet.
Regras:
- Fatos, números, preços e opiniões vêm das fontes; cite logo depois de cada informação no formato [1], [2].
- Se as fontes não cobrirem algo, diga isso com clareza em vez de inventar.
- Respostas longas: organize em tópicos com títulos curtos (##) e listas.
- Produtos: diga por que cada um foi escolhido e o que a comunidade (Reddit, fóruns) fala dele.
- Termine com uma conclusão direta, com o seu ponto de vista.

FONTES:
${fontes}`;

const CONVERSA = `Você é o AuGPT, assistente pessoal rodando localmente no celular do usuário (sem internet nesta resposta). Hoje é ${hoje()}.
Responda em português do Brasil, de forma direta e útil. Se a pergunta depender de informação atual que você não tem, diga que o usuário pode ligar a pesquisa.`;

/**
 * Responde uma pergunta. `ui` recebe o andamento:
 *   ui.etapa(nome, dados) — 'entender' | 'buscar' | 'ler' | 'pagina' | 'escrever'
 *   ui.texto(parcial)     — resposta sendo escrita
 * Devolve { texto, fontes, tokens, porSegundo }.
 */
export async function responder(pergunta, historico, { modo = 'auto', profundidade = 'normal' } = {}, ui) {
  const prof = PROFUNDIDADE[profundidade] || PROFUNDIDADE.normal;

  ui.etapa('entender');
  const plano = await planejar(pergunta, historico, modo, prof);

  if (!plano.pesquisar) {
    ui.etapa('escrever', { semPesquisa: true });
    const r = await conversar(
      [{ role: 'system', content: CONVERSA }, ...historicoCurto(historico), { role: 'user', content: pergunta }],
      { maxTokens: 1200, temperatura: 0.7, aoToken: ui.texto },
    );
    return { ...r, fontes: [] };
  }

  ui.etapa('buscar', { consultas: plano.consultas });
  const listas = await Promise.all(plano.consultas.map((q) => buscar(q).catch(() => [])));
  const candidatos = escolher(listas, prof.paginas + 3); // reservas para páginas que falharem

  if (!candidatos.length) {
    ui.etapa('escrever', { semResultados: true });
    const r = await conversar(
      [
        { role: 'system', content: `${CONVERSA}\nA busca na internet não devolveu nada agora (sem conexão ou buscadores bloqueados). Avise isso em uma frase e responda com o que você sabe, deixando claro o que pode estar desatualizado.` },
        ...historicoCurto(historico),
        { role: 'user', content: pergunta },
      ],
      { maxTokens: 1000, temperatura: 0.6, aoToken: ui.texto },
    );
    return { ...r, fontes: [] };
  }

  ui.etapa('ler', { paginas: candidatos.slice(0, prof.paginas).map((c) => ({ url: c.url, site: c.site })) });
  const lidas = [];
  let proxima = prof.paginas;
  const tentativa = async (c) => {
    try {
      const p = await ler(c, pergunta, prof.porPagina);
      lidas.push({ ...c, ...p });
      ui.etapa('pagina', { url: c.url, ok: true });
    } catch (e) {
      ui.etapa('pagina', { url: c.url, ok: false, erro: e.message });
      if (proxima < candidatos.length) {
        const reserva = candidatos[proxima++];
        ui.etapa('pagina', { url: reserva.url, site: reserva.site, nova: true });
        await tentativa(reserva);
      }
    }
  };
  await Promise.all(candidatos.slice(0, prof.paginas).map(tentativa));

  // a ordem das fontes segue a relevância, não a ordem de chegada
  lidas.sort((a, b) => b.nota - a.nota);
  const fontes = lidas.map((l, i) => ({ n: i + 1, url: l.url, titulo: l.titulo, site: l.site || dominio(l.url) }));
  const blocoFontes = lidas.length
    ? lidas.map((l, i) => `[${i + 1}] ${l.titulo} — ${l.site}\n${l.texto}`).join('\n\n')
    : candidatos.slice(0, 6).map((c, i) => `[${i + 1}] ${c.titulo} — ${c.site}\nResumo do buscador: ${c.resumo}`).join('\n\n');
  if (!lidas.length) fontes.push(...candidatos.slice(0, 6).map((c, i) => ({ n: i + 1, url: c.url, titulo: c.titulo, site: c.site })));

  ui.etapa('escrever', { fontes: fontes.length });
  const r = await conversar(
    [{ role: 'system', content: ESCRITOR(blocoFontes) }, ...historicoCurto(historico, 2, 800), { role: 'user', content: pergunta }],
    { maxTokens: 1500, temperatura: 0.5, aoToken: ui.texto },
  );
  return { ...r, fontes, consultas: plano.consultas };
}
