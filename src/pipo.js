/**
 * Pipo: o orbe com olhos do AuGPT reage ao que está acontecendo — pensa, procura, lê, escreve,
 * fica feliz ao terminar, se assusta com erro e cochila quando o app fica parado.
 * Tudo por CSS: <body data-pipo="…"> muda os olhos e o movimento de todos os .orbe.
 */
let humor = 'neutro';
let volta = 0;
let sono = 0;

const POR_ETAPA = {
  entender: 'pensando', planejar: 'pensando', acoes: 'pensando', descrever: 'lendo', ocr: 'lendo',
  buscar: 'pesquisando', pesquisar: 'pesquisando', consultas: 'pesquisando', galeria: 'pesquisando', conversas: 'pesquisando', notas: 'pesquisando',
  ler: 'lendo', paginas: 'lendo', trechos: 'lendo', documentos: 'lendo', biblioteca: 'lendo', conferir: 'pensando', transcrever: 'ouvindo', audio: 'ouvindo',
  escrever: 'escrevendo', traduzir: 'escrevendo', tarefas: 'escrevendo', notificacoes: 'lendo',
};

function aplicar(h) {
  humor = h;
  document.body.dataset.pipo = h;
}

/** Muda o humor; com `por` (ms), volta para o neutro depois. */
export function sentir(h, por = 0) {
  clearTimeout(volta);
  aplicar(h);
  acordar(false);
  if (por) volta = setTimeout(() => aplicar('neutro'), por);
}

/** Etapas do cockpit viram humor. */
export function etapa(nome) {
  const h = POR_ETAPA[nome] || (/busc|pesq/.test(nome) ? 'pesquisando' : /le|trecho|doc/.test(nome) ? 'lendo' : null);
  if (h && h !== humor) sentir(h);
}

export const terminou = () => sentir('feliz', 1800);
export const errou = () => sentir('erro', 2200);
export const atual = () => humor;

/** Parado por 90 s: cochila. Qualquer toque acorda. */
function acordar(reagendar = true) {
  clearTimeout(sono);
  if (humor === 'dormindo') aplicar('neutro');
  sono = setTimeout(() => { if (humor === 'neutro') aplicar('dormindo'); }, 90000);
  if (reagendar && humor === 'neutro') {
    // de vez em quando olha para um lado
    if (Math.random() < 0.15) { aplicar('curioso'); setTimeout(() => humor === 'curioso' && aplicar('neutro'), 1400); }
  }
}

export function iniciar() {
  aplicar('neutro');
  ['pointerdown', 'keydown'].forEach((e) => document.addEventListener(e, () => acordar(), { passive: true }));
  acordar();
}
