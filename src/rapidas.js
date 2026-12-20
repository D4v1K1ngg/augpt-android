/**
 * Respostas rápidas, sem o modelo (como a Bixby): hora, data e previsão do tempo.
 * Respondem em menos de 1 s e não erram por causa de um modelo pequeno.
 * Previsão: Open-Meteo (grátis, sem chave). Cidade: a localização do celular (aproximada) ou a dita no pedido.
 */
import { cfg, salvarCfg } from './estado.js';

const sem = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/* ------------------------------ o que é ------------------------------ */

const HORA = /^(e |ei |me )?(diz |fala )?(que horas? (sao|e|eh)|que hora e|hora certa|quais? (e|sao) as horas?|horas?)( agora)?\??$/;
const DATA = /^(e |e e )?(que dia( (e|eh|e hoje|eh hoje|estamos|e amanha))?|hoje e (que )?dia|hoje|qual (e )?a data( de hoje)?|data de hoje|que dia da semana( e)?( hoje)?|dia de hoje|amanha e que dia|que dia e amanha)\??$/;
const CLIMA = /\b(previsao do tempo|previsao pra|previsao para|vai chover|vai fazer (frio|calor|sol)|ta chovendo|esta chovendo|(como|qual) (esta|ta|e|vai estar|fica) o (tempo|clima)|(tempo|clima|temperatura) (hoje|amanha|agora|la fora|de hoje|de amanha|em|no|na|para|pra)|(esta|ta) (frio|calor|quente)|chuva (hoje|amanha|agora)|quantos graus|temperatura)\b/;
const NAO_CLIMA = /\b(climatic|aquecimento global|clima organizacional|clima (de|da|do|entre) (trabalho|empresa|time|relacionamento)|temperatura (do|da|de) (processador|cpu|gpu|celular|bateria|forno|corpo|febre)|febre)\b/;

/** Que resposta rápida serve? 'hora' | 'data' | 'clima' | null */
export function tipoRapido(pergunta) {
  const t = sem(pergunta).replace(/[.!?,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 90) return null;
  if (HORA.test(t)) return 'hora';
  if (DATA.test(t)) return 'data';
  if (CLIMA.test(t) && !NAO_CLIMA.test(t)) return 'clima';
  return null;
}

/** Hoje / amanhã / depois de amanhã → 0, 1, 2 */
export function diaPedido(pergunta) {
  const t = sem(pergunta);
  if (/depois de amanha/.test(t)) return 2;
  if (/amanha/.test(t)) return 1;
  return 0;
}

/** "previsão do tempo em Vitória amanhã" → "Vitória" */
export function cidadeDoPedido(pergunta) {
  const limpa = String(pergunta).replace(/[?!.]+$/g, '').replace(/(?<![\wÀ-ú])(depois de amanhã|depois de amanha|hoje|amanhã|amanha|agora|de manhã|à tarde|à noite)(?![\wÀ-ú])/gi, ' ').replace(/\s+/g, ' ').trim();
  const m = limpa.match(/\b(?:em|no|na|para|pra|de)\s+((?:[A-ZÀ-Úa-zà-ú][\wÀ-ú'’-]*)(?:\s+(?:do|da|de|dos|das|[A-ZÀ-Ú][\wÀ-ú'’-]*))*)\s*$/);
  if (!m) return '';
  const c = m[1].trim();
  // "previsão do tempo" e afins não são cidade
  if (/^(tempo|clima|hoje|agora|semana|fim de semana|minha cidade|aqui|cidade)$/i.test(sem(c))) return '';
  return c;
}

/* ------------------------------ hora e data ------------------------------ */

export function textoHora(d = new Date()) {
  const h = d.getHours();
  const m = d.getMinutes();
  return `São ${h === 1 ? 'uma' : h} hora${h === 1 ? '' : 's'}${m ? ` e ${m} minuto${m === 1 ? '' : 's'}` : ' em ponto'}.`;
}

export function textoData(pergunta, d = new Date()) {
  const n = diaPedido(pergunta);
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const quando = ['Hoje', 'Amanhã', 'Depois de amanhã'][n];
  return `${quando} é ${SEMANA[x.getDay()]}, ${x.getDate()} de ${MESES[x.getMonth()]} de ${x.getFullYear()}.`;
}

/* ------------------------------ previsão do tempo ------------------------------ */

const TEMPO = {
  0: 'céu limpo', 1: 'quase sem nuvens', 2: 'parcialmente nublado', 3: 'nublado', 45: 'com neblina', 48: 'com neblina',
  51: 'garoa fraca', 53: 'garoa', 55: 'garoa forte', 56: 'garoa congelante', 57: 'garoa congelante',
  61: 'chuva fraca', 63: 'chuva moderada', 65: 'chuva forte', 66: 'chuva congelante', 67: 'chuva congelante',
  71: 'neve fraca', 73: 'neve', 75: 'neve forte', 77: 'neve', 80: 'pancadas de chuva fracas', 81: 'pancadas de chuva', 82: 'pancadas de chuva fortes',
  85: 'pancadas de neve', 86: 'pancadas de neve', 95: 'trovoadas', 96: 'trovoadas com granizo', 99: 'trovoadas com granizo',
};
export const descreverTempo = (c) => TEMPO[c] || 'tempo variado';

