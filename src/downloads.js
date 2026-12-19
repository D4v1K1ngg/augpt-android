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
// downloads novos têm id de texto ("b…"); os antigos, do DownloadManager, são números
const proprio = (id) => typeof id === 'string' && id.startsWith('b');
const CHAVE_PAUSA = 'augpt.downloads.pausados';
const pausados = new Set((() => { try { return JSON.parse(localStorage.getItem(CHAVE_PAUSA)) || []; } catch { return []; } })());
const salvarPausa = () => localStorage.setItem(CHAVE_PAUSA, JSON.stringify([...pausados]));

export const podePausar = (idModelo) => !nativo || proprio(ativos[idModelo]);
export async function pausar(idModelo) {
  const id = ativos[idModelo];
  if (!nativo && estados[idModelo]) { estados[idModelo].estado = 'pausado'; avisar('downloads'); return; }
  if (!proprio(id)) return;
  await Nativo.baixar2Pausar({ id });
  pausados.add(idModelo); salvarPausa();
  if (estados[idModelo]) { estados[idModelo].estado = 'pausado'; estados[idModelo].motivo = 'pausado por você'; }
  avisar('downloads');
}
export async function continuar(idModelo) {
  const id = ativos[idModelo];
  if (!nativo && estados[idModelo]) { estados[idModelo].estado = 'baixando'; avisar('downloads'); return; }
  if (!proprio(id)) return;
  await Nativo.baixar2Continuar({ id });
  pausados.delete(idModelo); salvarPausa();
  if (estados[idModelo]) { estados[idModelo].estado = 'esperando'; estados[idModelo].motivo = ''; }
  vigiar();
  avisar('downloads');
}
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
    // downloader próprio: mostra velocidade e dá para pausar/continuar de onde parou
    const { id } = await Nativo.baixar2Iniciar({ url: m.url, arquivo: m.arquivo, titulo: m.nome, dadosMoveis: cfg.dadosMoveis });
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
  if (nativo) await (proprio(id) ? Nativo.baixar2Cancelar({ id }) : Nativo.baixarCancelar({ id })).catch(() => {});
  delete ativos[idModelo];
  delete estados[idModelo];
  salvar();
  avisar('downloads');
}

async function concluir(idModelo) {
  const m = acharModelo(idModelo);
  pausados.delete(idModelo); salvarPausa();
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
        const bytes = a.estado === 'pausado' ? a.bytes : Math.min(a.total, a.bytes + a.total / 30);
        e = { estado: a.estado === 'pausado' ? 'pausado' : bytes >= a.total ? 'ok' : 'baixando', bytes, total: a.total, motivo: a.motivo || '', velocidade: a.estado === 'pausado' ? 0 : a.total / 30 / 0.8 };
      } else {
        const id = ativos[idModelo];
        e = await (proprio(id) ? Nativo.baixar2Estado({ id }) : Nativo.baixarEstado({ id }));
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
      // velocidade: a do nativo (já suavizada) ou calculada aqui pelos bytes entre dois passos
      const antes = estados[idModelo];
      let vel = e.velocidade;
      if (vel == null && antes?.quando && e.estado === 'baixando') {
        const dt = (Date.now() - antes.quando) / 1000;
        const v = dt > 0 ? Math.max(0, (e.bytes - antes.bytes) / dt) : 0;
        vel = antes.vel ? antes.vel * 0.7 + v * 0.3 : v;
      }
      estados[idModelo] = { p: total ? e.bytes / total : 0, bytes: e.bytes, total, estado: e.estado, motivo: e.motivo, vel: e.estado === 'baixando' ? vel || 0 : 0, quando: Date.now() };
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
    for (const id of Object.keys(ativos)) {
      estados[id] ||= { p: 0, bytes: 0, total: 0, estado: 'esperando', motivo: '' };
      // o app foi fechado no meio: continua de onde parou (menos os que você pausou)
      if (nativo && proprio(ativos[id]) && !pausados.has(id)) Nativo.baixar2Continuar({ id: ativos[id] }).catch(() => {});
    }
    vigiar();
  }
}

/** Texto curto do andamento, para a interface. */
export function textoProgresso(id) {
  const e = estados[id];
  if (!e) return '';
  if (e.estado === 'esperando' && !e.bytes) return e.motivo ? cap(e.motivo) : 'Começando…';
  const mb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2).replace('.', ',')} GB` : `${Math.round(b / 1e6)} MB`);
  const partes = [];
  if (e.total) partes.push(`${(e.p * 100).toFixed(0)}%`);
  partes.push(e.total ? `${mb(e.bytes)} de ${mb(e.total)}` : mb(e.bytes));
  if (e.estado === 'baixando' && e.vel > 0) {
    partes.push(`${(e.vel / 1e6).toFixed(1).replace('.', ',')} MB/s`);
    if (e.total) partes.push(`faltam ${tempo((e.total - e.bytes) / e.vel)}`);
  }
  if (e.estado === 'pausado') partes.push(`pausado${e.motivo && e.motivo !== 'pausado por você' ? ` (${e.motivo})` : ''}`);
  if (e.estado === 'esperando' && e.motivo) partes.push(e.motivo);
  return partes.join(' · ');
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function tempo(s) {
  if (!isFinite(s) || s < 0) return '…';
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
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
