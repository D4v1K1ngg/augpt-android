/**
 * O "cérebro" local: baixa o .gguf, carrega no llama.cpp (plugin llama-cpp-capacitor) e gera texto.
 * Fora do celular (navegador, para testar a interface) tudo vira um modo de demonstração.
 */
import { Capacitor } from '@capacitor/core';
import { initLlama } from 'llama-cpp-capacitor';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Nativo } from './nativo.js';
import * as registro from './registro.js';
import { montarPrompt } from './modelos.js';

export const nativo = Capacitor.isNativePlatform();
const PASTA = 'modelos';
const rel = (arquivo) => `${PASTA}/${arquivo}`;
const demoBaixados = () => new Set(JSON.parse(localStorage.getItem('augpt.demo.baixados') || '[]'));

/* ------------------------------ arquivos ------------------------------ */

async function uri(arquivo) {
  const { uri: u } = await Filesystem.getUri({ path: rel(arquivo), directory: Directory.External });
  return u;
}

/** Tamanho em bytes do modelo já baixado, ou 0. */
export async function baixado(m) {
  if (!nativo) return demoBaixados().has(m.id) ? 1 : 0;
  try {
    const s = await Filesystem.stat({ path: rel(m.arquivo), directory: Directory.External });
    return s.size > 1e6 ? s.size : 0;
  } catch {
    return 0;
  }
}

/** Apaga um arquivo de modelo pelo nome (versões antigas do catálogo). */
export async function apagarArquivo(nome) {
  if (!nativo) return;
  await Filesystem.deleteFile({ path: rel(nome), directory: Directory.External }).catch(() => {});
}

export async function apagar(m) {
  if (carregado?.id === m.id) await descarregar();
  if (!nativo) { const d = demoBaixados(); d.delete(m.id); localStorage.setItem('augpt.demo.baixados', JSON.stringify([...d])); return; }
  await Filesystem.deleteFile({ path: rel(m.arquivo), directory: Directory.External }).catch(() => {});
}

/* ------------------------------ contexto ------------------------------ */

let ctx = null; // contexto do llama.cpp
let carregado = null; // { id, chave, motor: 'llama' | 'litert', backend: 'cpu' | 'gpu' }
let fila = Promise.resolve(); // o llama.cpp atende um pedido por vez

export const modeloCarregado = () => carregado?.id || null;
/** 'gpu' | 'cpu' do modelo carregado, para mostrar no topo. */
export const backendCarregado = () => carregado?.backend || null;
/** true se o Gemma 4 carregou com o drafter MTP (ligado ou automático). */
/** O modelo carregado consegue ver imagens agora? */
export const visaoCarregada = () => !!carregado?.visao;
/** O modelo carregado entende áudio agora? */
export const audioCarregado = () => !!carregado?.audio;
/** Por que a parte de áudio não subiu na última carga ('' se subiu ou não foi pedida). */
export const erroAudio = () => carregado?.erroAudio || '';
export const mtpCarregado = () => !!carregado?.mtp && carregado.mtp !== 'desligado';

export async function descarregar() {
  if (ctx) await ctx.release().catch(() => {});
  if (carregado?.motor === 'litert' && nativo) await Nativo.litertLiberar().catch(() => {});
  ctx = null;
  carregado = null;
}

