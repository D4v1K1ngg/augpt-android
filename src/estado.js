/** Estado compartilhado do app: ajustes salvos, estado da sessão e utilidades pequenas da interface. */
import { MODELOS } from './modelos.js';

export const $ = (id) => document.getElementById(id);
export const VERSAO_WEB = '0.3.0';

const PADRAO = {
  modelo: null,
  modo: 'auto', // pesquisa: auto | sempre | nunca
  profundidade: 'normal',
  threads: 6,
  contexto: 8192,
  lerRespostas: 'voz', // nunca | voz (quando a pergunta foi falada) | sempre
  enviarAoFalar: true,
  velocidadeVoz: 1.0, // multiplica a velocidade aprovada de cada voz
  motorVoz: 'supertonic', // supertonic (a voz do AuGPT, se instalada) | android
  vozSupertonic: 'M1',
  extras: [], // modelos adicionados por URL ou importados do celular
  gpu: true, // Gemma 4 (LiteRT-LM) tenta a GPU primeiro
  embeddings: true, // usa o EmbeddingGemma na pesquisa (se baixado)
  mtp: 'auto',
  detalheImagem: 1120, // tokens por imagem no Gemma 4 (280 | 560 | 1120)
  identificar: true,
  visaoMaior: true, // fotos vão para o maior modelo de visão baixado (E4B)
  acoesCelular: true,
  bibliotecaLigada: false, // botão Biblioteca do chat // ações no celular com cartão de confirmação // usa o MobileCLIP (se baixado) para conferir o que está na foto
  ouvirAudio: true, // carrega a parte de áudio do Gemma 4
  ditado: 'android', // 'android' (Google, ao vivo) | 'gemma' (offline, depois de falar)
  visao: true, // carrega a parte de visão dos modelos que veem imagens // drafter MTP do Gemma 4: 'auto' | 'ligado' | 'desligado'
  testes: [], // histórico do teste de velocidade
  searxng: 'off', // off | termux | externo
  searxngUrl: '',
  dadosMoveis: false, // baixar modelos fora do Wi-Fi
  tamanhoTexto: 'medio', // pequeno | medio | grande
  geracao: {}, // ajustes finos por modelo (Ajustes → Geração): { id: { temperatura, topK, ... } }
  pensar: false, // botão Think
  segundoPlano: true, // continua respondendo com o app fora da tela
  vozJarvis: false, // modo voz: quem responde é o Jarvis do PC (Ajustes → Assistente do celular)
  avisarPronta: true, // notificação quando a resposta termina fora da tela
  velocidades: {}, // tokens/s medidos por modelo neste aparelho: { id: { media, n } }
};

const ler = (k, p) => { try { return JSON.parse(localStorage.getItem(k)) ?? p; } catch { return p; } };
export const cfg = { ...PADRAO, ...ler('augpt.cfg', {}) };
export const salvarCfg = () => localStorage.setItem('augpt.cfg', JSON.stringify(cfg));

export const todosModelos = () => [...MODELOS, ...cfg.extras];
export const acharModelo = (id) => todosModelos().find((m) => m.id === id) || null;

/** Valores padrão dos ajustes finos (null = o AuGPT escolhe por tarefa). */
export function geracaoPadrao(m) {
  const litert = m?.motor === 'litert';
  return { sistema: '', temperatura: null, maxTokens: 0, topK: litert ? 64 : 40, topP: litert ? 0.95 : 0.9, minP: 0.05, repeticao: litert ? 1 : 1.05, semente: 0 };
}
/** Ajustes finos do modelo: os padrões com o que o usuário mudou. */
export const geracaoDe = (m) => ({ ...geracaoPadrao(m), ...(cfg.geracao?.[m?.id] || {}) });
export const modeloAtual = () => acharModelo(cfg.modelo);

/** Estado da sessão (não salvo). */
export const estado = { gerando: false, carregando: false, perguntouFalando: false, searxng: 'off' };

