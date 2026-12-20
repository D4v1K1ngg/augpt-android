/**
 * Voz: ditado com o reconhecedor do Android e leitura das respostas com o TTS do sistema.
 * (No navegador, cai na Web Speech API só para testar a interface.)
 */
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { nativo } from './motor.js';
import { cfg } from './estado.js';
import * as supertonic from './supertonic.js';
import { Nativo } from './nativo.js';

/* ------------------------------ ditado ------------------------------ */

let ouvindo = false;
export const estaOuvindo = () => ouvindo;

/**
 * Começa a ouvir. aoParcial(texto) a cada pedaço reconhecido; aoFim(texto) quando o Android
 * percebe o silêncio (ou quando pararDeOuvir() é chamado).
 */
export async function ouvir({ aoParcial, aoFim, aoErro }) {
  if (!nativo) {
    aoErro?.(new Error('O ditado funciona no app instalado no celular.'));
    return;
  }
  const { available } = await SpeechRecognition.available();
  if (!available) throw new Error('Reconhecimento de voz indisponível. Instale/ative o app Google (Serviços de fala).');
  let perm = await SpeechRecognition.checkPermissions();
  if (perm.speechRecognition !== 'granted') perm = await SpeechRecognition.requestPermissions();
  if (perm.speechRecognition !== 'granted') throw new Error('Permissão do microfone negada.');

  await SpeechRecognition.removeAllListeners();
  let ultimo = '';
  let terminou = false;
  const fim = () => {
    if (terminou) return;
    terminou = true;
    ouvindo = false;
    aoFim?.(ultimo);
  };
  await SpeechRecognition.addListener('partialResults', (d) => {
    const t = d?.matches?.[0];
    if (t) { ultimo = t; aoParcial?.(t); }
  });
  await SpeechRecognition.addListener('listeningState', (d) => {
    if (d?.status === 'stopped') fim();
  });
  ouvindo = true;
  try {
    const r = await SpeechRecognition.start({ language: 'pt-BR', partialResults: true, popup: false, maxResults: 1 });
    if (r?.matches?.[0]) ultimo = r.matches[0];
  } catch (e) {
    ouvindo = false;
    // "No match" quando ninguém fala: não é erro de verdade
    if (!/match|speech/i.test(String(e?.message))) aoErro?.(e);
    fim();
  }
}

/**
 * Uma frase do modo voz pelo ditado nativo (espera pausas, emenda quando a pessoa continua).
 * aoPronto(): o microfone abriu de verdade (hora do bip). → { texto, motivo, falou, diag }
 */
let fraseAtual = null;
export async function ouvirFrase({ aoPronto, aoParcial, silencioMs = 1800, continuarMs = 1400, maxMs = 30000, esperaMs = 7000, reconhecedor = 'auto' } = {}) {
  if (!nativo) throw new Error('O ditado funciona no app instalado no celular.');
  if (!(await pedirMicrofone())) throw new Error('Permissão do microfone negada.');
  await pararFrase();
  return new Promise((resolve, reject) => {
    const ouvintes = [];
    const soltar = () => ouvintes.forEach((h) => h.then((x) => x.remove()).catch(() => {}));
    const fim = (d) => { if (fraseAtual !== eu) return; fraseAtual = null; ouvindo = false; soltar(); resolve(d); };
    const eu = { fim };
    fraseAtual = eu;
    ouvintes.push(Nativo.addListener('ditadoPronto', () => { if (fraseAtual === eu) aoPronto?.(); }));
    ouvintes.push(Nativo.addListener('ditadoParcial', (d) => { if (fraseAtual === eu && d?.texto) aoParcial?.(d.texto); }));
    ouvintes.push(Nativo.addListener('ditadoFim', (d) => fim({ texto: d?.texto || '', motivo: d?.motivo || '', falou: !!d?.falou, diag: d?.diag || [] })));
    ouvindo = true;
    Nativo.ditadoIniciar({ silencioMs, continuarMs, maxMs, esperaMs, reconhecedor }).catch((e) => { fraseAtual = null; ouvindo = false; soltar(); reject(e); });
  });
}

