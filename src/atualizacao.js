/**
 * Atualizar o AuGPT (como no AuGPT do PC): confere a Release "ultima" do GitHub, mostra as novidades
 * (os commits entre a versão instalada e a nova), baixa o APK da mesma variante, confere SHA-256 e tamanho,
 * e abre o instalador do Android — que pede a confirmação do usuário.
 */
import { CapacitorHttp } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Nativo } from './nativo.js';
import { Sistema, nativo } from './sistema.js';
import { cfg, salvarCfg, avisar } from './estado.js';

const REPO = 'D4v1K1ngg/augpt-android';
const PASTA = 'atualizacao';

async function json(url) {
  const r = await CapacitorHttp.get({ url, headers: { Accept: 'application/json', 'User-Agent': 'AuGPT-Android' }, responseType: 'json', connectTimeout: 12000, readTimeout: 12000 });
  if (r.status >= 400) throw new Error(`GitHub respondeu ${r.status}`);
  return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
}

/** Versão instalada: { versao, codigo, commit, variante }. */
export async function instalada() {
  if (!nativo) return { versao: 'navegador', codigo: 0, commit: '', variante: 'otimizado' };
  const a = await Nativo.aparelhoInfo();
  return { versao: a.versao, codigo: Number(a.codigo) || 0, commit: a.commit || '', variante: a.variante || 'otimizado' };
}

/** As novidades entre dois commits (mensagens, mais nova primeiro). */
async function novidades(de, ate) {
  if (!de || !ate || de === ate) return [];
  try {
    const c = await json(`https://api.github.com/repos/${REPO}/compare/${de}...${ate}`);
    return (c.commits || []).map((x) => String(x.commit?.message || '').split('\n')[0].trim()).filter(Boolean).reverse().slice(0, 25);
  } catch {
    return [];
  }
}

/**
 * Confere se tem versão nova. { disponivel, atual, nova?, novidades?, motivo? }
 * Sem `forcar`, só confere de 6 em 6 horas.
 */
export async function verificar({ forcar = false } = {}) {
  const atual = await instalada();
  if (!nativo) return { disponivel: false, atual, motivo: 'só no app instalado' };
  if (!forcar && Date.now() - (cfg.atualizacaoConferida || 0) < 6 * 3600e3) return { disponivel: false, atual, motivo: 'conferido há pouco' };
  const nova = await json(`https://github.com/${REPO}/releases/download/ultima/atualizacao-${atual.variante}.json`);
  cfg.atualizacaoConferida = Date.now();
  salvarCfg();
  const disponivel = Number(nova.codigo) > atual.codigo;
  return { disponivel, atual, nova, novidades: disponivel ? await novidades(atual.commit, nova.commit) : [] };
}

let baixando = null; // { bytes, total, texto }
export const progresso = () => baixando;

/** Baixa o APK novo e confere. Devolve o caminho relativo do APK pronto para instalar. */
export async function baixar(nova) {
  if (baixando) throw new Error('A atualização já está baixando.');
  const arquivo = `AuGPT-${nova.versao}.apk`;
  baixando = { bytes: 0, total: nova.tamanho, texto: 'Começando…' };
  avisar('atualizacao');
  try {
    const { id } = await Nativo.baixarIniciar({ url: nova.url, arquivo, pasta: PASTA, titulo: `atualização ${nova.versao}`, descricao: 'Baixando a atualização', dadosMoveis: true });
    for (;;) {
      await new Promise((r) => setTimeout(r, 700));
      const e = await Nativo.baixarEstado({ id });
      if (e.estado === 'ok') break;
      if (e.estado === 'falhou' || e.estado === 'sumiu') throw new Error(`O download falhou (${e.motivo || e.estado})`);
      if (e.estado === 'pausado') baixando = { ...baixando, texto: `Pausado: ${e.motivo || 'esperando conexão'}` };
      if (e.estado !== 'pausado') baixando = { bytes: e.bytes, total: nova.tamanho, texto: `${Math.round((e.bytes / nova.tamanho) * 100)}% · ${Math.round(e.bytes / 1e6)} de ${Math.round(nova.tamanho / 1e6)} MB` };
      avisar('atualizacao');
    }
    baixando = { bytes: nova.tamanho, total: nova.tamanho, texto: 'Conferindo o arquivo…' };
    avisar('atualizacao');
    const parcial = `${PASTA}/${arquivo}.parcial`;
    const h = await Nativo.sha256Arquivo({ caminho: parcial });
    if (Number(h.bytes) !== Number(nova.tamanho) || h.sha256 !== nova.sha256) {
      throw new Error('O arquivo baixado não bate com o publicado (tamanho ou SHA-256). Tente de novo.');
    }
    await Filesystem.deleteFile({ path: `${PASTA}/${arquivo}`, directory: Directory.External }).catch(() => {});
    await Filesystem.rename({ from: parcial, to: `${PASTA}/${arquivo}`, directory: Directory.External, toDirectory: Directory.External });
    return `${PASTA}/${arquivo}`;
  } finally {
    baixando = null;
    avisar('atualizacao');
  }
}

/** Abre o instalador do Android. Se o AuGPT ainda não pode instalar apps, abre a permissão primeiro. */
export async function instalar(caminho) {
  const { pode } = await Sistema.podeInstalar();
  if (!pode) {
    await Sistema.abrirPermissaoInstalar();
    return { precisaPermissao: true };
  }
  await Sistema.instalarApk({ caminho });
  return { aberto: true };
}

/** Apaga APKs antigos de atualizações passadas. */
export async function limparAntigos() {
  if (!nativo) return;
  await Filesystem.rmdir({ path: PASTA, directory: Directory.External, recursive: true }).catch(() => {});
}
