/**
 * Folha que sobe de baixo, com páginas empilhadas (Ajustes → Modelos → …).
 * Voltar (botão do topo ou o voltar do Android) desempilha; na primeira página, fecha.
 * Uma página: { titulo, desenhar(el), aoSair?() }.
 */
import { $, ICONES } from '../estado.js';

const pilha = [];

export const folhaAberta = () => !$('folha').hidden;

function render() {
  const p = pilha[pilha.length - 1];
  if (!p) return fecharFolha();
  $('folhaTitulo').textContent = p.titulo;
  const voltar = $('folhaVoltar');
  // padrão do Android: seta de voltar no canto (na primeira página ela fecha)
  voltar.innerHTML = ICONES.voltar;
  voltar.setAttribute('aria-label', pilha.length > 1 ? 'Voltar' : 'Fechar');
  const el = $('folhaConteudo');
  el.innerHTML = '';
  el.scrollTop = 0;
  $('folhaCorpo').scrollTop = 0;
  p.desenhar(el);
}

export function abrirFolha(pagina) {
  while (pilha.length) pilha.pop().aoSair?.();
  pilha.push(pagina);
  $('folha').hidden = false;
  render();
  window.dispatchEvent(new CustomEvent('augpt-folha', { detail: pagina }));
}

export function empurrar(pagina) {
  if (!folhaAberta()) return abrirFolha(pagina);
  pilha.push(pagina);
  render();
}

export function voltarFolha() {
  pilha.pop()?.aoSair?.();
  if (pilha.length) render(); else fecharFolha();
}

export function fecharFolha() {
  while (pilha.length) pilha.pop().aoSair?.();
  $('folha').hidden = true;
  window.dispatchEvent(new CustomEvent('augpt-folha', { detail: null }));
}

/** Redesenha a página do topo (ex.: depois de baixar um modelo), mantendo a rolagem. */
export function redesenharFolha() {
  if (!folhaAberta() || !pilha.length) return;
  const corpo = $('folhaCorpo');
  const y = corpo.scrollTop;
  const el = $('folhaConteudo');
  // não limpa antes: cada página troca o conteúdo de uma vez quando termina (sem quadro vazio = sem piscar)
  const r = pilha[pilha.length - 1].desenhar(el);
  corpo.scrollTop = y;
  Promise.resolve(r).then(() => { corpo.scrollTop = y; }).catch(() => {});
}

export const paginaAtual = () => pilha[pilha.length - 1] || null;

$('folhaVoltar').onclick = voltarFolha;
$('folha').addEventListener('click', (e) => { if (e.target.dataset.fechar !== undefined) fecharFolha(); });
