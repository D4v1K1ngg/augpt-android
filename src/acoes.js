/**
 * Ações no celular: o AuGPT entende o pedido ("me acorda às 6", "manda pro Djeison que chego 19h",
 * "o que tenho amanhã?"), monta a ação e mostra um cartão. Nada é feito sem o toque em "Confirmar".
 *
 * Quem decide SE é uma ação é uma regra de código (como o tipo do pedido no agente); o modelo só preenche os campos.
 */
import { registerPlugin, Capacitor } from '@capacitor/core';
import { conversar } from './motor.js';
import * as notas from './notas.js';
import * as ferramentas from './ferramentas.js';

export const Celular = registerPlugin('AuGPTCelular');
const nativo = Capacitor.isNativePlatform();
const sem = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/* ------------------------------ é uma ação? ------------------------------ */

const PADROES = [
  /\b(me acord\w*|despert\w*|alarme|cria(r)? (um )?alarme|coloca(r)? (um )?alarme)\b/,
  /\b(timer|cronometr\w*|temporizador|conta(r)? \d+ (min|minutos|segundos))\b/,
  /\b(me lembr\w*|lembrete|agend\w*|marca(r)? (uma |um )?(reuniao|consulta|compromisso|evento|horario)|cria(r)? (um )?evento|coloca(r)? na agenda|adiciona(r)? na agenda)\b/,
  /\b(o que (eu )?tenho (hoje|amanha|essa semana|esta semana|na agenda|de compromisso)|minha agenda|meus compromissos|tenho (algum )?compromisso|proximo compromisso|o que tem na (minha )?agenda)\b/,
  /\b(manda(r)?|envia(r)?|escreve(r)?|fala(r)?) (uma )?(mensagem|msg|zap|whats\w*|sms|recado)?\s*(pro|pra|para|ao|a|no)\b/,
  /\b(whats\w*|zap|sms)\b.*\b(pro|pra|para)\b/,
  /\b(liga(r)?|telefona(r)?|chama(r)?) (pro|pra|para|o|a)\b/,
  /\b(numero|telefone|contato) d[oae]\b/,
  /\b(me leva|navega(r)?|rota|como (eu )?chego|ir ate|trajeto|caminho) (pra|para|ate|ao|a|o|no|na|em)\b/,
  /\b(toca(r)?|bota(r)?|coloca(r)?|poe|ouvir) (uma )?(musica|som|playlist|album|a musica|o album|.* no spotify)\b/,
  /\b(abre|abrir|abra|inicia(r)?) (o |a )?(app |aplicativo )?[a-z0-9]/,
  // notas e lembretes do AuGPT
  /\b(anota\w*|anote|toma nota|tome nota|faz uma nota|cria(r)? (uma )?nota|salva(r)? (uma |como |numa )?nota|guarda(r)? (que|isso|essa)|adiciona(r)? (na|a) lista)\b/,
  /\b(pendente|pendentes|pendencias?|minhas notas|meus lembretes|o que (eu )?anotei|o que (eu )?tenho (pra|para) fazer|lista de (compras|tarefas))\b/,
  /\b(todo dia|toda (segunda|terca|quarta|quinta|sexta|semana)|todo (sabado|domingo|mes)|todos os dias)\b.*\b(lembr\w*|avis\w*)\b/,
  /\b(me avis\w*|me cobr\w*)\b/,
  // controle do celular, notificações, tradução e scanner
  /\b(lanterna|flash)\b/,
  /\b(bateria|carga do celular|armazenamento|espaco (livre|no celular|sobrando)|memoria (do|no) celular|quanto de ram)\b/,
  /\b(volume|aumenta(r)? o som|abaixa(r)? o som|tira o som|silencioso|modo vibrar|so vibrar|no vibra)\b/,
  /\b(brilho)\b/,
  /\b(wi-?fi|bluetooth|dados moveis|nfc|localizacao|gps|modo aviao|nao perturbe|economia de (energia|bateria)|hotspot|roteador do celular|ancoragem)\b/,
  /\b(notificac\w+|o que (eu )?perdi|mensagens? nova|quem me mandou|o que chegou)\b/,
  /\b(traduz\w*|traducao|como (se )?(diz|fala|escreve) .* em [a-z]+|em ingles|em espanhol)\b/,
  /\b(digitaliz\w*|escane\w*|scanner|scanear|escanear)\b/,
  // memória pessoal, conversas antigas e galeria
  /(^|\b)(lembr(a|e) (que|disso|dessa|desse)|guarda (que eu|isso sobre mim|sobre mim)|memoriza\w*|nao esquece (que|disso)|esquece (que|isso|o que|aquilo|essa)|o que voce (sabe|lembra) (sobre|de) mim)\b/,
  /\b(a gente (conversou|falou)|(conversamos|falamos) sobre|que (eu )?(tinha )?(gostado|gostei)|naquela conversa|voce me (disse|falou|recomendou|indicou)|ja (te )?perguntei)\b/,
  /\b(acha|ache|procura|procure|encontra|encontre|busca|busque|cade|mostra) (a |uma |as |umas |aquela |minhas? )?fotos?\b|\bna (minha )?galeria\b/,
];