/** Carrega o modelo (ou reaproveita se já estiver com as mesmas opções). */
export async function carregar(m, { threads = 6, contexto = 8192, gpu = true, mtp = 'auto', visao = true, detalheImagem = 1120, audio = true, forcar = false } = {}, aoProgresso) {
  const litert = m.motor === 'litert';
  if (m.ctxMax) contexto = Math.min(contexto, m.ctxMax); // arquivos com cache fixo (modelos leves)
  if (m.backend === 'cpu') gpu = false;
  if (forcar) carregado = carregado ? { ...carregado, chave: '' } : null;
  const comVisao = litert && !!m.visao && visao;
  const comAudio = litert && !!m.audio && audio;
  if (m.mtp === false) mtp = 'desligado'; // modelo sem drafter: não tenta (evita uma carga que falha)
  const chave = `${m.id}|${threads}|${contexto}|${gpu}|${litert ? mtp : ''}|${comVisao}|${comVisao ? detalheImagem : ''}|${comAudio}`;
  if (carregado?.chave === chave) return;
  await descarregar();
  if (!nativo) {
    await new Promise((r) => setTimeout(r, 400));
    carregado = { id: m.id, chave, motor: litert ? 'litert' : 'llama', backend: litert && gpu ? 'gpu' : 'cpu', visao: comVisao, audio: comAudio, pensar: jeitoDePensar(m) };
    return;
  }
  if (litert) {
    // LiteRT-LM (Gemma 4): tenta a GPU e o lado nativo cai para a CPU se ela não iniciar
    const r = await Nativo.litertCarregar({ caminho: await uri(m.arquivo), gpu, contexto, mtp, visao: comVisao, detalheImagem: m.visaoCpu ? 0 : detalheImagem, audio: comAudio, visaoCpu: !!m.visaoCpu });
    carregado = { id: m.id, chave, motor: 'litert', backend: r.backend, mtp: r.mtp, visao: !!r.visao, audio: !!r.audio, erroAudio: comAudio && !r.audio ? (r.erroAudio || 'sem detalhe') : '', pensar: 'nativo', sempre: m.pensa === 'sempre' };
    if (comAudio && !r.audio) console.warn('[motor] a parte de áudio não iniciou:', r.erroAudio);
    if (comVisao && !r.visao) console.warn('[motor] a parte de visão não iniciou:', r.erroVisao);
    if (r.erroMtp) console.warn('[motor] MTP não iniciou, seguindo sem ele:', r.erroMtp);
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
  carregado = { id: m.id, chave, motor: 'llama', backend: 'cpu', formato: m.formato || 'chatml', pensar: jeitoDePensar(m) };
}

/** Separa o raciocínio (<think>…</think>) da resposta, também no meio do streaming. */
export function separarPensamento(t) {
  const s = String(t || '');
  const i = s.indexOf('<think>');
  if (i < 0) {
    // alguns modelos começam direto no raciocínio e só fecham com </think>
    const f = s.indexOf('</think>');
    if (f >= 0) return { pensamento: s.slice(0, f).trim(), resposta: semPensamento(s.slice(f + 8)) };
    return { pensamento: '', resposta: semPensamento(s) };
  }
  const f = s.indexOf('</think>', i);
  if (f < 0) return { pensamento: s.slice(i + 7).trim(), resposta: semPensamento(s.slice(0, i)), pensando: true };
  return { pensamento: s.slice(i + 7, f).trim(), resposta: semPensamento(s.slice(0, i) + s.slice(f + 8)) };
}

/** 'nativo' se o modelo carregado tem modo de pensar próprio; 'prompt' se é simulado pedindo o raciocínio. */
export function jeitoDePensar(m) {
  if (!m) return 'prompt';
  if (m.motor === 'litert') return 'nativo';
  if (m.formato === 'chatml-sem-pensar') return 'nativo'; // Qwen3 híbrido
  return 'prompt';
}

const PENSAR_PROMPT = 'Antes de responder, pense passo a passo dentro de <think> e </think> (curto e objetivo). Depois das tags, escreva só a resposta final.';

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
  const tarefa = fila.then(() => gerarRegistrando(mensagens, opcoes));
  fila = tarefa.catch(() => {});
  return tarefa;
}

let ultimaGeracao = 0;
/**
 * Aquece a GPU antes da primeira pergunta depois de um tempo parado: nas execuções, a 1ª chamada lia a ~300 tok/s
 * e as seguintes a ~1100. Uma geração de 1 token ao tocar na caixa de texto deixa o clock alto e os kernels prontos.
 */
