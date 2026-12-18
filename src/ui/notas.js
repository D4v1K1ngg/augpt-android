/**
 * Tela de Notas e lembretes: pendentes, todas e feitas; busca pelo sentido; criar e editar
 * (texto, categoria, lembrete com repetição); Resumo do dia.
 */
import { $, aviso, cfg, ouvir, ICONES } from '../estado.js';
import { esc } from '../md.js';
import * as notas from '../notas.js';
import { Sistema, nativo } from '../sistema.js';
import { abrirFolha, empurrar, voltarFolha, folhaAberta, paginaAtual, redesenharFolha, fecharFolha } from './folha.js';

let aba = 'pendentes';
let busca = '';
let resultadoBusca = null;
let ouvindo = false;

const doisDigitos = (n) => String(n).padStart(2, '0');
const paraInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}T${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`; };

function itemNota(n) {
  const atrasado = n.lembrete && !n.feito && n.lembrete.quando < Date.now() && (!n.lembrete.repetir || n.lembrete.repetir === 'nao');
  return `<div class="nota ${n.feito ? 'feita' : ''}" data-nota="${n.id}">
    <button class="nota-check" data-check="${n.id}" type="button" aria-label="${n.feito ? 'Desmarcar' : 'Marcar como feita'}">${n.feito ? '✓' : ''}</button>
    <div class="nota-corpo">
      <p>${esc(n.texto)}</p>
      <small><span class="nota-cat">${esc(n.categoria)}</span>${n.lembrete ? `<span class="nota-quando ${atrasado ? 'atrasado' : ''}">⏰ ${esc(notas.quandoTexto(n.lembrete.quando, n.lembrete.repetir))}</span>` : ''}</small>
    </div>
  </div>`;
}

export const paginaNotas = {
  titulo: 'Notas e lembretes',
  async desenhar(el) {
    if (!ouvindo) {
      ouvindo = true;
      ouvir('notas', () => { if (folhaAberta() && paginaAtual() === paginaNotas) redesenharFolha(); });
    }
    const todas = await notas.lista();
    const pend = await notas.pendentes();
    let mostrar;
    if (resultadoBusca) mostrar = resultadoBusca;
    else if (aba === 'pendentes') mostrar = pend;
    else if (aba === 'feitas') mostrar = todas.filter((n) => n.feito);
    else mostrar = todas.filter((n) => !n.feito);
    el.innerHTML = `
      <div class="notas-busca">
        <input id="notaBusca" class="caixa-texto" type="search" placeholder="Buscar nas notas (pelo sentido)…" value="${esc(busca)}">
      </div>
      <div class="segmentado notas-abas">
        <button type="button" data-aba="pendentes" class="${aba === 'pendentes' && !resultadoBusca ? 'sel' : ''}">Pendentes ${pend.length ? `(${pend.length})` : ''}</button>
        <button type="button" data-aba="todas" class="${aba === 'todas' && !resultadoBusca ? 'sel' : ''}">Notas</button>
        <button type="button" data-aba="feitas" class="${aba === 'feitas' && !resultadoBusca ? 'sel' : ''}">Feitas</button>
      </div>
      <button class="botao nova-nota" id="notaNova" type="button">${ICONES.lapis} Nova nota ou lembrete</button>
      ${resultadoBusca ? `<p class="ajuda">${resultadoBusca.length} resultado${resultadoBusca.length === 1 ? '' : 's'} para “${esc(busca)}”</p>` : ''}
      <div class="lista-notas">${mostrar.map(itemNota).join('') || `<p class="vazio">${resultadoBusca ? 'Nada encontrado.' : aba === 'pendentes' ? 'Nada pendente. No chat, diga “anota que…” ou “me lembra de…”.' : 'Nenhuma nota ainda.'}</p>`}</div>
      <h3>Resumo do dia</h3>
      <div class="campo"><label>Notificação de manhã<small>Agenda, lembretes e pendências do dia</small></label><input class="chave" id="resumoLigado" type="checkbox" ${cfg.resumoDia ? 'checked' : ''}></div>
      <div class="campo"><label>Horário</label><input id="resumoHora" class="seletor-campo" type="time" value="${esc(cfg.resumoHora || '07:30')}"></div>
      ${nativo ? '<button class="botao pequeno secundario" id="resumoTeste" type="button">Mostrar o resumo agora</button>' : ''}
      <p class="ajuda" id="exatoAviso" hidden>O Android não está deixando o AuGPT tocar na hora exata. <a href="#" id="exatoPedir">Permitir alarmes exatos</a></p>`;

    // busca (com uma pausa para não buscar a cada letra)
    let espera;
    $('notaBusca').oninput = (e) => {
      busca = e.target.value;
      clearTimeout(espera);
      espera = setTimeout(async () => {
        resultadoBusca = busca.trim() ? await notas.buscar(busca, 20) : null;
        const pos = e.target.selectionStart;
        redesenharFolha();
        const b = $('notaBusca');
        b.focus();
        b.setSelectionRange(pos, pos);
      }, 450);
    };
    el.querySelectorAll('[data-aba]').forEach((b) => (b.onclick = () => { aba = b.dataset.aba; busca = ''; resultadoBusca = null; redesenharFolha(); }));
    $('notaNova').onclick = () => empurrar(paginaEditar(null));
    el.querySelector('.lista-notas').onclick = async (e) => {
      const c = e.target.closest('[data-check]');
      if (c) {
        const n = await notas.pegar(c.dataset.check);
        await notas.concluir(n.id, !n.feito);
        if (!n.feito && n.lembrete?.repetir && n.lembrete.repetir !== 'nao') aviso('Feito por hoje: o lembrete continua repetindo');
        if (resultadoBusca) resultadoBusca = await notas.buscar(busca, 20);
        return;
      }
      const it = e.target.closest('[data-nota]');
      if (it) empurrar(paginaEditar(it.dataset.nota));
    };
    $('resumoLigado').onchange = async (e) => {
      await notas.configurarResumo(e.target.checked, $('resumoHora').value);
      aviso(e.target.checked ? `Resumo do dia às ${$('resumoHora').value}` : 'Resumo do dia desligado');
    };
    $('resumoHora').onchange = async (e) => { if (cfg.resumoDia) { await notas.configurarResumo(true, e.target.value); aviso(`Resumo do dia às ${e.target.value}`); } else { cfg.resumoHora = e.target.value; } };
    if ($('resumoTeste')) $('resumoTeste').onclick = () => Sistema.resumoAgora().then(() => aviso('O resumo aparece em instantes')).catch((e) => aviso(e.message));
    if (nativo) {
      notas.sincronizar().then((r) => {
        if (r && r.exato === false && $('exatoAviso')) {
          $('exatoAviso').hidden = false;
          $('exatoPedir').onclick = (ev) => { ev.preventDefault(); Sistema.pedirAlarmesExatos(); };
        }
      }).catch(() => {});
    }
  },
};

function paginaEditar(id) {
  return {
    titulo: id ? 'Editar nota' : 'Nova nota',
    async desenhar(el) {
      const n = id ? await notas.pegar(id) : null;
      const temLembrete = !!n?.lembrete;
      const quando = n?.lembrete?.quando || (() => { const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0); return d.getTime(); })();
      el.innerHTML = `
        <textarea id="nTexto" class="caixa-texto" rows="5" placeholder="O que você quer anotar?">${esc(n?.texto || '')}</textarea>
        <div class="campo"><label>Categoria</label><select id="nCat" class="seletor-campo">${notas.CATEGORIAS.map((c) => `<option ${c === (n?.categoria || 'Tarefas') ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div class="campo"><label>Lembrete<small>Notificação na hora, mesmo com o app fechado</small></label><input class="chave" id="nLembra" type="checkbox" ${temLembrete ? 'checked' : ''}></div>
        <div id="nLembreteCampos" ${temLembrete ? '' : 'hidden'}>
          <div class="campo"><label>Quando</label><input id="nQuando" class="seletor-campo" type="datetime-local" value="${paraInput(quando)}"></div>
          <div class="campo"><label>Repetir</label><select id="nRepetir" class="seletor-campo">${Object.entries(notas.REPETIR).map(([v, r]) => `<option value="${v}" ${v === (n?.lembrete?.repetir || 'nao') ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
        </div>
        <div class="grade-botoes">
          <button class="botao" id="nSalvar" type="button">Salvar</button>
          ${n ? `<button class="botao secundario" id="nFeita" type="button">${n.feito ? 'Desmarcar feita' : 'Marcar como feita'}</button>` : ''}
        </div>
        ${n ? `<p class="ajuda">Criada ${new Date(n.criada).toLocaleString('pt-BR')}${n.origem === 'chat' ? ' pelo chat' : n.origem === 'compartilhado' ? ' de um app compartilhado' : ''}</p>
        <button class="botao pequeno perigo" id="nApagar" type="button">Apagar</button>
        <div id="nRelacionados"></div>` : ''}`;
      if (n) relacionados(n).then((h) => { if ($('nRelacionados')) $('nRelacionados').innerHTML = h; ligarRelacionados(); }).catch(() => {});
      $('nLembra').onchange = (e) => { $('nLembreteCampos').hidden = !e.target.checked; };
      $('nSalvar').onclick = async () => {
        const texto = $('nTexto').value.trim();
        if (!texto) return aviso('Escreva alguma coisa');
        let lembrete = null;
        if ($('nLembra').checked) {
          const q = new Date($('nQuando').value).getTime();
          if (!q) return aviso('Escolha a data e a hora');
          const repetir = $('nRepetir').value;
          if (repetir === 'nao' && q < Date.now()) return aviso('Esse horário já passou');
          lembrete = { quando: q, repetir };
        }
        await notas.salvar({ ...(n ? { id: n.id } : { origem: 'app' }), texto, categoria: $('nCat').value, lembrete, ...(n && lembrete && !n.lembrete ? { feito: false } : {}) });
        aviso(lembrete ? `Lembrete: ${notas.quandoTexto(lembrete.quando, lembrete.repetir)}` : 'Nota salva');
        voltarFolha();
      };
      if (n) {
        $('nFeita').onclick = async () => { await notas.concluir(n.id, !n.feito); voltarFolha(); };
        $('nApagar').onclick = async () => {
          if (!confirm('Apagar esta nota?')) return;
          await notas.apagar(n.id);
          voltarFolha();
        };
      } else setTimeout(() => $('nTexto')?.focus(), 200);
    },
  };
}

/** Notas, conversas e trechos da Biblioteca ligados a esta nota (pelo sentido). */
async function relacionados(n) {
  const [outras, conversas, bibs] = await Promise.all([
    notas.buscar(n.texto, 4).then((l) => l.filter((x) => x.id !== n.id).slice(0, 3)).catch(() => []),
    import('../memoria.js').then((M) => M.buscarConversas(n.texto, { k: 4 })).catch(() => []),
    import('../biblioteca.js').then(async (B) => { const cats = (await B.categorias()).map((c) => c.id); return cats.length ? B.buscar(n.texto, await B.categorias(), 3) : []; }).catch(() => []),
  ]);
  const conv = [...new Map(conversas.filter((c) => c.nota > 0.45).map((c) => [c.conversa.id, c.conversa])).values()].slice(0, 3);
  const bib = (bibs || []).filter((b) => (b.nota ?? 1) > 0.45).slice(0, 2);
  if (!outras.length && !conv.length && !bib.length) return '';
  return `<h3>Relacionados</h3>
    ${outras.map((o) => `<button class="item-exec" data-rel-nota="${o.id}" type="button"><span class="txt"><b>📝 ${esc(notas.tituloDe(o.texto))}</b><small>${esc(o.categoria)}</small></span></button>`).join('')}
    ${conv.map((c) => `<button class="item-exec" data-rel-conv="${esc(c.id)}" type="button"><span class="txt"><b>💬 ${esc(c.titulo)}</b><small>conversa de ${new Date(c.atualizada).toLocaleDateString('pt-BR')}</small></span></button>`).join('')}
    ${bib.map((b) => `<div class="item-exec"><span class="txt"><b>📚 ${esc(b.docNome || 'Biblioteca')}</b><small>${esc(b.catNome || '')}</small><small>${esc(String(b.texto || '').slice(0, 120))}…</small></span></div>`).join('')}`;
}
function ligarRelacionados() {
  document.querySelectorAll('[data-rel-nota]').forEach((b) => (b.onclick = () => empurrar(paginaEditar(b.dataset.relNota))));
  document.querySelectorAll('[data-rel-conv]').forEach((b) => (b.onclick = () => { fecharFolha(); window.dispatchEvent(new CustomEvent('augpt-abrir-conversa', { detail: b.dataset.relConv })); }));
}

/** Abre a tela (opcionalmente já editando uma nota). */
export function abrirNotas(id = null) {
  aba = 'pendentes';
  busca = '';
  resultadoBusca = null;
  abrirFolha(paginaNotas);
  if (id) empurrar(paginaEditar(id));
}

/** Para o compartilhamento: abre "Nova nota" já com o texto. */
export function novaNotaCom(texto) {
  abrirFolha(paginaNotas);
  empurrar({
    ...paginaEditar(null),
    async desenhar(el) {
      await paginaEditar(null).desenhar(el);
      $('nTexto').value = texto;
    },
  });
}