/** Regra rápida: a frase parece um pedido de ação no celular? */
export function provavel(texto) {
  const t = sem(texto).trim();
  if (!t || t.length > 300) return false;
  // perguntas de conhecimento que só citam essas palavras ("como funciona um alarme?") ficam de fora
  if (/^(como funciona|o que e|explica|por que|qual a diferenca|me explica)\b/.test(t)) return false;
  return PADROES.some((p) => p.test(t));
}

/* ------------------------------ o modelo preenche ------------------------------ */

const agoraTexto = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.toLocaleDateString('pt-BR', { weekday: 'long' })}, ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const EXTRATOR = () => `Você transforma pedidos do usuário em AÇÕES no celular. Agora é ${agoraTexto()} (horário local).
Responda SOMENTE com JSON, um destes formatos:
{"acao":"alarme","hora":6,"minuto":30,"rotulo":"texto curto ou vazio","dias":[]}            (dias: 1=domingo … 7=sábado, vazio = só uma vez)
{"acao":"timer","segundos":600,"rotulo":""}
{"acao":"evento","titulo":"...","data":"AAAA-MM-DD","hora":"HH:MM ou vazio se o dia todo","duracao_min":60,"local":""}
{"acao":"lembrete","texto":"do que lembrar, curto","data":"AAAA-MM-DD","hora":"HH:MM","repetir":"nao, diario, semanal, mensal ou anual","categoria":"..."}
{"acao":"nota","texto":"o que anotar, bem escrito e completo","categoria":"..."}
{"acao":"pendencias"}   (o usuário quer ver o que tem pendente, suas notas, lembretes ou listas)
{"acao":"buscar_nota","busca":"o assunto procurado nas notas"}   ("o que eu anotei sobre X?")
{"acao":"mensagem","para":"nome do contato como o usuário falou","texto":"a mensagem, escrita como o usuário mandaria","app":"whatsapp ou sms"}
{"acao":"ligar","para":"nome ou número"}
{"acao":"contato","nome":"nome procurado"}
{"acao":"agenda","de":"AAAA-MM-DD","ate":"AAAA-MM-DD"}
{"acao":"navegar","destino":"endereço ou lugar","app":"maps ou waze","modo":"carro, a pe ou bicicleta"}
{"acao":"musica","busca":"o que tocar","app":"spotify, youtube ou vazio"}
{"acao":"abrir","app":"nome do app"}
{"acao":"lanterna","ligar":true}   (ligar false para desligar)
{"acao":"volume","nivel":"0 a 100, mais, menos, mudo ou som","canal":"midia, toque, alarme ou notificacao"}
{"acao":"brilho","nivel":"0 a 100, mais, menos ou auto"}
{"acao":"modo_som","modo":"silencioso, vibrar ou normal"}
{"acao":"painel","qual":"wifi, bluetooth, internet, dados, nfc, localizacao, modo_aviao, nao_perturbe, economia, tela, som, armazenamento ou hotspot"}   (abrir/ligar/desligar essas coisas)
{"acao":"estado_celular"}   (bateria, carga, espaço livre, memória do celular)
{"acao":"notificacoes","horas":24}   (resumir notificações, "o que eu perdi", mensagens novas)
{"acao":"traduzir","texto":"o texto exato a traduzir","para":"idioma de destino em português"}
{"acao":"digitalizar"}   (escanear/digitalizar um documento com a câmera)
{"acao":"memorizar","texto":"o fato sobre o usuário, curto, sem 'o usuário' (ex.: 'Tem um Galaxy S26 Ultra', 'Prefere respostas curtas', 'Mora em Iconha-ES')"}
{"acao":"esquecer","busca":"o que esquecer"}
{"acao":"memoria"}   (o que você sabe / lembra sobre mim)
{"acao":"buscar_conversas","busca":"o assunto procurado nas conversas antigas"}   ("o que a gente conversou sobre…", "qual era aquele … que eu tinha gostado?")
{"acao":"buscar_foto","busca":"o que aparece na foto procurada"}   (procurar foto na galeria do celular)
{"acao":"nenhuma"}   (quando NÃO é um pedido para fazer algo no celular)
Regras: datas relativas ("amanhã", "sexta", "daqui 2 horas") viram datas e horas reais a partir de agora.
"Me lembra de X às 18h" e "me avisa…" são lembrete; "todo dia 5" é mensal no dia 5; sem hora dita, use 09:00.
"Anota que…", "guarda que…", "adiciona na lista…" são nota.
"Lembra que eu…" / "guarda que eu…" sem dia e hora para avisar é memorizar (um fato sobre o usuário); com dia/hora para avisar é lembrete.
categoria: uma de Tarefas, Compras, Trabalho, Estudos, Casa, Ideias, Saúde, Finanças, Pessoal, Outros. Mensagem: escreva o texto em primeira pessoa, como o usuário mandaria, sem inventar nada.
App padrão de mensagem: whatsapp.`;

