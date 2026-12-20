/**
 * Combinado entre o agente e a tela: cada etapa e os campos que a tela usa.
 * O agente chama ui.etapa(nome, dados); a tela (main.js) desenha a linha do "Pensando…".
 * Os testes (testes/etapas.test.mjs) conferem que toda chamada no código manda estes campos.
 */
export const ETAPAS = {
  entender: ['tipo'],
  buscar: ['consultas'],
  trechos: ['modelo'],
  conferir: [],
  ler: ['paginas'],
  pagina: ['url'],
  documentos: ['nomes'],
  ver: ['imagens'],
  observar: [],
  acao: [],
  biblioteca: ['nomes'],
  bibliotecaAchou: [],
  bibliotecaNada: [],
  parte: ['i', 'n'],
  trocaVisao: ['nome'],
  reforco: ['nome'],
  ouvir: ['nomes'],
  youtube: ['texto'],
  transcrever: ['i', 'n'],
  ocr: ['texto'],
  agenda: [],
  hipoteses: ['nomes'],
  referencias: [],
  comparar: [],
  escrever: [],
  tarefas: [],
  imagens: [],
  notas: [],
  conversas: [],
  traduzir: [],
  notificacoes: [],
  descrever: [],
};

/** Falta algum campo? (a tela usa isto para não quebrar a resposta por causa de um passo mal enviado) */
export function faltando(nome, dados) {
  const campos = ETAPAS[nome];
  if (!campos) return [];
  return campos.filter((c) => dados == null || dados[c] == null);
}