export function aquecer() {
  if (!carregado || carregado.motor !== 'litert' || performance.now() - ultimaGeracao < 25000 || ocupado) return;
  ultimaGeracao = performance.now();
  fila = fila.then(() => gerar([{ role: 'system', content: 'Responda só "ok".' }, { role: 'user', content: 'oi' }], { maxTokens: 1, temperatura: 0 })).catch(() => {});
}
let ocupado = false;

/** Gera e anota a chamada na execução em andamento (Ajustes → Execuções). */
async function gerarRegistrando(mensagens, opcoes) {
  const t0 = performance.now();
  ocupado = true;
  try {
    const r = await gerar(mensagens, opcoes);
    ultimaGeracao = performance.now();
    registro.chamada({ mensagens, opcoes, resultado: r, duracaoMs: performance.now() - t0 });
    return r;
  } catch (e) {
    registro.chamada({ mensagens, opcoes, resultado: null, duracaoMs: performance.now() - t0, erro: e });
    throw e;
  } finally {
    ocupado = false;
  }
}

async function gerar(mensagens, opcoes = {}) {
  // pensar simulado: pede o raciocínio em <think> no próprio prompt
  if (opcoes.pensar && carregado && carregado.pensar !== 'nativo') {
    mensagens = mensagens.map((m, i) => (i === 0 && m.role === 'system' ? { ...m, content: `${m.content}\n\n${PENSAR_PROMPT}` } : m));
    if (mensagens[0]?.role !== 'system') mensagens = [{ role: 'system', content: PENSAR_PROMPT }, ...mensagens];
    opcoes = { ...opcoes, maxTokens: (opcoes.maxTokens || 1024) + 600 };
  }
  if (!nativo) return demo(mensagens, opcoes.aoToken, opcoes);
  const r = carregado?.motor === 'litert' ? await gerarLitert(mensagens, opcoes) : await gerarLlama(mensagens, opcoes);
  // modelos que pensam sozinhos (LFM2.5 2.6B) gastavam todos os tokens no <think> e a resposta saía vazia:
  // tenta de novo uma vez, com mais espaço e pedindo resposta direta
  if (!opcoes.pensar && !opcoes._semPensar && !String(r?.texto || '').trim() && String(r?.pensamento || '').length > 20 && !r?.parado) {
    console.warn('[motor] resposta vazia (só pensamento); tentando de novo sem pensar');
    const direto = 'Responda direto, sem pensar em voz alta e sem a tag <think>.';
    const msgs = mensagens[0]?.role === 'system'
      ? mensagens.map((m, i) => (i === 0 ? { ...m, content: `${m.content}\n\n${direto}` } : m))
      : [{ role: 'system', content: direto }, ...mensagens];
    return gerar(msgs, { ...opcoes, _semPensar: true, maxTokens: (opcoes.maxTokens || 1024) + 900 });
  }
  return r;
}

let seqLitert = 0;
/** Gemma 4 pelo LiteRT-LM: o sistema vira systemInstruction, o meio vira histórico e a última mensagem é enviada. */
async function gerarLitert(mensagens, { maxTokens = 1024, temperatura = 0.6, aoToken, aoPensamento, imagens = [], audios = [], pensar = false, amostra = {}, dicaPensar = '' } = {}) {
  const id = `g${++seqLitert}`;
  let sistema = mensagens.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  if (pensar && dicaPensar) sistema += `\n\n${dicaPensar}`;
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
    const sp = separarPensamento(d.texto);
    if (d.pensamento || sp.pensamento) aoPensamento?.(d.pensamento || sp.pensamento);
    aoToken?.(sp.resposta);
  });
  try {
    // modelos que sempre raciocinam (Qwen3 Thinking) ganham espaço para o pensamento mesmo com o Think desligado
    const nativoPensa = (pensar || !!carregado?.sempre) && carregado?.pensar === 'nativo';
    const r = await Nativo.litertGerar({
      id, sistema, historico, mensagem: ultima?.content || '', temperatura, maxTokens: maxTokens + (nativoPensa ? 1500 : 0), imagens, audios,
      pensar: nativoPensa, topK: amostra.topK || 64, topP: amostra.topP ?? 0.95, semente: amostra.semente || 0, repeticao: amostra.repeticao || 1,
    });
    const sp = separarPensamento(r.texto);
    const texto = sp.resposta;
    const pensamento = (r.pensamento || sp.pensamento || '').trim();
    const seg = (performance.now() - inicio) / 1000;
    // medida do próprio motor (só a geração, sem a leitura do prompt); sem ela, estimativa
    const md = r.medida;
    if (md?.geracao > 0) return { texto, pensamento, tokens: md.tokensSaida, porSegundo: md.geracao, leitura: md.leitura, tokensEntrada: md.tokensEntrada, primeiroToken: md.primeiroToken, parado: !!r.parado, partes };
    const tokens = Math.round((texto.length + pensamento.length) / 4);
    return { texto, pensamento, tokens, porSegundo: tokens / seg, parado: !!r.parado, partes };
  } finally {
    ouvinte.remove();
  }
}