function lerJson(t) {
  const m = String(t).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

/** Pede ao modelo os campos da ação. Devolve null se não for ação. */
export async function extrair(texto, historico = []) {
  const contexto = historico.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-2).map((m) => ({ role: m.role, content: String(m.content).slice(0, 300) }));
  const r = await conversar([{ role: 'system', content: EXTRATOR() }, ...contexto, { role: 'user', content: texto }], { maxTokens: 320, temperatura: 0.1 });
  const j = lerJson(r.texto);
  if (!j || !j.acao || j.acao === 'nenhuma') return null;
  return j;
}

/* ------------------------------ preparar (contatos, apps, datas) ------------------------------ */

const dataHora = (data, hora) => {
  const [a, m, d] = String(data || '').split('-').map(Number);
  const [h, mi] = String(hora || '').split(':').map(Number);
  const x = new Date();
  if (a && m && d) x.setFullYear(a, m - 1, d);
  if (Number.isFinite(h)) x.setHours(h, Number.isFinite(mi) ? mi : 0, 0, 0);
  return x;
};
const fmtData = (d) => d.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtHora = (d) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export async function permissoes() {
  if (!nativo) return { agenda: true, contatos: true };
  return Celular.permissoes().catch(() => ({ agenda: false, contatos: false }));
}
export async function pedir(qual) {
  if (!nativo) return true;
  const r = await Celular.pedirPermissao({ qual }).catch(() => ({}));
  return !!r[qual];
}

export async function buscarContatos(nome) {
  if (!nativo) return [{ nome: `${nome} (demo)`, numeros: [{ numero: '+55 27 99999-0000', tipo: 'celular' }] }];
  if (!(await permissoes()).contatos && !(await pedir('contatos'))) throw new Error('Sem permissão para ler os contatos. Libere em Ajustes → Integrações.');
  const r = await Celular.contatos({ nome });
  return Array.from(r.contatos || []);
}

let appsCache = null;
async function acharApp(nome) {
  if (!nativo) return { nome, pacote: 'demo' };
  if (!appsCache) appsCache = Array.from((await Celular.apps()).apps || []);
  const n = sem(nome).replace(/\b(app|aplicativo|o|a)\b/g, '').trim();
  return appsCache.find((a) => sem(a.nome) === n) || appsCache.find((a) => sem(a.nome).startsWith(n)) || appsCache.find((a) => sem(a.nome).includes(n)) || null;
}

