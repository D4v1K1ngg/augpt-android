/**
 * Jarvis do PC pela rede de casa: o celular manda o texto da fala e recebe as frases com a voz do Jarvis.
 * Tudo cifrado com AES-256-GCM, com a chave do código QR (o outro lado é jarvis/src/celular.js).
 *   pedido:   iv(12) | cifrado+tag                          AAD "pedido"
 *   resposta: [tamanho u32][iv | cifrado+tag] …   1º byte: 0 = JSON, 1 = PCM 16 bits   AAD "<número>:<posição>"
 * A rede fica no plugin nativo (Jarvis.kt): a WebView não deixa uma página https falar http com o PC.
 */
import { registerPlugin } from '@capacitor/core';

export const Ponte = registerPlugin('AuGPTJarvis');
const GUARDADO = 'augpt.jarvis'; // fora do cfg, que vai para relatórios

/** O código do QR → { ip, porta, nome, chave }, ou null. Só aceita endereço de rede local. */
export function lerConvite(texto) {
  const m = /^jarvis:((?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}):(\d{2,5}):([\w-]*):([A-Z2-7]{32})$/.exec(String(texto || '').trim());
  return m && Number(m[2]) < 65536 ? { ip: m[1], porta: Number(m[2]), nome: m[3], chave: m[4] } : null;
}

export function pareado() { try { return JSON.parse(localStorage.getItem(GUARDADO)); } catch { return null; } }
export function parear(texto) {
  const c = lerConvite(texto);
  if (!c) throw new Error('Esse não é o código do Jarvis. No PC: Configurações, Celular, Mostrar o código.');
  localStorage.setItem(GUARDADO, JSON.stringify(c));
  return c;
}
export const esquecer = () => localStorage.removeItem(GUARDADO);

/* ------------------------------ cifra ------------------------------ */

const bytes = (t) => new TextEncoder().encode(t);
const paraB64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const deB64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

async function chaveAes(codigo) {
  const h = await crypto.subtle.digest('SHA-256', bytes(`jarvis-celular:${codigo}`));
  return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function selar(chave, dados, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(aad) }, chave, dados));
  const r = new Uint8Array(12 + c.length);
  r.set(iv); r.set(c, 12);
  return r;
}
const abrir = async (chave, p, aad) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: p.subarray(0, 12), additionalData: bytes(aad) }, chave, p.subarray(12)));

/* ------------------------------ som ------------------------------ */

let ctx = null;
/** Toca os pedaços de PCM um atrás do outro, sem emenda. */
export function criarTocador() {
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume?.();
  const fontes = new Set();
  let ate = 0;
  let livre = null;
  const conferir = () => { if (!fontes.size) { livre?.(); livre = null; } };
  return {
    tocar(pcm, taxa) {
      const n = pcm.length >> 1;
      if (!n) return;
      const v = new DataView(pcm.buffer, pcm.byteOffset, n * 2);
      const b = ctx.createBuffer(1, n, taxa);
      const c = b.getChannelData(0);
      for (let i = 0; i < n; i++) c[i] = v.getInt16(i * 2, true) / 32768;
      const f = ctx.createBufferSource();
      f.buffer = b;
      f.connect(ctx.destination);
      f.onended = () => { fontes.delete(f); conferir(); };
      fontes.add(f);
      ate = Math.max(ate, ctx.currentTime + 0.05);
      f.start(ate);
      ate += b.duration;
    },
    /** Espera acabar o que já entrou. */
    fim: () => (fontes.size ? new Promise((r) => { livre = r; }) : Promise.resolve()),
    parar() { for (const f of fontes) { f.onended = null; try { f.stop(); } catch { /* já parou */ } } fontes.clear(); conferir(); },
  };
}

/* ------------------------------ rede ------------------------------ */

