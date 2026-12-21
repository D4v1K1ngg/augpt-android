/**
 * "Quer que eu me aprofunde?" — quem oferece é o app (não o modelo: um 450M esquece ou oferece em hora errada).
 * Decide quando oferecer, entende o "sim" (falado ou escrito) e monta o pedido de aprofundar / pesquisar / resumir.
 */

const sem = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const TEXTO = {
  aprofundar: 'Quer que eu me aprofunde no tema?',
  pesquisar: 'Quer que eu pesquise mais sobre o assunto?',
};

// assunto que muda (preço, lançamento, notícia, quem ocupa um cargo…): melhor pesquisar do que aprofundar de cabeça
const MUDA = /\b(preco|quanto custa|melhor(es)?|lancament\w*|novidade\w*|noticia\w*|atual(mente)?|hoje|agora|recente\w*|ultim[oa]s?|202\d|presidente|ceo|campeao|placar|resultado|cotacao|vale a pena|review|comprar)\b/;
// conversa à toa, agradecimento, comando: não oferece
const A_TOA = /^(oi|ola|bom dia|boa tarde|boa noite|obrigad\w*|valeu|tudo bem|beleza|ok|blz|tchau|kkk+|haha+|sim|nao|legal|show|top)\b/;

/**
 * Oferecer o quê? 'aprofundar' | 'pesquisar' | null.
 * r: o que o agente devolveu ({ rota, fontes, acao, parado… }); leve: o modelo é leve; quando: 'leves' | 'sempre' | 'nunca'.
 */
export function decidirOferta({ pergunta, resposta, r = {}, leve = false, quando = 'leves', jaAprofundou = false }) {
  if (quando === 'nunca' || jaAprofundou) return null;
  if (quando === 'leves' && !leve) return null;
  if (r.parado || r.acao || r.atalhos?.length || r.rota) return null; // rotas especiais (hora, ação, ajuda, link, anexo…)
  const p = sem(pergunta).trim();
  if (p.split(/\s+/).length < 2 || A_TOA.test(p)) return null;
  const t = String(resposta || '');
  if (!t || t === '(sem resposta)' || t.length > (leve ? 1400 : 700)) return null; // já é longa
  if (/\?\s*$/.test(t.trim())) return null; // o modelo já terminou perguntando algo
  if (r.fontes?.length) return 'aprofundar'; // já pesquisou: aprofundar = pesquisa mais funda
  return MUDA.test(p) ? 'pesquisar' : 'aprofundar';
}

/**
 * A pessoa respondeu à oferta? 'sim' | 'aprofundar' | 'pesquisar' | 'resumir' | 'nao' | null (é outra pergunta).
 * Só frases curtas: "sim, e quem inventou o rádio?" é uma pergunta nova.
 */
export function respostaAOferta(texto) {
  const t = sem(texto).replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 45 || /\?$/.test(t) && t.split(' ').length > 4) return null;
  if (/^(nao|agora nao|nao precisa|deixa( pra la)?|ta bom assim|chega|so isso|nao obrigad\w*|obrigad\w* nao)\b/.test(t)) return 'nao';
  if (/\b(pesquis\w*|procur\w*|busca\w*|na internet)\b/.test(t)) return 'pesquisar';
  if (/\b(aprofund\w*|mais detalhe\w*|detalh\w*|explica melhor|explica mais|fala mais|conta mais|continua)\b/.test(t)) return 'aprofundar';
  if (/\b(resum\w*)\b/.test(t)) return 'resumir';
  if (/^(sim|s|pode|pode sim|quero|claro|com certeza|manda|vai|bora|por favor|isso|uhum|aham|ok|pode ser|sim por favor|sim pode|quero sim|faz isso)\b/.test(t)) return 'sim';
  return null;
}

/** O pedido que vai para o agente (a conversa mostra o que a pessoa disse; o modelo recebe isto). */
export function pedido(tipo, original) {
  const o = String(original || '').trim();
  if (tipo === 'pesquisar') {
    return { pergunta: o, opcoes: { modo: 'sempre', profundidade: 'normal', semRotas: true }, rotulo: 'Pesquisando mais' };
  }
  if (tipo === 'resumir') {
    return { pergunta: 'Resuma a sua última resposta em até 3 frases, com o essencial.', opcoes: { modo: 'nunca', semRotas: true }, rotulo: 'Resumindo' };
  }
  return {
    pergunta: `Aprofunde o tema da pergunta "${o}". A resposta anterior pode estar incompleta ou errada: corrija o que for preciso. Se algum nome estiver escrito errado (erro de digitação ou do ditado), use o nome certo. Explique em partes curtas: contexto, o que aconteceu ou como funciona, exemplos concretos e curiosidades.`,
    opcoes: { modo: 'nunca', semRotas: true },
    rotulo: 'Aprofundando',
  };
}

/**
 * Modelo de reforço: com um modelo leve em uso, aprofundar/pesquisar usa o melhor modelo maior já baixado.
 * catalogo: lista de modelos; baixados: Set de ids; escolha: 'auto' | 'nenhum' | id.
 */
export function escolherReforco({ atual, catalogo, baixados, escolha = 'auto' }) {
  if (escolha === 'nenhum' || !atual?.leve) return null;
  const pode = (m) => m && !m.leve && baixados.has(m.id);
  if (escolha && escolha !== 'auto') return pode(catalogo.find((m) => m.id === escolha)) ? catalogo.find((m) => m.id === escolha) : null;
  const ordem = ['gemma4-e2b', 'gemma4-e4b'];
  for (const id of ordem) { const m = catalogo.find((x) => x.id === id); if (pode(m)) return m; }
  return catalogo.find(pode) || null;
}
