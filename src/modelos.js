/**
 * Modelos que o app oferece para baixar. Dois motores:
 *  - motor 'litert' (.litertlm): LiteRT-LM do Google, com GPU — Gemma 4, LFM2.5, Qwen3.5 e Qwen3 Thinking.
 *    O arquivo já traz o formato de conversa e o canal de pensamento ("thought") de cada modelo.
 *  - motor padrão (.gguf): llama.cpp do plugin llama-cpp-capacitor 0.1.5, só CPU (qwen3, gemma3n, lfm2).
 *
 * O Qwen 3.5 roda pelo LiteRT-LM (versões convertidas pela litert-community); no llama.cpp do plugin ainda não.
 */
const HF = 'https://huggingface.co';

/** Arquivos de versões antigas do catálogo (apagados na abertura para não ocupar espaço à toa). */
export const ARQUIVOS_ANTIGOS = ['minicpm_wi4b32_wi8_afp32_gpu_opt.litertlm'];

export const MODELOS = [
  {
    id: 'gemma4-e4b',
    visao: true, // entende imagens (Gemma 4 multimodal)
    audio: true, // entende áudio (fala, sons)
    nome: 'Gemma 4 E4B',
    desc: 'O mais capaz na GPU (LiteRT-LM): lê as fontes da pesquisa bem mais rápido.',
    arquivo: 'gemma-4-E4B-it.litertlm',
    url: `${HF}/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm`,
    gb: 3.66,
    motor: 'litert',
  },
  {
    id: 'gemma4-e2b',
    visao: true, // entende imagens (Gemma 4 multimodal)
    audio: true, // entende áudio (fala, sons)
    nome: 'Gemma 4 E2B',
    desc: 'Versão menor do Gemma 4 na GPU. Mais rápida, um pouco menos precisa.',
    arquivo: 'gemma-4-E2B-it.litertlm',
    url: `${HF}/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm`,
    gb: 2.59,
    motor: 'litert',
  },
  {
    id: 'lfm25-2.6b',
    nome: 'LFM2.5 2.6B',
    desc: 'Liquid AI na GPU: lê o prompt rápido (bom para pesquisa) e tem modo de pensar. Novo no app.',
    arquivo: 'LFM2.5-2.6B_int4_v0200.litertlm',
    url: `${HF}/litert-community/LFM2.5-2.6B/resolve/main/LFM2.5-2.6B_int4_v0200.litertlm`,
    gb: 1.67,
    motor: 'litert',
    mtp: false, // sem drafter MTP
    pensa: true,
  },
  {
    id: 'qwen35-4b',
    nome: 'Qwen3.5 4B',
    desc: 'Mais inteligente da família do seu Qwen do PC, na GPU. Ótimo com Think; lento para ler pesquisas longas.',
    arquivo: 'Qwen3.5-4B_mixed_int4_gpu_composite_v0200.litertlm',
    url: `${HF}/litert-community/Qwen3.5-4B/resolve/main/Qwen3.5-4B_mixed_int4_gpu_composite_v0200.litertlm`,
    gb: 2.7,
    motor: 'litert',
    mtp: false,
    pensa: true,
  },
  {
    id: 'qwen3-4b-thinking',
    nome: 'Qwen3 4B Thinking',
    desc: 'Sempre raciocina antes de responder (GPU). Para matemática, lógica e problemas; mais lento.',
    arquivo: 'Qwen3-4B-Thinking-2507.litertlm',
    url: `${HF}/litert-community/Qwen3-4B-Thinking-2507/resolve/main/model.litertlm`,
    gb: 2.48,
    motor: 'litert',
    mtp: false,
    pensa: 'sempre', // não dá para desligar: o raciocínio aparece no bloco "Pensamento"
  },
  // ---- leves: assistentes do dia a dia (lembretes, notas, ações no celular, conversa rápida) ----
  {
    id: 'qwen35-2b',
    leve: true,
    ctxMax: 4096, // o arquivo tem cache de 4096 tokens
    backend: 'cpu', // no Android a ficha recomenda o processador: inicia em ~19 s (GPU ~90 s) e gera um pouco mais rápido
    nome: 'Qwen3.5 2B',
    desc: 'Leve para o dia a dia: conversa, lembretes e comandos do celular, em bom português. Roda no processador (é mais rápido assim). Fraco em pesquisa longa.',
    arquivo: 'Qwen3.5-2B_int8.litertlm',
    url: `${HF}/litert-community/Qwen3.5-2B/resolve/main/Qwen3.5-2B_int8.litertlm`,
    gb: 2.12,
    motor: 'litert',
    mtp: false,
  },
  {
    id: 'lfm25-1.2b',
    leve: true,
    ctxMax: 4096, // o arquivo tem cache de 4096 tokens
    nome: 'LFM2.5 1.2B',
    desc: 'Muito rápido na GPU: respostas curtas e comandos. Substitui o LFM2 1.2B antigo.',
    arquivo: 'LFM2.5-1.2B-Instruct_int4_gpu.litertlm',
    url: `${HF}/litert-community/LFM2.5-1.2B-Instruct/resolve/main/LFM2.5-1.2B-Instruct_int4_gpu.litertlm`,
    gb: 0.74,
    motor: 'litert',
    mtp: false,
  },
  {
    id: 'minicpm5-1b',
    leve: true,
    ctxMax: 4096,
    nome: 'MiniCPM5 1B',
    desc: 'Experimental: nos testes às vezes repete a pergunta em vez de responder (o formato de conversa do arquivo não bate). Prefira o LFM2.5 1.2B.',
    // a versão da litert-community tem só 1024 tokens de entrada (não cabe o pedido do AuGPT): esta tem 4096
    arquivo: 'MiniCPM5-1B-4k.litertlm',
    url: `${HF}/Tdamre/MiniCPM5-1B-litert-lm/resolve/main/MiniCPM5-1B.litertlm`,
    gb: 1.1,
    motor: 'litert',
    mtp: false,
  },
  {
    id: 'lfm25-vl-450m',
    leve: true,
    ctxMax: 4096, // o arquivo tem cache de 4096 tokens
    visao: true,
    visaoCpu: true, // o codificador de imagem dele falha na GPU (trava ao criar a conversa): roda no processador
    nome: 'LFM2.5-VL 450M',
    desc: 'Minúsculo e vê imagens: ler texto numa foto ou descrever algo rápido sem carregar o Gemma.',
    arquivo: 'LFM2.5-VL-450M_int4_fixB_v0200.litertlm',
    url: `${HF}/litert-community/LFM2.5-VL-450M/resolve/main/LFM2.5-VL-450M_int4_fixB_v0200.litertlm`,
    gb: 0.42,
    motor: 'litert',
    mtp: false,
  },
  {
    id: 'qwen3-4b',
    nome: 'Qwen3 4B Instruct',
    desc: 'Bom em pesquisa e português. Roda no processador (llama.cpp).',
    arquivo: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    formato: 'chatml',
    url: `${HF}/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf`,
    gb: 2.5,
  },
  {
    id: 'qwen3-8b',
    nome: 'Qwen3 8B',
    desc: 'Mais inteligente, cerca de 2× mais lento. Cabe na RAM do S26 Ultra.',
    arquivo: 'Qwen3-8B-Q4_K_M.gguf',
    formato: 'chatml-sem-pensar', // Qwen3 híbrido: bloco <think> vazio desliga o raciocínio
    url: `${HF}/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf`,
    gb: 5.03,
  },
  {
    id: 'gemma3n-e4b',
    nome: 'Gemma 3n E4B',
    desc: 'Modelo do Google feito para celular. Boa alternativa ao Qwen.',
    arquivo: 'gemma-3n-E4B-it-Q4_K_M.gguf',
    formato: 'gemma',
    url: `${HF}/unsloth/gemma-3n-E4B-it-GGUF/resolve/main/gemma-3n-E4B-it-Q4_K_M.gguf`,
    gb: 4.54,
  },
  {
    id: 'lfm2-1.2b',
    nome: 'LFM2 1.2B',
    desc: 'Versão antiga no processador (llama.cpp). Prefira o LFM2.5 1.2B, que roda na GPU.',
    arquivo: 'LFM2-1.2B-Q4_K_M.gguf',
    formato: 'chatml',
    url: `${HF}/LiquidAI/LFM2-1.2B-GGUF/resolve/main/LFM2-1.2B-Q4_K_M.gguf`,
    gb: 0.73,
  },
];