async function json(url, ms = 7000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

/** Cidade pelo nome (prefere o Brasil). */
async function acharCidade(nome) {
  const base = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(nome)}&count=5&language=pt&format=json`;
  const r = await json(base);
  const l = r.results || [];
  const c = l.find((x) => x.country_code === 'BR') || l[0];
  if (!c) return null;
  return { nome: c.name, estado: c.admin1 || '', lat: c.latitude, lon: c.longitude };
}

/** Onde o celular está (aproximado, guardado por 3 h). null se a localização estiver negada/desligada. */
async function ondeEstou() {
  const g = cfg.localClima;
  if (g?.lat && Date.now() - (g.em || 0) < 3 * 3600e3) return g;
  const pos = await new Promise((ok) => {
    if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition((p) => ok(p), () => ok(null), { enableHighAccuracy: false, timeout: 8000, maximumAge: 30 * 60e3 });
  });
  if (!pos) return g?.lat ? g : null; // sem localização agora: usa a última conhecida
  const lat = pos.coords.latitude;
  const lon = pos.coords.longitude;
  let nome = '';
  try {
    const r = await json(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=pt`, 5000);
    nome = r.city || r.locality || '';
  } catch { /* sem o nome, fala só a previsão */ }
  const novo = { lat, lon, nome, em: Date.now() };
  cfg.localClima = novo;
  salvarCfg();
  return novo;
}

/** Texto falado da previsão (agora + o dia pedido). */
export function textoClima(dados, local, n = 0) {
  const onde = local.nome ? ` em ${local.nome}` : '';
  const d = dados.daily;
  const max = Math.round(d.temperature_2m_max[n]);
  const min = Math.round(d.temperature_2m_min[n]);
  const chuva = d.precipitation_probability_max?.[n];
  const chuvaTxt = chuva == null ? '' : chuva >= 15 ? `, com ${chuva}% de chance de chuva` : ', sem chance de chuva relevante';
  if (n === 0 && dados.current) {
    const c = dados.current;
    const sensacao = Math.round(c.apparent_temperature);
    const agora = Math.round(c.temperature_2m);
    return `Agora${onde} faz ${agora} graus, ${descreverTempo(c.weather_code)}${Math.abs(sensacao - agora) >= 3 ? `, com sensação de ${sensacao}` : ''}. Hoje a máxima é de ${max} e a mínima de ${min}${chuvaTxt}.`;
  }
  return `${n === 1 ? 'Amanhã' : 'Depois de amanhã'}${onde}: ${descreverTempo(d.weather_code[n])}, entre ${min} e ${max} graus${chuvaTxt}.`;
}

async function responderClima(pergunta) {
  const n = diaPedido(pergunta);
  const nomeCidade = cidadeDoPedido(pergunta);
  let local = null;
  if (nomeCidade) {
    const c = await acharCidade(nomeCidade).catch(() => null);
    if (!c) return { texto: `Não achei a cidade "${nomeCidade}". Tente dizer o nome de outro jeito, por exemplo: previsão do tempo em Vitória.` };
    local = { lat: c.lat, lon: c.lon, nome: c.nome };
  } else {
    local = await ondeEstou();
    if (!local) return { texto: 'Não consegui saber onde você está (a localização está desligada ou sem permissão). Diga a cidade, por exemplo: previsão do tempo em Vitória.' };
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${local.lat}&longitude=${local.lon}`
    + '&current=temperature_2m,apparent_temperature,weather_code'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3';
  const dados = await json(url);
  return {
    texto: textoClima(dados, local, n),
    fontes: [{ n: 1, url: 'https://open-meteo.com/', titulo: `Previsão do tempo${local.nome ? ` — ${local.nome}` : ''}`, site: 'open-meteo.com' }],
  };
}

/** Responde na hora (ou null: não é pedido rápido / deu erro e o agente segue o caminho normal). */
export async function responder(pergunta) {
  const tipo = tipoRapido(pergunta);
  if (!tipo) return null;
  if (tipo === 'hora') return { texto: textoHora(), fontes: [], tipo: 'rapida' };
  if (tipo === 'data') return { texto: textoData(pergunta), fontes: [], tipo: 'rapida' };
  try {
    return { fontes: [], ...(await responderClima(pergunta)), tipo: 'rapida' };
  } catch (e) {
    console.warn('[rapidas] previsão falhou, segue para a pesquisa', e);
    return null;
  }
}
