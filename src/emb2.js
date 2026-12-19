/**
 * EmbeddingGemma 2 (~485 MB): busca por sentido em fotos e momentos de vídeos (texto, imagem, vídeo e áudio
 * no mesmo espaço). Baixa pelo downloader próprio (velocidade, pausar, continuar).
 */
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Ferramentas, nativo } from './ferramentas.js';
import { Nativo } from './nativo.js';
import { avisar, aviso, cfg } from './estado.js';

export const TAMANHO_MB = 485;
const CHAVE = 'augpt.emb2.download';
let info = null;
let estadoDl = null; // { id, bytes, total, vel, estado, motivo }
let relogio = null;

export async function estado() {
  if (!nativo) return { instalado: localStorage.getItem('augpt.demo.emb2') === '1', carregado: false };
  try { info = await Ferramentas.emb2Estado(); } catch { info = { instalado: false }; }
  return info;
}

export const baixando = () => !!estadoDl || !!localStorage.getItem(CHAVE);
export const progresso = () => estadoDl;

export async function baixar() {
  if (baixando() && estadoDl?.estado !== 'pausado') return;
  if (!nativo) {
    estadoDl = { id: 'demo', bytes: 0, total: TAMANHO_MB * 1e6, vel: 9e6, estado: 'baixando' };
    vigiar();
    return;
  }
  const e = info || (await estado());
  const { id } = await Nativo.baixar2Iniciar({ url: e.url, arquivo: e.arquivo, pasta: e.pasta, titulo: 'EmbeddingGemma 2', dadosMoveis: cfg.dadosMoveis });
  localStorage.setItem(CHAVE, id);
  estadoDl = { id, bytes: 0, total: TAMANHO_MB * 1e6, vel: 0, estado: 'esperando' };
  vigiar();
  avisar('emb2');
}

export async function pausar() {
  if (!estadoDl) return;
  if (nativo) await Nativo.baixar2Pausar({ id: estadoDl.id });
  estadoDl.estado = 'pausado';
  avisar('emb2');
}

export async function continuar() {
  const id = estadoDl?.id || localStorage.getItem(CHAVE);
  if (!id) return;
  if (nativo) await Nativo.baixar2Continuar({ id });
  estadoDl = { ...(estadoDl || { id, bytes: 0, total: TAMANHO_MB * 1e6 }), estado: 'esperando' };
  vigiar();
  avisar('emb2');
}

export async function cancelar() {
  const id = estadoDl?.id || localStorage.getItem(CHAVE);
  if (id && nativo) await Nativo.baixar2Cancelar({ id }).catch(() => {});
  localStorage.removeItem(CHAVE);
  estadoDl = null;
  clearInterval(relogio); relogio = null;
  avisar('emb2');
}

export async function apagar() {
  if (nativo) await Ferramentas.emb2Apagar();
  else localStorage.removeItem('augpt.demo.emb2');
  info = null;
  avisar('emb2');
}

async function passo() {
  if (!estadoDl) { clearInterval(relogio); relogio = null; return; }
  try {
    let e;
    if (!nativo) {
      const pausado = estadoDl.estado === 'pausado';
      const bytes = pausado ? estadoDl.bytes : Math.min(estadoDl.total, estadoDl.bytes + estadoDl.total / 25);
      e = { estado: pausado ? 'pausado' : bytes >= estadoDl.total ? 'ok' : 'baixando', bytes, total: estadoDl.total, velocidade: pausado ? 0 : 9.4e6 };
    } else e = await Nativo.baixar2Estado({ id: estadoDl.id });
    if (e.estado === 'ok') {
      if (nativo) {
        const p = `${info.pasta}/${info.arquivo}`;
        await Filesystem.deleteFile({ path: p, directory: Directory.External }).catch(() => {});
        await Filesystem.rename({ from: `${p}.parcial`, to: p, directory: Directory.External, toDirectory: Directory.External });
      } else localStorage.setItem('augpt.demo.emb2', '1');
      localStorage.removeItem(CHAVE);
      estadoDl = null;
      info = null;
      avisar('emb2');
      avisar('aviso-emb2-pronto');
      return;
    }
    if (e.estado === 'falhou' || e.estado === 'sumiu') {
      localStorage.removeItem(CHAVE);
      aviso(`Falha ao baixar o EmbeddingGemma 2: ${e.motivo || 'o download sumiu'}`, 6000);
      estadoDl = null;
      clearInterval(relogio); relogio = null;
      avisar('emb2');
      return;
    }
    estadoDl = { ...estadoDl, bytes: e.bytes, total: e.total || estadoDl.total, vel: e.velocidade || 0, estado: e.estado, motivo: e.motivo };
  } catch { /* tenta no próximo passo */ }
  avisar('emb2');
}

function vigiar() { if (!relogio) relogio = setInterval(passo, 800); }

/** Ao abrir o app: um download que estava rodando continua. */
export function retomar() {
  const id = localStorage.getItem(CHAVE);
  if (!id || !nativo) return;
  estadoDl = { id, bytes: 0, total: TAMANHO_MB * 1e6, vel: 0, estado: 'esperando' };
  estado().then(() => Nativo.baixar2Continuar({ id }).catch(() => {}));
  vigiar();
}

/** "42% · 210 de 485 MB · 8,4 MB/s · faltam 33 s" */
export function textoProgresso() {
  const e = estadoDl;
  if (!e) return '';
  if (e.estado === 'esperando' && !e.bytes) return e.motivo || 'Começando…';
  const mb = (b) => `${Math.round(b / 1e6)} MB`;
  const p = [];
  if (e.total) p.push(`${Math.round((e.bytes / e.total) * 100)}%`);
  p.push(e.total ? `${mb(e.bytes)} de ${mb(e.total)}` : mb(e.bytes));
  if (e.estado === 'baixando' && e.vel > 0) {
    p.push(`${(e.vel / 1e6).toFixed(1).replace('.', ',')} MB/s`);
    const s = (e.total - e.bytes) / e.vel;
    if (e.total && isFinite(s)) p.push(`faltam ${s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`}`);
  }
  if (e.estado === 'pausado') p.push('pausado');
  if (e.estado === 'esperando' && e.motivo) p.push(e.motivo);
  return p.join(' · ');
}