async function gerarLlama(mensagens, { maxTokens = 1024, temperatura = 0.6, aoToken, aoPensamento, pensar = false, amostra = {} } = {}) {
  if (!ctx) throw new Error('Nenhum modelo carregado. Abra os Ajustes e baixe um modelo.');
  // Qwen3 híbrido: com "pensar" ligado tira o bloco <think> vazio que desliga o raciocínio
  const formato = pensar && carregado.formato === 'chatml-sem-pensar' ? 'chatml' : carregado.formato;
  const params = {
    prompt: montarPrompt(formato, mensagens),
    n_predict: maxTokens + (pensar && carregado.pensar === 'nativo' ? 1500 : 0),
    temperature: temperatura,
    top_p: amostra.topP ?? 0.9,
    top_k: amostra.topK || 40,
    min_p: amostra.minP ?? 0.05,
    penalty_repeat: amostra.repeticao || 1.05,
    ...(amostra.semente ? { seed: amostra.semente } : {}),
    stop: ['<|im_end|>', '<end_of_turn>', '<|endoftext|>'],
  };
  let acumulado = '';
  const inicio = performance.now();
  let tokens = 0;
  const cb = (d) => {
    if (!d?.token) return;
    tokens++;
    acumulado += d.token;
    const sp = separarPensamento(acumulado);
    if (sp.pensamento) aoPensamento?.(sp.pensamento);
    aoToken?.(sp.resposta);
  };
  // sem response_format: a gramática JSON de reserva do plugin 0.1.5 não aceita listas, então o
  // planejador pede JSON no texto e o agente lê com tolerância
  const r = await ctx.completion(params, cb);
  const sp = separarPensamento(r?.content || r?.text || acumulado);
  const texto = sp.resposta;
  const seg = (performance.now() - inicio) / 1000;
  return { texto, pensamento: sp.pensamento, tokens: r?.timings?.predicted_n || tokens, porSegundo: r?.timings?.predicted_per_second || tokens / seg, parado: !!r?.stopped_word || !!r?.interrupted, tokensEntrada: r?.timings?.prompt_n || 0, leitura: r?.timings?.prompt_per_second || 0 };
}

export async function parar() {
  if (ctx) await ctx.stopCompletion().catch(() => {});
  if (carregado?.motor === 'litert' && nativo) await Nativo.litertParar().catch(() => {});
  demoParar = true;
}

/* ------------------------------ demonstração (navegador) ------------------------------ */