/** Encerra a frase em andamento (entrega o que já ouviu). */
export async function pararFrase(motivo = 'parado') {
  if (!fraseAtual) return;
  const f = fraseAtual;
  await Nativo.ditadoParar({ motivo }).catch(() => {});
  // se o nativo não responder, não deixa a promessa pendurada
  setTimeout(() => f.fim({ texto: '', motivo, falou: false, diag: [] }), 1500);
}

/** Pede a permissão do microfone (a mesma do ditado). */
export async function pedirMicrofone() {
  if (!nativo) return false;
  let perm = await SpeechRecognition.checkPermissions();
  if (perm.speechRecognition !== 'granted') perm = await SpeechRecognition.requestPermissions();
  return perm.speechRecognition === 'granted';
}

export async function pararDeOuvir() {
  // o stop() do plugin nunca resolve no Android: não dá para esperar por ele
  if (nativo) {
    const p = SpeechRecognition.stop();
    p?.catch?.(() => {});
    await Promise.race([p, new Promise((r) => setTimeout(r, 250))]).catch(() => {});
  }
  ouvindo = false;
}

/* ------------------------------ leitura em voz alta ------------------------------ */

/** Texto da resposta → texto falável (sem markdown, citações, links nem código). */
export function falavel(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' (trecho de código omitido) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[(\d+)\](?:\[(\d+)\])*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~>|]/g, '')
    .replace(/\n{2,}/g, '.\n')
    .replace(/\s+\./g, '.')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

let falando = 0; // muda a cada fala nova, para cancelar a anterior
let ultimoMotor = '';
let ultimoErroVoz = '';
export const erroVoz = () => ultimoErroVoz;
/** Qual voz falou por último: 'supertonic' ou 'android' (se o Supertonic falhou, cai na do Android). */
export const motorUsado = () => ultimoMotor;

/**
 * Fala uma resposta. Com a voz do AuGPT (Supertonic) instalada e escolhida, usa ela; senão, a voz do Android.
 * resumo: só as primeiras frases (leitura automática depois de uma pergunta falada).
 */
export async function falar(texto, { velocidade = 1.0, resumo = false } = {}) {
  const minha = ++falando;
  await calar(false);
  if (cfg.motorVoz === 'supertonic' && nativo && (await supertonic.instalada())) {
    try {
      ultimoMotor = 'supertonic';
      return await supertonic.falar(texto, { voz: cfg.vozSupertonic, velocidade, resumo });
    } catch (e) {
      console.warn('[voz] Supertonic falhou, usando a voz do Android', e);
      ultimoErroVoz = e.message || String(e);
      if (minha !== falando) return;
    }
  }
  ultimoMotor = 'android';
  const limpo = falavel(resumo ? supertonic.textoCorrido(texto, 450) : texto);
  if (!limpo) return;
  // o TTS do Android aceita até ~4000 caracteres por vez: fala em pedaços de frases
  const pedacos = [];
  let atual = '';
  for (const frase of limpo.split(/(?<=[.!?;:])\s+/)) {
    if ((atual + frase).length > 1500 && atual) { pedacos.push(atual); atual = ''; }
    atual += `${frase} `;
  }
  if (atual.trim()) pedacos.push(atual);
  for (const p of pedacos) {
    if (minha !== falando) return;
    if (nativo) await TextToSpeech.speak({ text: p, lang: 'pt-BR', rate: velocidade, pitch: 1.0, volume: 1.0 });
    else await falarNavegador(p, velocidade);
  }
}

export async function calar(cancelar = true) {
  if (cancelar) falando++;
  await supertonic.parar();
  if (nativo) await TextToSpeech.stop().catch(() => {});
  else window.speechSynthesis?.cancel();
}

function falarNavegador(texto, velocidade) {
  return new Promise((ok) => {
    if (!window.speechSynthesis) return ok();
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = 'pt-BR';
    u.rate = velocidade;
    u.onend = u.onerror = ok;
    window.speechSynthesis.speak(u);
  });
}