/** Número com DDI para o WhatsApp (Brasil por padrão). */
function paraWhatsapp(numero) {
  let d = String(numero || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length >= 10 && d.length <= 11) d = `55${d.replace(/^0/, '')}`;
  return d;
}

/**
 * Completa a ação com o que o celular sabe (número do contato, pacote do app) e monta o cartão.
 * Devolve { tipo, titulo, linhas, nativo: {...parâmetros para executar}, escolhas?, aviso? } ou { leitura: ... }.
 */
export async function preparar(j) {
  const a = j.acao;
  if (a === 'alarme') {
    const h = Math.max(0, Math.min(23, Number(j.hora) || 0));
    const m = Math.max(0, Math.min(59, Number(j.minuto) || 0));
    const dias = Array.isArray(j.dias) ? j.dias.filter((x) => x >= 1 && x <= 7) : [];
    const nomesDias = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    return {
      tipo: 'alarme', icone: 'alarme', titulo: `Alarme às ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      linhas: [j.rotulo ? `“${j.rotulo}”` : '', dias.length ? `Repete: ${dias.map((x) => nomesDias[x - 1]).join(', ')}` : 'Só uma vez'].filter(Boolean),
      nativo: { tipo: 'alarme', hora: h, minuto: m, rotulo: j.rotulo || '', dias },
    };
  }
  if (a === 'timer') {
    const s = Math.max(1, Math.round(Number(j.segundos) || 60));
    const txt = s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`;
    return { tipo: 'timer', icone: 'timer', titulo: `Timer de ${txt}`, linhas: [j.rotulo ? `“${j.rotulo}”` : ''].filter(Boolean), nativo: { tipo: 'timer', segundos: s, rotulo: j.rotulo || '' } };
  }
  if (a === 'lembrete' || a === 'nota') {
    const lembrete = a === 'lembrete';
    const texto = String(j.texto || j.titulo || '').trim();
    if (!texto) return null;
    const repetir = notas.REPETIR[j.repetir] ? j.repetir : 'nao';
    const quando = lembrete ? dataHora(j.data, j.hora || '09:00') : null;
    if (quando && repetir === 'nao' && quando.getTime() < Date.now() - 60e3) quando.setDate(quando.getDate() + 1);
    return {
      tipo: lembrete ? 'lembrete' : 'nota', icone: lembrete ? 'alarme' : 'nota', auto: true,
      titulo: lembrete ? `Lembrete: ${notas.tituloDe(texto)}` : 'Nota salva',
      linhas: [lembrete ? `⏰ ${notas.quandoTexto(quando.getTime(), repetir)}` : `“${texto}”`, j.categoria ? `Categoria: ${j.categoria}` : ''].filter(Boolean),
      nativo: { tipo: lembrete ? 'lembrete' : 'nota', texto, categoria: j.categoria || (lembrete ? 'Tarefas' : 'Outros'), ...(lembrete ? { lembrete: { quando: quando.getTime(), repetir } } : {}) },
    };
  }
  if (a === 'pendencias') return { leitura: 'pendencias' };
  if (['lanterna', 'volume', 'brilho', 'modo_som', 'painel'].includes(a)) {
    const nomesPainel = { wifi: 'Wi‑Fi', bluetooth: 'Bluetooth', internet: 'Internet', dados: 'Dados móveis', nfc: 'NFC', localizacao: 'Localização', modo_aviao: 'Modo avião', nao_perturbe: 'Não perturbe', economia: 'Economia de energia', tela: 'Tela', som: 'Sons', armazenamento: 'Armazenamento', hotspot: 'Roteador Wi‑Fi' };
    const nivel = String(j.nivel ?? '').trim();
    const params = a === 'lanterna' ? { tipo: 'lanterna', ligar: j.ligar !== false }
      : a === 'volume' ? { tipo: 'volume', nivel, canal: j.canal || 'midia' }
        : a === 'brilho' ? { tipo: 'brilho', nivel }
          : a === 'modo_som' ? { tipo: 'som', modo: j.modo || 'normal' }
            : { tipo: 'painel', qual: j.qual || '' };
    const titulo = a === 'lanterna' ? (params.ligar ? 'Lanterna ligada' : 'Lanterna desligada')
      : a === 'volume' ? `Volume ${params.canal === 'midia' ? 'de mídia' : `do ${params.canal}`}: ${/^\d+$/.test(nivel) ? `${nivel}%` : nivel || 'ajustado'}`
        : a === 'brilho' ? `Brilho: ${/^\d+$/.test(nivel) ? `${nivel}%` : nivel === 'auto' ? 'automático' : nivel}`
          : a === 'modo_som' ? `Modo ${params.modo}`
            : `Abrindo ${nomesPainel[params.qual] || 'as configurações'}`;
    const linhas = a === 'painel' ? ['O Android não deixa apps ligarem e desligarem isso sozinhos: abri o painel para você tocar.'] : [];
    return { tipo: 'controle', icone: a === 'lanterna' ? 'lanterna' : a === 'painel' ? 'ajustes' : 'som', titulo, linhas, auto: true, nativo: { tipo: 'controle', controle: params } };
  }
  if (a === 'estado_celular') return { leitura: 'estado' };
  if (a === 'memorizar') return String(j.texto || '').trim() ? { leitura: 'memorizar', texto: String(j.texto).trim() } : null;
  if (a === 'esquecer') return { leitura: 'esquecer', busca: String(j.busca || '') };
  if (a === 'memoria') return { leitura: 'memoria' };
  if (a === 'buscar_conversas') return { leitura: 'conversas', busca: String(j.busca || '') };
  if (a === 'buscar_foto') return { leitura: 'foto', busca: String(j.busca || '') };
  if (a === 'notificacoes') return { leitura: 'notificacoes', horas: Math.max(1, Math.min(48, Number(j.horas) || 24)) };
  if (a === 'traduzir') return { leitura: 'traduzir', texto: String(j.texto || ''), para: ferramentas.codigoIdioma(j.para || 'português') };
  if (a === 'digitalizar') return { leitura: 'digitalizar' };
  if (a === 'buscar_nota') return { leitura: 'buscar_nota', busca: j.busca || '' };
  if (a === 'evento') {
    const lembrete = false;
    const temHora = !!String(j.hora || '').match(/\d/);
    const ini = dataHora(j.data, j.hora);
    const fim = new Date(ini.getTime() + (Number(j.duracao_min) || (lembrete ? 15 : 60)) * 60e3);
    const titulo = lembrete ? `Lembrete: ${j.texto || j.titulo || ''}` : j.titulo || 'Compromisso';
    return {
      tipo: 'evento', icone: 'agenda', titulo,
      linhas: [`${fmtData(ini)}${temHora ? ` · ${fmtHora(ini)}` : ' · dia todo'}`, j.local ? `Local: ${j.local}` : '', 'Abre a agenda já preenchida para você salvar'].filter(Boolean),
      nativo: { tipo: 'evento', titulo, inicio: ini.getTime(), fim: fim.getTime(), diaInteiro: !temHora, local: j.local || '' },
    };
  }
  if (a === 'mensagem' || a === 'ligar') {
    const para = String(j.para || '').trim();
    const ehNumero = /\d{6,}/.test(para.replace(/\D/g, ''));
    let escolhas = [];
    let aviso = '';
    if (ehNumero) escolhas = [{ nome: para, numero: para }];
    else if (para) {
      try {
        const cs = await buscarContatos(para);
        escolhas = cs.flatMap((c) => c.numeros.map((n) => ({ nome: c.nome, numero: n.numero, tipo: n.tipo })));
      } catch (e) {
        aviso = e.message;
      }
      if (!escolhas.length && !aviso) aviso = `Não achei “${para}” nos contatos.`;
    }
    const app = j.app === 'sms' ? 'sms' : 'whatsapp';
    if (a === 'ligar') {
      return { tipo: 'ligar', icone: 'telefone', titulo: `Ligar para ${escolhas[0]?.nome || para}`, linhas: ['Abre o discador com o número; você aperta ligar'], escolhas, aviso, nativo: { tipo: 'ligar', numero: escolhas[0]?.numero || '' } };
    }
    return {
      tipo: 'mensagem', icone: 'mensagem', titulo: `${app === 'sms' ? 'SMS' : 'WhatsApp'} para ${escolhas[0]?.nome || para || 'um contato'}`,
      linhas: [`“${j.texto || ''}”`, `Abre o ${app === 'sms' ? 'app de mensagens' : 'WhatsApp'} com o texto; você revisa e envia`],
      editavel: j.texto || '', escolhas, aviso,
      nativo: { tipo: app, numero: app === 'whatsapp' ? paraWhatsapp(escolhas[0]?.numero) : escolhas[0]?.numero || '', texto: j.texto || '' },
    };
  }
  if (a === 'navegar') {
    const app = j.app === 'waze' ? 'waze' : 'maps';
    return { tipo: 'navegar', icone: 'mapa', titulo: `Ir para ${j.destino}`, linhas: [`${app === 'waze' ? 'Waze' : 'Google Maps'} · ${j.modo || 'carro'}`], nativo: { tipo: 'navegar', destino: j.destino || '', app, modo: sem(j.modo || 'carro') } };
  }
  if (a === 'musica') {
    return { tipo: 'musica', icone: 'musica', titulo: `Tocar “${j.busca}”`, linhas: [j.app ? `No ${j.app}` : 'No app de música padrão'], nativo: { tipo: 'musica', busca: j.busca || '', app: sem(j.app || '') } };
  }
  if (a === 'abrir') {
    const app = await acharApp(j.app || '');
    if (!app) return { tipo: 'abrir', icone: 'app', titulo: `Abrir ${j.app}`, linhas: [], aviso: `Não achei o app “${j.app}” neste celular.`, nativo: null };
    return { tipo: 'abrir', icone: 'app', titulo: `Abrir ${app.nome}`, linhas: [], nativo: { tipo: 'abrir', pacote: app.pacote } };
  }
  if (a === 'agenda') return { leitura: 'agenda', de: dataHora(j.de, '00:00'), ate: dataHora(j.ate || j.de, '23:59') };
  if (a === 'contato') return { leitura: 'contato', nome: j.nome || '' };
  return null;
}

/* ------------------------------ executar e ler ------------------------------ */

export async function executar(nativoParams) {
  if (!nativoParams) throw new Error('Nada para fazer.');
  // notas e lembretes são do próprio AuGPT (não abrem outro app)
  if (nativoParams.tipo === 'controle') {
    const r = await ferramentas.controlar(nativoParams.controle);
    if (r && r.ok === false && r.permissao) {
      const e = new Error(r.permissao === 'brilho' ? 'Para mudar o brilho, libere “Alterar configurações do sistema” para o AuGPT.' : 'Para mudar o modo de som, libere o acesso ao “Não perturbe” para o AuGPT.');
      e.permissao = r.permissao;
      throw e;
    }
    return { ok: true, ...r };
  }
  if (nativoParams.tipo === 'nota' || nativoParams.tipo === 'lembrete') {
    const n = await notas.salvar({ texto: nativoParams.texto, categoria: nativoParams.categoria, lembrete: nativoParams.lembrete || null, origem: 'chat' });
    return { ok: true, nota: n.id };
  }
  if (!nativo) return { ok: true, demo: true };
  const r = await Celular.executar(nativoParams);
  if (!r.ok) throw new Error('Nenhum app deste celular conseguiu fazer isso.');
  return r;
}

export async function lerAgenda(de, ate) {
  if (!nativo) return [{ titulo: 'Reunião (demo)', inicio: de.getTime() + 9 * 3600e3, fim: de.getTime() + 10 * 3600e3, diaInteiro: false, local: '' }];
  if (!(await permissoes()).agenda && !(await pedir('agenda'))) throw new Error('Sem permissão para ler a agenda. Libere em Ajustes → Integrações.');
  const r = await Celular.agenda({ de: de.getTime(), ate: ate.getTime() });
  return Array.from(r.eventos || []);
}

/** Texto dos eventos para o modelo responder. */
export function eventosComoTexto(eventos) {
  if (!eventos.length) return '(nenhum compromisso nesse período)';
  return eventos.map((e) => {
    const i = new Date(e.inicio);
    return `- ${fmtData(i)}${e.diaInteiro ? ' (dia todo)' : ` ${fmtHora(i)}–${fmtHora(new Date(e.fim))}`}: ${e.titulo}${e.local ? ` · ${e.local}` : ''}`;
  }).join('\n');
}