let demoParar = false;
async function demo(mensagens, aoToken, opcoes = {}) {
  globalThis.__ultimoPrompt = mensagens; // para inspeção nos testes do navegador
  demoParar = false;
  const sistema = mensagens[0]?.content || '';
  const ultima = mensagens[mensagens.length - 1]?.content || '';
  let texto;
  if (/planejador/i.test(sistema)) {
    texto = JSON.stringify({ pesquisar: true, consultas: [ultima.slice(0, 60), `${ultima.slice(0, 40)} reddit`] });
    return { texto, tokens: 20, porSegundo: 30 };
  }
  if (/TRANSCRITOR/.test(sistema)) return { texto: 'Oi, tudo bem? Passando para lembrar da reunião amanhã às nove horas, no escritório.', tokens: 20, porSegundo: 30 };
  if (/AÇÕES no celular/.test(sistema)) {
    const t = ultima.toLowerCase();
    const amanha = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const j = /reuniao amanha/.test(t) ? { acao: 'lembrete', texto: 'Reunião com o cliente', data: new Date(Date.now() + 864e5).toISOString().slice(0, 10), hora: '15:00', repetir: 'nao', categoria: 'Trabalho' }
      : /lembra que eu/.test(t) ? { acao: 'memorizar', texto: 'Tem um Galaxy S26 Ultra' }
      : /o que voce sabe|o que você sabe/.test(t) ? { acao: 'memoria' }
      : /conversamos|a gente conversou|tinha gostado/.test(t) ? { acao: 'buscar_conversas', busca: 'fone' }
      : /foto/.test(t) ? { acao: 'buscar_foto', busca: 'controle do ar-condicionado' }
      : /lanterna/.test(t) ? { acao: 'lanterna', ligar: !/deslig/.test(t) }
      : /bateria/.test(t) ? { acao: 'estado_celular' }
      : /notifica|perdi/.test(t) ? { acao: 'notificacoes', horas: 24 }
      : /traduz/.test(t) ? { acao: 'traduzir', texto: 'Good morning, how are you?', para: 'português' }
      : /wi-?fi/.test(t) ? { acao: 'painel', qual: 'wifi' }
      : /volume/.test(t) ? { acao: 'volume', nivel: '60', canal: 'midia' }
      : /anota|guarda que/.test(t) ? { acao: 'nota', texto: 'Comprar um filtro de linha para o escritório', categoria: 'Compras' }
      : /me lembra|me avisa/.test(t) ? { acao: 'lembrete', texto: 'Verificar o inversor solar', data: amanha, hora: '09:00', repetir: /todo/.test(t) ? 'mensal' : 'nao', categoria: 'Casa' }
      : /pendente|anotei sobre/.test(t) ? (/anotei sobre/.test(t) ? { acao: 'buscar_nota', busca: 'filtro de linha' } : { acao: 'pendencias' })
      : /acorda|alarme/.test(t) ? { acao: 'alarme', hora: 6, minuto: 30, rotulo: '', dias: [2, 3, 4, 5, 6] }
      : /manda|mensagem/.test(t) ? { acao: 'mensagem', para: 'Djeison', texto: 'Chego às 19h!', app: 'whatsapp' }
        : /tenho/.test(t) ? { acao: 'agenda', de: new Date().toISOString().slice(0, 10), ate: new Date().toISOString().slice(0, 10) }
          : /numero|número/.test(t) ? { acao: 'contato', nome: 'João' } : { acao: 'nenhuma' };
    return { texto: JSON.stringify(j), tokens: 20, porSegundo: 30 };
  }
  if (/identifica o que aparece em fotos/i.test(sistema)) {
    texto = JSON.stringify({ descricao: 'Pedaços ovais com casca marrom-escura e miolo claro, num pote rosa.', hipoteses: [{ nome: 'castanha-do-pará', ingles: 'brazil nut', porque: 'casca escura e miolo branco' }, { nome: 'batata assada', ingles: 'roasted potato', porque: 'tom dourado' }, { nome: 'amêndoa', ingles: 'almond', porque: 'formato oval' }] });
    return { texto, tokens: 40, porSegundo: 30 };
  }
  const fontes = (sistema.match(/^\[\d+\]/gm) || []).length;
  texto = fontes
    ? `## Resumo\n\nModo de **demonstração** no navegador: aqui entraria a resposta do modelo local, usando as ${fontes} fontes lidas [1][2].\n\n- Primeiro ponto, com citação [1]\n- Segundo ponto, segundo a comunidade [2]\n\n**Conclusão:** no celular, o modelo local escreve esta parte.`
    : 'Olá! Este é o **modo de demonstração** do AuGPT no navegador. No celular, o modelo local responde aqui.';
  if (opcoes.pensar) texto = `<think>O usuário quer saber isso. Vou organizar os pontos principais e responder direto.</think>${texto}`;
  let saida = '';
  for (const parte of texto.split(/(\s+)/)) {
    if (demoParar) break;
    saida += parte;
    const sp = separarPensamento(saida);
    if (sp.pensamento) opcoes.aoPensamento?.(sp.pensamento);
    aoToken?.(sp.resposta);
    await new Promise((r) => setTimeout(r, 18));
  }
  const sp = separarPensamento(saida);
  return { texto: sp.resposta, pensamento: sp.pensamento, tokens: saida.split(/\s+/).length, porSegundo: 22 };
}

