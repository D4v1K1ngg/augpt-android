/**
 * Voz: ditado com o reconhecedor do Android e leitura das respostas com o TTS do sistema.
 * (No navegador, cai na Web Speech API só para testar a interface.)
 */
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { nativo } from './motor.js';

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

export async function pararDeOuvir() {
  if (nativo) await SpeechRecognition.stop().catch(() => {});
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

export async function falar(texto, { velocidade = 1.0 } = {}) {
  const minha = ++falando;
  await calar(false);
  const limpo = falavel(texto);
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
