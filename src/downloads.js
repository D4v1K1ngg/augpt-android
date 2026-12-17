/**
 * Downloads de modelos pelo DownloadManager do Android: barra de progresso sempre (ele segue os
 * redirecionamentos do Hugging Face), notificação, continua com o app fechado e retoma se a conexão cair.
 * Os downloads em andamento ficam salvos e são retomados ao abrir o app de novo.
 *
 * avisar('downloads') a cada mudança; progresso(id) devolve { p, bytes, total, estado, motivo }.
 */
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Nativo } from './nativo.js';
import { nativo } from './motor.js';
import { cfg, acharModelo, avisar, aviso, gb } from './estado.js';

const CHAVE = 'augpt.downloads'; // { idDoModelo: idDoDownloadManager }
const ativos = (() => { try { return JSON.parse(localStorage.getItem(CHAVE)) || {}; } catch { return {}; } })();
const salvar = () => localStorage.setItem(CHAVE, JSON.stringify(ativos));
const estados = {}; // idDoModelo → { p, bytes, total, estado, motivo }
let relogio = null;
const falhas = {};

export const progresso = (id) => estados[id] || null;
export const baixando = (id) => id in ativos;

/** Espaço livre na pasta dos modelos (bytes) ou null se não der para saber. */
export async function espacoLivre() {
  if (!nativo) return 50e9;
  try { return (await Nativo.espacoLivre()).livre; } catch { return null; }
}

export async function iniciar(m) {
  if (baixando(m.id)) return;
  const livre = await espacoLivre();
  if (m.gb && livre != null && livre < m.gb * 1e9 * 1.05) {
    throw new Error(`Falta espaço: o ${m.nome} precisa de ${m.gb} GB e há ${gb(livre)} livres.`);
  }
  if (!nativo) {
    ativos[m.id] = `demo-${Date.now()}`;
  } else {
    const { id } = await Nativo.baixarIniciar({ url: m.url, arquivo: m.arquivo, titulo: m.nome, dadosMoveis: cfg.dadosMoveis });
    ativos[m.id] = id;
  }
  estados[m.id] = { p: 0, bytes: 0, total: m.gb ? m.gb * 1e9 : 0, estado: 'esperando', motivo: '' };
  salvar();
  vigiar();
  avisar('downloads');
}

export async function cancelar(idModelo) {
  const id = ativos[idModelo];
  if (id == null) return;
  if (nativo) await Nativo.baixarCancelar({ id }).catch(() => {});
  delete ativos[idModelo];
  delete estados[idModelo];
  salvar();
  avisar('downloads');
}

async function concluir(idModelo) {
  const m = acharModelo(idModelo);
  delete ativos[idModelo];
  delete estados[idModelo];
  salvar();
  if (m && nativo) {
    await Filesystem.deleteFile({ path: `modelos/${m.arquivo}`, directory: Directory.External }).catch(() => {});
    await Filesystem.rename({ from: `modelos/${m.arquivo}.parcial`, to: `modelos/${m.arquivo}`, directory: Directory.External, toDirectory: Directory.External });
  }
  if (!nativo && m) {
    const d = JSON.parse(localStorage.getItem('augpt.demo.baixados') || '[]');
    localStorage.setItem('augpt.demo.baixados', JSON.stringify([...new Set([...d, m.id])]));
  }
  avisar('downloads');
  avisar('baixou', idModelo);
}

async function passo() {
  const ids = Object.keys(ativos);
  if (!ids.length) { clearInterval(relogio); relogio = null; return; }
  for (const idModelo of ids) {
    try {
      let e;
      if (!nativo) {
        const a = estados[idModelo] || { bytes: 0, total: 2.5e9 };
        const bytes = Math.min(a.total, a.bytes + a.total / 30);
        e = { estado: bytes >= a.total ? 'ok' : 'baixando', bytes, total: a.total, motivo: '' };
      } else {
        e = await Nativo.baixarEstado({ id: ativos[idModelo] });
      }
      if (e.estado === 'ok') { await concluir(idModelo); aviso(`${acharModelo(idModelo)?.nome || 'Modelo'} pronto`); continue; }
      if (e.estado === 'falhou' || e.estado === 'sumiu') {
        delete ativos[idModelo];
        delete estados[idModelo];
        salvar();
        aviso(e.estado === 'sumiu' ? 'O download foi cancelado.' : `Falha no download: ${e.motivo}`, 5000);
        avisar('downloads');
        continue;
      }
      const total = e.total > 0 ? e.total : (acharModelo(idModelo)?.gb || 0) * 1e9;
      estados[idModelo] = { p: total ? e.bytes / total : 0, bytes: e.bytes, total, estado: e.estado, motivo: e.motivo };
    } catch (err) {
      // não fica mais em "Começando…" calado: depois de alguns erros seguidos, avisa
      console.warn('[downloads]', err);
      falhas[idModelo] = (falhas[idModelo] || 0) + 1;
      if (falhas[idModelo] === 4) aviso(`Não consigo acompanhar o download: ${err.message || err}`, 6000);
      continue;
    }
    falhas[idModelo] = 0;
  }
  avisar('downloads');
}

function vigiar() {
  if (!relogio) relogio = setInterval(passo, 800);
}

/** Ao abrir o app: retoma o acompanhamento dos downloads que já estavam rodando. */
export function retomar() {
  if (Object.keys(ativos).length) {
    for (const id of Object.keys(ativos)) estados[id] ||= { p: 0, bytes: 0, total: 0, estado: 'esperando', motivo: '' };
    vigiar();
  }
}

/** Texto curto do andamento, para a interface. */
export function textoProgresso(id) {
  const e = estados[id];
  if (!e) return '';
  if (e.estado === 'esperando') return 'Começando…';
  const pct = e.total ? `${(e.p * 100).toFixed(0)}% · ` : '';
  const quanto = e.total ? `${gb(e.bytes)} de ${gb(e.total)}` : gb(e.bytes);
  return `${pct}${quanto}${e.estado === 'pausado' ? ` · pausado (${e.motivo})` : ''}`;
}

/** Importa um .gguf/.litertlm que já está no celular (pasta Downloads etc.). */
export async function importar(aoProgresso) {
  if (!nativo) throw new Error('Importar arquivo só funciona no app instalado.');
  const h = await Nativo.addListener('importarProgresso', (d) => aoProgresso?.(d.bytes, d.total));
  try {
    return await Nativo.importarModelo();
  } finally {
    h.remove();
  }
}
