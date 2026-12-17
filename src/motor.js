/**
 * O "cérebro" local: baixa o .gguf, carrega no llama.cpp (plugin llama-cpp-capacitor) e gera texto.
 * Fora do celular (navegador, para testar a interface) tudo vira um modo de demonstração.
 */
import { Capacitor } from '@capacitor/core';
import { initLlama } from 'llama-cpp-capacitor';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { FileTransfer } from '@capacitor/file-transfer';
import { Nativo } from './nativo.js';
import { montarPrompt } from './modelos.js';

export const nativo = Capacitor.isNativePlatform();
const PASTA = 'modelos';
const rel = (arquivo) => `${PASTA}/${arquivo}`;
const demoBaixados = new Set(JSON.parse(localStorage.getItem('augpt.demo.baixados') || '[]'));

/* ------------------------------ arquivos ------------------------------ */

async function uri(arquivo) {
  const { uri: u } = await Filesystem.getUri({ path: rel(arquivo), directory: Directory.External });
  return u;
}

/** Tamanho em bytes do modelo já baixado, ou 0. */
export async function baixado(m) {
  if (!nativo) return demoBaixados.has(m.id) ? 1 : 0;
  try {
    const s = await Filesystem.stat({ path: rel(m.arquivo), directory: Directory.External });
    return s.size > 1e6 ? s.size : 0;
  } catch {
    return 0;
  }
}

/**
 * Baixa direto do Hugging Face para a pasta do app (Android/data/com.d4v1k1ngg.augpt/files/modelos).
 * Baixa como ".parcial" e só renomeia no fim, para um download interrompido nunca parecer um modelo pronto.
 */
export async function baixar(m, aoProgresso) {
  if (!nativo) {
    for (let p = 0; p <= 100; p += 5) { aoProgresso(p / 100, p * 25e6, 2.5e9); await new Promise((r) => setTimeout(r, 60)); }
    demoBaixados.add(m.id);
    localStorage.setItem('augpt.demo.baixados', JSON.stringify([...demoBaixados]));
    return;
  }
  await Filesystem.mkdir({ path: PASTA, directory: Directory.External, recursive: true }).catch(() => {});
  const parcial = `${m.arquivo}.parcial`;
  await Filesystem.deleteFile({ path: rel(parcial), directory: Directory.External }).catch(() => {});
  const destino = await uri(parcial);
  const ouvinte = await FileTransfer.addListener('progress', (p) => {
    if (p.type === 'download' && p.url === m.url && p.contentLength > 0) aoProgresso(p.bytes / p.contentLength, p.bytes, p.contentLength);
  });
  try {
    await FileTransfer.downloadFile({ url: m.url, path: destino, progress: true });
  } finally {
    ouvinte.remove();
  }
  await Filesystem.rename({ from: rel(parcial), to: rel(m.arquivo), directory: Directory.External, toDirectory: Directory.External });
}

export async function apagar(m) {
  if (carregado?.id === m.id) await descarregar();
  if (!nativo) { demoBaixados.delete(m.id); localStorage.setItem('augpt.demo.baixados', JSON.stringify([...demoBaixados])); return; }
  await Filesystem.deleteFile({ path: rel(m.arquivo), directory: Directory.External }).catch(() => {});
}

/* ------------------------------ contexto ------------------------------ */

let ctx = null; // contexto do llama.cpp
let carregado = null; // { id, chave, motor: 'llama' | 'litert', backend: 'cpu' | 'gpu' }
let fila = Promise.resolve(); // o llama.cpp atende um pedido por vez

export const modeloCarregado = () => carregado?.id || null;
/** 'gpu' | 'cpu' do modelo carregado, para mostrar no topo. */
export const backendCarregado = () => carregado?.backend || null;

export async function descarregar() {
  if (ctx) await ctx.release().catch(() => {});
  if (carregado?.motor === 'litert' && nativo) await Nativo.litertLiberar().catch(() => {});
  ctx = null;
  carregado = null;
}

