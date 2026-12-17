/**
 * Gaveta lateral com as conversas: busca, agrupadas por data, renomear, exportar e apagar.
 */
import { $, ICONES, aviso } from '../estado.js';
import { esc } from '../md.js';
import * as conv from '../conversas.js';

let acoes = {}; // abrirConversa(id), novaConversa(), atualId()
export const configurarGaveta = (a) => { acoes = a; };

export const gavetaAberta = () => !$('gaveta').hidden;

function grupo(ts) {
  const d = new Date(ts);
  const hoje = new Date();
  const inicioHoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()).getTime();
  if (ts >= inicioHoje) return 'Hoje';
  if (ts >= inicioHoje - 864e5) return 'Ontem';
  if (ts >= inicioHoje - 7 * 864e5) return 'Últimos 7 dias';
  return d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
}

async function desenhar(itens) {
  const lista = $('gavetaLista');
  if (!itens.length) {
    lista.innerHTML = `<p class="sx-nota">${$('gavetaBusca').value ? 'Nada encontrado.' : 'As conversas aparecem aqui.'}</p>`;
    return;
  }
  let html = '';
  let ultimo = '';
  for (const c of itens) {
    const g = grupo(c.atualizada);
    if (g !== ultimo) { html += `<div class="grupo">${g}</div>`; ultimo = g; }
    html += `<div class="item-conversa ${c.id === acoes.atualId?.() ? 'atual' : ''}" data-id="${c.id}">
      <button class="abrir" type="button">${esc(c.titulo)}</button>
      <button class="icone mini" data-acao="menu" type="button" aria-label="Opções">⋯</button>
    </div>`;
  }
  lista.innerHTML = html;
}

export async function abrirGaveta() {
  $('gaveta').hidden = false;
  $('gavetaBusca').value = '';
  await desenhar(conv.lista());
}
export const fecharGaveta = () => { $('gaveta').hidden = true; };

$('btnGaveta').onclick = abrirGaveta;
$('gaveta').addEventListener('click', (e) => { if (e.target.dataset.fecharGaveta !== undefined) fecharGaveta(); });
$('gavetaNova').onclick = () => { fecharGaveta(); acoes.novaConversa?.(); };

let tBusca = 0;
$('gavetaBusca').oninput = (e) => {
  clearTimeout(tBusca);
  tBusca = setTimeout(async () => desenhar(await conv.buscar(e.target.value)), 250);
};

$('gavetaLista').onclick = async (e) => {
  const item = e.target.closest('.item-conversa');
  if (!item) return;
  const id = item.dataset.id;
  if (e.target.closest('.abrir')) { fecharGaveta(); return acoes.abrirConversa?.(id); }
  if (e.target.closest('[data-acao="menu"]')) {
    // menu simples embaixo do item
    const aberto = item.nextElementSibling?.classList.contains('menu-conversa');
    document.querySelectorAll('.menu-conversa').forEach((m) => m.remove());
    if (aberto) return;
    const menu = document.createElement('div');
    menu.className = 'menu-conversa';
    menu.innerHTML = `<button data-m="renomear" type="button">${ICONES.lapis} Renomear</button>
      <button data-m="exportar" type="button">${ICONES.copiar} Copiar como texto</button>
      <button data-m="apagar" class="perigo" type="button">${ICONES.lixo} Apagar</button>`;
    item.after(menu);
    menu.onclick = async (ev) => {
      const m = ev.target.closest('[data-m]')?.dataset.m;
      if (m === 'renomear') {
        const atual = conv.lista().find((c) => c.id === id)?.titulo || '';
        const novo = prompt('Nome da conversa', atual);
        if (novo != null) await conv.renomear(id, novo);
      }
      if (m === 'exportar') {
        const c = await conv.abrir(id);
        await navigator.clipboard?.writeText(conv.paraMarkdown(c)).catch(() => {});
        aviso('Conversa copiada (Markdown)');
      }
      if (m === 'apagar') {
        if (!confirm('Apagar esta conversa?')) return;
        await conv.apagar(id);
        if (id === acoes.atualId?.()) acoes.novaConversa?.();
      }
      await desenhar(await conv.buscar($('gavetaBusca').value));
    };
  }
};