/* ------------------------------ teste de velocidade ------------------------------ */

const TEXTO_TESTE = 'Explique com detalhes, em vários parágrafos, como funciona um processador de celular: núcleos, cache, GPU, NPU, consumo de energia, aquecimento e por que alguns aparelhos ficam mais lentos com o tempo. '.repeat(6);

/**
 * Mede leitura (prefill) e geração (decode) de um modelo, como o AI Edge Gallery.
 * Gemma 4: teste nativo do LiteRT-LM. llama.cpp: uma geração fixa com as medidas do motor.
 * Devolve { rodadas: [{ leitura, geracao, primeiroToken, inicio }], media }.
 */
export async function testarVelocidade(m, { gpu = true, mtp = 'desligado', entrada = 256, saida = 256, rodadas = 3, threads = 6, aoProgresso } = {}) {
  const media = (l) => {
    const campos = ['leitura', 'geracao', 'primeiroToken', 'inicio'];
    const o = {};
    for (const c of campos) {
      const v = l.map((x) => x[c]).filter((x) => x > 0);
      o[c] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
    }
    return o;
  };
  if (!nativo) {
    const l = [];
    for (let i = 0; i < rodadas; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const x = mtp !== 'desligado' ? 1.9 : 1;
      l.push({ leitura: 1500 + Math.random() * 100, geracao: (36 + Math.random() * 2) * x, primeiroToken: 0.19, inicio: 2.1 });
      aoProgresso?.(i + 1, rodadas);
    }
    return { rodadas: l, media: media(l), backend: gpu ? 'gpu' : 'cpu' };
  }
  await descarregar();
  if (m.motor === 'litert') {
    const ouv = await Nativo.addListener('benchProgresso', (d) => aoProgresso?.(d.feitas, d.total));
    try {
      const r = await Nativo.litertBenchmark({ caminho: await uri(m.arquivo), gpu, mtp, entrada, saida, rodadas });
      const l = Array.from(r.rodadas || []);
      return { rodadas: l, media: media(l), backend: r.backend };
    } finally {
      ouv.remove();
    }
  }
  // llama.cpp: o bench do plugin não existe no Android, então mede uma geração de verdade
  const inicioCarga = performance.now();
  await carregar(m, { threads, contexto: 2048 });
  const inicio = (performance.now() - inicioCarga) / 1000;
  const l = [];
  for (let i = 0; i < rodadas; i++) {
    const t0 = performance.now();
    let primeiro = 0;
    const r = await ctx.completion({ prompt: montarPrompt(carregado.formato, [{ role: 'user', content: TEXTO_TESTE }]), n_predict: Math.min(saida, 256), temperature: 0.6, top_k: 40 }, () => { if (!primeiro) primeiro = (performance.now() - t0) / 1000; });
    l.push({ leitura: r?.timings?.prompt_per_second || 0, geracao: r?.timings?.predicted_per_second || 0, primeiroToken: primeiro, inicio: i === 0 ? inicio : 0 });
    aoProgresso?.(i + 1, rodadas);
  }
  await descarregar();
  return { rodadas: l, media: media(l), backend: 'cpu' };
}