/** Carrega o modelo (ou reaproveita se já estiver com as mesmas opções). */
export async function carregar(m, { threads = 6, contexto = 8192, gpu = true } = {}, aoProgresso) {
  const litert = m.motor === 'litert';
  const chave = `${m.id}|${threads}|${contexto}|${gpu}`;
  if (carregado?.chave === chave) return;
  await descarregar();
  if (!nativo) {
    await new Promise((r) => setTimeout(r, 400));
    carregado = { id: m.id, chave, motor: litert ? 'litert' : 'llama', backend: litert && gpu ? 'gpu' : 'cpu' };
    return;
  }
  if (litert) {
    // LiteRT-LM (Gemma 4): tenta a GPU e o lado nativo cai para a CPU se ela não iniciar
    const r = await Nativo.litertCarregar({ caminho: await uri(m.arquivo), gpu, contexto });
    carregado = { id: m.id, chave, motor: 'litert', backend: r.backend };
    if (gpu && r.backend !== 'gpu') console.warn('[motor] GPU indisponível, usando CPU:', r.erroGpu);
    return;
  }
  const caminho = (await uri(m.arquivo)).replace(/^file:\/\//, '');
  ctx = await initLlama(
    {
      model: caminho,
      n_ctx: contexto,
      n_threads: threads,
      n_batch: 512,
      n_gpu_layers: 0, // o build do plugin é só CPU no Android
      use_mmap: true,
      use_mlock: false,
      use_progress_callback: true,
    },
    (p) => aoProgresso?.(p / 100),
  );
  carregado = { id: m.id, chave, motor: 'llama', backend: 'cpu', formato: m.formato || 'chatml' };
}

/** Tira o bloco de raciocínio do Qwen3 (<think>…</think>) se o modelo insistir em pensar. */
export function semPensamento(t) {
  return String(t || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/^[\s\S]*?<\/think>/, '')
    .replace(/<think>[\s\S]*$/, '')
    .replace(/<\|im_end\|>|<end_of_turn>|<\|endoftext\|>/g, '')
    .replace(/^\s+/, '');
}

/**
 * Gera uma resposta a partir de mensagens no formato OpenAI ({ role, content }).
 * aoToken recebe o texto acumulado (já limpo) a cada pedaço.
 */
export function conversar(mensagens, opcoes = {}) {
  const tarefa = fila.then(() => gerar(mensagens, opcoes));
  fila = tarefa.catch(() => {});
  return tarefa;
}

async function gerar(mensagens, opcoes = {}) {
  if (!nativo) return demo(mensagens, opcoes.aoToken);
  if (carregado?.motor === 'litert') return gerarLitert(mensagens, opcoes);
  return gerarLlama(mensagens, opcoes);
}

let seqLitert = 0;
/** Gemma 4 pelo LiteRT-LM: o sistema vira systemInstruction, o meio vira histórico e a última mensagem é enviada. */
async function gerarLitert(mensagens, { maxTokens = 1024, temperatura = 0.6, aoToken } = {}) {
  const id = `g${++seqLitert}`;
  const sistema = mensagens.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const resto = mensagens.filter((m) => m.role !== 'system');
  const ultima = resto.pop();
  // o Gemma espera alternância usuário/modelo: junta mensagens seguidas do mesmo papel
  const historico = [];
  for (const m of resto) {
    const papel = m.role === 'assistant' ? 'assistant' : 'user';
    if (historico.length && historico[historico.length - 1].role === papel) historico[historico.length - 1].content += `\n\n${m.content}`;
    else historico.push({ role: papel, content: m.content });
  }
  if (historico[0]?.role === 'assistant') historico.shift();
  const inicio = performance.now();
  let partes = 0;
  const ouvinte = await Nativo.addListener('litertToken', (d) => {
    if (d.id !== id) return;
    partes++;
    aoToken?.(semPensamento(d.texto));
  });
  try {
    const r = await Nativo.litertGerar({ id, sistema, historico, mensagem: ultima?.content || '', temperatura, maxTokens });
    const texto = semPensamento(r.texto);
    const seg = (performance.now() - inicio) / 1000;
    // o LiteRT não devolve a contagem de tokens: estimativa de ~4 caracteres por token
    const tokens = Math.round(texto.length / 4);
    return { texto, tokens, porSegundo: tokens / seg, parado: !!r.parado, partes };
  } finally {
    ouvinte.remove();
  }
}

async function gerarLlama(mensagens, { maxTokens = 1024, temperatura = 0.6, aoToken } = {}) {
  if (!ctx) throw new Error('Nenhum modelo carregado. Abra os Ajustes e baixe um modelo.');
  const params = {
    prompt: montarPrompt(carregado.formato, mensagens),
    n_predict: maxTokens,
    temperature: temperatura,
    top_p: 0.9,
    top_k: 40,
    min_p: 0.05,
    penalty_repeat: 1.05,
    stop: ['<|im_end|>', '<end_of_turn>', '<|endoftext|>'],
  };
  let acumulado = '';
  const inicio = performance.now();
  let tokens = 0;
  const cb = (d) => {
    if (!d?.token) return;
    tokens++;
    acumulado += d.token;
    aoToken?.(semPensamento(acumulado));
  };
  // sem response_format: a gramática JSON de reserva do plugin 0.1.5 não aceita listas, então o
  // planejador pede JSON no texto e o agente lê com tolerância
  const r = await ctx.completion(params, cb);
  const texto = semPensamento(r?.content || r?.text || acumulado);
  const seg = (performance.now() - inicio) / 1000;
  return { texto, tokens: r?.timings?.predicted_n || tokens, porSegundo: r?.timings?.predicted_per_second || tokens / seg, parado: !!r?.stopped_word || !!r?.interrupted };
}

export async function parar() {
  if (ctx) await ctx.stopCompletion().catch(() => {});
  if (carregado?.motor === 'litert' && nativo) await Nativo.litertParar().catch(() => {});
  demoParar = true;
}

/* ------------------------------ demonstração (navegador) ------------------------------ */

let demoParar = false;
async function demo(mensagens, aoToken) {
  globalThis.__ultimoPrompt = mensagens; // para inspeção nos testes do navegador
  demoParar = false;
  const sistema = mensagens[0]?.content || '';
  const ultima = mensagens[mensagens.length - 1]?.content || '';
  let texto;
  if (/planejador/i.test(sistema)) {
    texto = JSON.stringify({ pesquisar: true, consultas: [ultima.slice(0, 60), `${ultima.slice(0, 40)} reddit`] });
    return { texto, tokens: 20, porSegundo: 30 };
  }
  const fontes = (sistema.match(/^\[\d+\]/gm) || []).length;
  texto = fontes
    ? `## Resumo\n\nModo de **demonstração** no navegador: aqui entraria a resposta do modelo local, usando as ${fontes} fontes lidas [1][2].\n\n- Primeiro ponto, com citação [1]\n- Segundo ponto, segundo a comunidade [2]\n\n**Conclusão:** no celular, o modelo local escreve esta parte.`
    : 'Olá! Este é o **modo de demonstração** do AuGPT no navegador. No celular, o modelo local responde aqui.';
  let saida = '';
  for (const parte of texto.split(/(\s+)/)) {
    if (demoParar) break;
    saida += parte;
    aoToken?.(saida);
    await new Promise((r) => setTimeout(r, 18));
  }
  return { texto: saida, tokens: saida.split(/\s+/).length, porSegundo: 22 };
}
