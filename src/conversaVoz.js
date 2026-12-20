/**
 * Peças do modo conversa por voz que não dependem da tela: falar em fluxo (frase por frase enquanto o
 * modelo escreve), sons de aviso e entender "sim / não / o segundo" numa confirmação falada.
 */
import { cfg } from './estado.js';
import { falar } from './voz.js';
import * as acoes from './acoes.js';

/**
 * Fala em fluxo: recebe o texto conforme o modelo escreve e vai falando frase por frase, sem esperar o fim.
 * aoComecar: chamado quando a 1ª frase começa.
 */
/** aoComecar: chamado quando a 1ª frase começa a tocar; dizer: troca o falar (testes). */
export function criarFalaContinua(aoComecar, dizer = (frase) => falar(frase, { velocidade: cfg.velocidadeVoz })) {
  let ultimo = '';
  let cortado = 0; // até onde já foi para a fila
  const fila = [];
  let tocando = false;
  let cancelado = false;
  let comecou = false;
  let fimTocar = null;
  const tocar = async () => {
    if (tocando) return;
    tocando = true;
    while (fila.length && !cancelado) {
      const frase = fila.shift();
      if (!comecou) { comecou = true; aoComecar?.(); }
      await dizer(frase).catch(() => {});
    }
    tocando = false;
    fimTocar?.();
  };
  // fim de frase: ".", "!", "?", "…" seguidos de espaço (não "1." de lista nem "R$ 2.500")
  const FIM = /[.!?…](?=["”)]?\s+["“(]?[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9])|\n\s*\n/g;
  return {
    get comecou() { return comecou; },
    alimentar(t) {
      if (cancelado) return;
      ultimo = t;
      FIM.lastIndex = cortado;
      let fim = -1;
      let m;
      while ((m = FIM.exec(t))) fim = m.index + m[0].length;
      // a 1ª frase sai assim que fica pronta; as outras em blocos de pelo menos ~80 letras (menos pausas)
      if (fim > cortado && (fim - cortado >= (comecou || fila.length ? 80 : 12))) {
        fila.push(t.slice(cortado, fim));
        cortado = fim;
        tocar();
      }
    },
    async terminar(final) {
      if (cancelado) return;
      // o texto final pode vir arrumado (sem preâmbulo, com links): se mudou o começo, fala só o que falta do último fluxo
      const base = ultimo && final.startsWith(ultimo.slice(0, Math.min(cortado, 40))) ? final : ultimo || final;
      const resto = (ultimo ? (cortado ? base.slice(cortado) : base) : final).trim();
      if (resto) fila.push(resto);
      tocar();
      if (tocando || fila.length) await new Promise((ok) => { fimTocar = ok; });
    },
    cancelar() { cancelado = true; fila.length = 0; fimTocar?.(); },
  };
}

/** Sons curtos do modo voz (sem precisar olhar a tela): ouvindo = sobe, pensando = um toque suave. */
let audioCtx = null;
export function som(tipo) {
  if (cfg.sonsVoz === false) return;
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const notas = { ouvindo: [660, 880], pensando: [523], erro: [440, 330] }[tipo] || [];
    let t = audioCtx.currentTime + 0.01;
    for (const f of notas) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      o.connect(g).connect(audioCtx.destination);
      o.start(t);
      o.stop(t + 0.14);
      t += 0.09;
    }
  } catch { /* sem áudio */ }
}

export const ORDINAIS = ['primeiro', 'segundo', 'terceiro', 'quarto', 'quinto', 'sexto'];
/** "sim" / "nao" / índice da opção, a partir do que foi falado; null se não deu para entender. */
export function entenderResposta(fala, opcoes) {
  const t = fala.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[.,!?]/g, ' ').trim();
  if (!t) return null;
  if (/\b(nao|cancela\w*|deixa|esquece|para|negativo|nem)\b/.test(t)) return 'nao';
  if (opcoes) {
    const ord = [/\b(primeir[oa]|um|uma|1)\b/, /\b(segund[oa]|dois|duas|2)\b/, /\b(terceir[oa]|tres|3)\b/, /\b(quart[oa]|quatro|4)\b/, /\b(quint[oa]|cinco|5)\b/, /\b(sext[oa]|seis|6)\b/];
    for (let i = 0; i < Math.min(opcoes, ord.length); i++) if (ord[i].test(t)) return String(i);
  }
  if (/\b(sim|pode|confirm\w*|isso|manda|envia|faz|faca|ok|okay|beleza|claro|certeza|positivo|vai|bora|liga|quero|exato)\b/.test(t)) return opcoes ? '0' : 'sim';
  return null;
}

/** Pedido que mexe no celular ou em dados pessoais (com a tela bloqueada, pede para desbloquear antes). */
export function pedidoPessoal(fala) {
  const t = fala.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return acoes.provavel(fala) || /\b(minhas?|meus?|nota|notas|lembrete|lembretes|agenda|compromisso|mensage\w*|whatsapp|conversa\w*|memoria|foto\w*|galeria|notifica\w*|contato\w*|ligar|liga para|manda|envia)\b/.test(t);
}


/** Tira o "Hey Jarvis" que o ditado às vezes pega no começo ("ei jarvis", "rei jarvis", "hey, jarvis,"…). */
export function semPalavraDeAtivacao(t) {
  return String(t || '')
    .replace(/^\s*((hey|hei|ei|rei|e[iy]?|oi|ok|o)[\s,]+)?(jarvis|j[aá]rvis|jarves|jarbas|djarvis)\b[\s,.!?:-]*/i, '')
    .trim();
}

/** Resposta longa no modo voz: fala as 2 primeiras frases e avisa que o resto está escrito. */
export function comecoFalado(texto, frases = 2) {
  const limpo = String(texto || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+[^\n]*$/gm, ' ') // títulos não se falam
    .replace(/\s*\[(\d+)\]/g, '')
    .replace(/[*_`>]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  const partes = limpo.match(/[^.!?]+[.!?]+/g) || [limpo];
  if (partes.length <= frases) return limpo;
  return `${partes.slice(0, frases).map((x) => x.trim()).join(' ')} O resto deixei escrito no chat.`;
}