let pedidos = 0;
/** Pede ao plugin nativo e entrega os bytes conforme chegam. → { status } (0 = o PC não atendeu). */
async function pelaRede({ hosts, porta, corpo }, aoDados, aoIniciar) {
  const id = `j${Date.now()}-${++pedidos}`;
  aoIniciar(() => Ponte.parar({ id }).catch(() => {}));
  const ouvinte = await Ponte.addListener('dados', (d) => { if (d.id === id) aoDados(deB64(d.b64)); });
  try { return await Ponte.pedir({ id, hosts, porta, corpo: paraB64(corpo) }); } finally { ouvinte.remove(); }
}

/**
 * Uma pergunta ao Jarvis. Devolve { cancelar(), fim }, e fim resolve em:
 *   'ok' | 'cancelado' | 'sem-pc' (não atendeu) | 'recusado' (código trocado) | 'cortou' (caiu no meio) | 'erro'
 * aoComecar(): começou a falar; aoFala(frase); aoMostrar({ imagens | mensagens }); ler(frase): voz do celular,
 * usada quando o PC está sem voz; tipo 'oi' só testa a ligação.
 */
export function perguntar(texto, { tipo = 'falar', aoComecar, aoFala, aoMostrar, aoErro, ler, rede = pelaRede, tocador = tipo === 'oi' ? null : criarTocador(), par = pareado() } = {}) {
  let cancelado = false;
  let soltar = () => {};
  let largar;
  const largado = new Promise((r) => { largar = r; });
  const cancelar = () => { if (cancelado) return; cancelado = true; soltar(); tocador?.parar(); largar('cancelado'); };

  const conversar = async () => {
    if (!par) return 'sem-pc';
    const chave = await chaveAes(par.chave);
    const n = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const corpo = await selar(chave, bytes(JSON.stringify({ q: Date.now(), n, tipo, texto })), 'pedido');
    let sobra = new Uint8Array(0);
    let posicao = 0;
    let taxa = 0;
    let resultado = 'cortou'; // só o "fim" cifrado prova que veio tudo
    let falhou = false;
    let fila = Promise.resolve();
    const receber = async (p) => {
      const claro = await abrir(chave, p, `${n}:${posicao++}`);
      if (cancelado) return;
      if (claro[0] === 1) { tocador?.tocar(claro.subarray(1), taxa); return; }
      const o = JSON.parse(new TextDecoder().decode(claro.subarray(1)));
      if (o.tipo === 'fim') { if (resultado === 'cortou') resultado = 'ok'; }
      else if (o.tipo === 'erro') { resultado = 'erro'; aoErro?.(o.texto); }
      else if (o.tipo === 'mostrar') aoMostrar?.(o);
      else if (o.tipo === 'fala') {
        aoComecar?.(); aoComecar = null;
        aoFala?.(o.frase);
        taxa = o.taxa || 0;
        if (!taxa && ler) { await tocador?.fim(); if (!cancelado) await ler(o.frase); }
      }
    };
    const { status } = await rede({ hosts: [par.ip, ...(par.nome ? [`${par.nome}.local`] : [])], porta: par.porta, corpo }, (d) => {
      const junto = new Uint8Array(sobra.length + d.length);
      junto.set(sobra); junto.set(d, sobra.length);
      sobra = junto;
      while (sobra.length >= 4) {
        const t = new DataView(sobra.buffer, sobra.byteOffset, 4).getUint32(0);
        if (t > 2e7) { falhou = true; soltar(); return; }
        if (sobra.length < 4 + t) break;
        const p = sobra.slice(4, 4 + t);
        sobra = sobra.slice(4 + t);
        fila = fila.then(() => (falhou || cancelado ? null : receber(p))).catch(() => { falhou = true; soltar(); }); // parte adulterada: para aqui
      }
    }, (f) => { soltar = f; if (cancelado) f(); });
    await fila;
    if (status !== 200) return status === 403 ? 'recusado' : 'sem-pc';
    await tocador?.fim();
    return falhou ? 'cortou' : resultado;
  };
  return { cancelar, fim: Promise.race([conversar().catch(() => 'erro'), largado]) };
}