/** Avisos simples entre módulos: ouvir('modelo', fn) / avisar('modelo'). */
const ouvintes = {};
export const ouvir = (nome, fn) => { (ouvintes[nome] ||= new Set()).add(fn); return () => ouvintes[nome].delete(fn); };
// percorre uma CÓPIA: um ouvinte que se registra de novo durante o aviso (ex.: uma página que se redesenha)
// entraria no mesmo forEach e o laço nunca terminaria — era o que travava o botão de atualizar
export const avisar = (nome, dados) => [...(ouvintes[nome] || [])].forEach((fn) => { try { fn(dados); } catch (e) { console.error(e); } });

/** Guarda a velocidade medida (média móvel) para mostrar no seletor de modelos. */
export function registrarVelocidade(id, porSegundo) {
  if (!id || !(porSegundo > 0) || !isFinite(porSegundo)) return;
  const v = cfg.velocidades[id] || { media: 0, n: 0 };
  v.n = Math.min(v.n + 1, 10);
  v.media += (porSegundo - v.media) / v.n;
  cfg.velocidades[id] = v;
  salvarCfg();
}

export function aviso(texto, ms = 2600) {
  const el = $('aviso');
  el.textContent = texto;
  el.classList.add('ver');
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => el.classList.remove('ver'), ms);
}

export const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round(b / 1e6)} MB`);

export const ICONES = {
  // ícones no mesmo traço (24px, linha 1.8, pontas redondas), um para cada função
  idioma: '<svg viewBox="0 0 24 24"><path d="M4 5h9M8.5 3v2M6 5c0 4 3 7 6.5 8.5M11 5c0 3.5-2.5 7-6.5 9"/><path d="m12 21 4.5-10 4.5 10M13.6 17.5h5.8"/></svg>',
  balao: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.7 7.1L4 20l1-4.4A8 8 0 1 1 21 12z"/><path d="M9 10.5h6M9 13.5h4"/></svg>',
  filme: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="m3 7 3-4h4L7 7M10 7l3-4h4l-3 4M17 7l3-4"/><path d="m10.5 11 4 2.5-4 2.5z"/></svg>',
  conversa: '<svg viewBox="0 0 24 24"><path d="M4 5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/><path d="M18 9h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1v2l-3-2h-4"/></svg>',
  digitalizar: '<svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/></svg>',
  reuniao: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.4"/><path d="M3 19c.6-3 3-5 6-5s5.4 2 6 5M15 14.4c2.6-.3 5 1.4 5.8 4.6"/></svg>',
  registro: '<svg viewBox="0 0 24 24"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>',
  sol: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  relogio: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  play: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/></svg>',
  lapis: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
  clipe: '<svg viewBox="0 0 24 24"><path d="M21 11.5 12.6 20a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.6 7.5"/></svg>',
  imagem: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>',
  arquivo: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>',
  ajustes: '<svg viewBox="0 0 24 24"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  sino: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  faisca: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/></svg>',
  lampada: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg>',
  compartilhar: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/></svg>',
  colar: '<svg viewBox="0 0 24 24"><rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6"/></svg>',
  app: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
  livro: '<svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/></svg>',
  onda: '<svg viewBox="0 0 24 24"><path d="M3 12h2M7 8v8M11 5v14M15 8v8M19 11v2"/></svg>',
  raio: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  falar: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  copiar: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  refazer: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/></svg>',
  seta: '<svg class="seta" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  direita: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  voltar: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  fechar: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  lixo: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  chip: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/></svg>',
  modelos: '<svg viewBox="0 0 24 24"><path d="M12 3 3 8l9 5 9-5z"/><path d="m3 13 9 5 9-5"/></svg>',
  lupa: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  pincel: '<svg viewBox="0 0 24 24"><path d="M14 4l6 6-8 8H6v-6z"/><path d="M4 20l2-2"/></svg>',
  engrenagem: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  baixar: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  pasta: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
};
