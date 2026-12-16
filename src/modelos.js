/**
 * Modelos que o app oferece para baixar. Dois motores:
 *  - motor 'litert' (.litertlm): LiteRT-LM do Google, com GPU — usado pelo Gemma 4.
 *  - motor padrão (.gguf): llama.cpp do plugin llama-cpp-capacitor 0.1.5, só CPU (qwen3, gemma3n, lfm2).
 *
 * O Qwen 3.5 (o 9B que você usa no PC) ainda NÃO roda aqui: a arquitetura dele é mais nova que o llama.cpp do
 * plugin. Quando o plugin atualizar, basta acrescentar uma linha nesta lista (ou colar a URL nos Ajustes).
 */
const HF = 'https://huggingface.co';

export const MODELOS = [
  {
    id: 'gemma4-e4b',
    nome: 'Gemma 4 E4B',
    desc: 'Recomendado. Roda na GPU (LiteRT-LM): lê as fontes da pesquisa bem mais rápido.',
    arquivo: 'gemma-4-E4B-it.litertlm',
    url: `${HF}/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm`,
    gb: 3.66,
    motor: 'litert',
  },
  {
    id: 'gemma4-e2b',
    nome: 'Gemma 4 E2B',
    desc: 'Versão menor do Gemma 4 na GPU. Mais rápida, um pouco menos precisa.',
    arquivo: 'gemma-4-E2B-it.litertlm',
    url: `${HF}/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm`,
    gb: 2.59,
    motor: 'litert',
  },
  {
    id: 'qwen3-4b',
    nome: 'Qwen3 4B Instruct',
    desc: 'Bom em pesquisa e português. Roda no processador (llama.cpp).',
    arquivo: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    url: `${HF}/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf`,
    gb: 2.5,
  },
  {
    id: 'qwen3-8b',
    nome: 'Qwen3 8B',
    desc: 'Mais inteligente, cerca de 2× mais lento. Cabe na RAM do S26 Ultra.',
    arquivo: 'Qwen3-8B-Q4_K_M.gguf',
    url: `${HF}/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf`,
    gb: 5.03,
  },
  {
    id: 'gemma3n-e4b',
    nome: 'Gemma 3n E4B',
    desc: 'Modelo do Google feito para celular. Boa alternativa ao Qwen.',
    arquivo: 'gemma-3n-E4B-it-Q4_K_M.gguf',
    url: `${HF}/unsloth/gemma-3n-E4B-it-GGUF/resolve/main/gemma-3n-E4B-it-Q4_K_M.gguf`,
    gb: 4.54,
  },
  {
    id: 'lfm2-1.2b',
    nome: 'LFM2 1.2B',
    desc: 'Muito rápido, para conversa rápida. Fraco como cérebro das pesquisas.',
    arquivo: 'LFM2-1.2B-Q4_K_M.gguf',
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
  };
}
