/**
 * O que este celular aguenta: RAM, processador (i8mm/dotprod), GPU e a variante do APK instalada.
 * Usado para dizer, em cada modelo, se ele cabe e roda bem — e para recomendar o melhor.
 */
import { Nativo } from './nativo.js';
import { nativo } from './motor.js';

let info = null;

function gpuDoWebGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) || '';
  } catch { return ''; }
}

export async function aparelho() {
  if (info) return info;
  if (nativo) {
    try { info = await Nativo.aparelhoInfo(); } catch (e) { console.warn(e); }
  }
  // fora do celular (testes no navegador): um aparelho de 12 GB de mentira
  info ||= { ramTotal: 12e9, ramLivre: 6e9, fabricante: 'Navegador', modelo: 'demonstração', soc: '', android: '-', api: 0, nucleos: navigator.hardwareConcurrency || 8, i8mm: true, dotprod: true, variante: 'otimizado', versao: 'demo' };
  info.gpu = gpuDoWebGL();
  return info;
}

/** Memória que o modelo ocupa rodando: o arquivo + contexto/ativações (~30%) + folga do app. */
export const memoriaNecessaria = (m) => (m.gb ? m.gb * 1e9 * 1.3 + 0.6e9 : null);

/**
 * Avalia um modelo neste aparelho.
 * nivel: 'otimo' | 'ok' | 'pesado' | 'nao-cabe' | 'incompativel' | 'desconhecido'
 */
export function avaliar(m, a = info) {
  if (!a) return { nivel: 'desconhecido', texto: '' };
  if (m.motor !== 'litert' && a.variante === 'otimizado' && !a.i8mm) {
    return { nivel: 'incompativel', texto: 'Este APK é o "otimizado" e o seu processador não tem i8mm: os modelos do llama.cpp fecham o app. Instale o APK genérico.' };
  }
  const precisa = memoriaNecessaria(m);
  if (!precisa) return { nivel: 'desconhecido', texto: 'Tamanho desconhecido' };
  const ram = a.ramTotal;
  if (precisa > ram * 0.85) return { nivel: 'nao-cabe', texto: `Precisa de ~${(precisa / 1e9).toFixed(1)} GB de RAM; o celular tem ${(ram / 1e9).toFixed(0)} GB` };
  if (precisa > ram * 0.6) return { nivel: 'pesado', texto: 'Cabe, mas apertado: pode fechar se houver muitos apps abertos' };
  if (m.motor === 'litert') return { nivel: 'otimo', texto: 'Roda na GPU' };
  return { nivel: m.gb > 3 ? 'ok' : 'otimo', texto: m.gb > 3 ? 'Roda no processador; mais lento' : 'Roda bem no processador' };
}

/** O melhor modelo do catálogo para este aparelho (o primeiro, na ordem do catálogo, que roda bem). */
export function recomendar(lista, a = info) {
  return lista.find((m) => !m.personalizado && avaliar(m, a).nivel === 'otimo')
    || lista.find((m) => !m.personalizado && avaliar(m, a).nivel === 'ok')
    || null;
}

export const ROTULO_NIVEL = { otimo: 'Roda bem', ok: 'Roda', pesado: 'Pesado', 'nao-cabe': 'Não cabe', incompativel: 'Incompatível', desconhecido: '' };