/** Modelo a partir de uma URL .gguf colada pelo usuário. */
export function modeloDaUrl(url) {
  const limpa = String(url || '').trim();
  if (!/^https:\/\/.+\.(gguf|litertlm)(\?.*)?$/i.test(limpa)) return null;
  const arquivo = decodeURIComponent(limpa.split('?')[0].split('/').pop());
  return {
    id: `url-${arquivo.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    nome: arquivo.replace(/\.(gguf|litertlm)$/i, ''),
    desc: 'Adicionado por URL.',
    arquivo,
    url: limpa.replace('/blob/', '/resolve/'),
    gb: null,
    personalizado: true,
    motor: /\.litertlm$/i.test(arquivo) ? 'litert' : 'llama',
    formato: /gemma/i.test(arquivo) ? 'gemma' : /qwen3-(0\.6|1\.7|4|8|14|32)b(?!.*(instruct|2507))/i.test(arquivo) ? 'chatml-sem-pensar' : 'chatml',
  };
}

/**
 * Monta o prompt no formato de conversa do modelo. Feito aqui porque a formatação do plugin
 * (llama-cpp-capacitor 0.1.5) está quebrada no Android: o lado nativo não informa os chatTemplates.
 */
export function montarPrompt(formato, mensagens) {
  if (formato === 'gemma') {
    // o Gemma não tem papel "system": vai junto com a primeira mensagem do usuário
    const sistema = mensagens.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    let out = '';
    let primeira = true;
    for (const m of mensagens.filter((x) => x.role !== 'system')) {
      const papel = m.role === 'assistant' ? 'model' : 'user';
      const texto = primeira && papel === 'user' && sistema ? `${sistema}\n\n${m.content}` : m.content;
      if (papel === 'user') primeira = false;
      out += `<start_of_turn>${papel}\n${texto}<end_of_turn>\n`;
    }
    return `${out}<start_of_turn>model\n`;
  }
  // ChatML (Qwen3, LFM2 e a maioria dos .gguf)
  let out = '';
  for (const m of mensagens) out += `<|im_start|>${m.role}\n${m.content}<|im_end|>\n`;
  out += '<|im_start|>assistant\n';
  if (formato === 'chatml-sem-pensar') out += '<think>\n\n</think>\n\n';
  return out;
}
