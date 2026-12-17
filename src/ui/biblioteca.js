/**
 * Tela da Biblioteca (estilo biblioteca de jogos): grade de categorias com ícone e cor; cada categoria mostra a
 * descrição escrita pelo modelo, os documentos importados e os botões de importar, ligar/desligar e apagar.
 */
import { $, cfg, salvarCfg, aviso, ICONES, ouvir as ouvirEvento, estado } from '../estado.js';
import { esc } from '../md.js';
import * as bib from '../biblioteca.js';
import * as embeddings from '../embeddings.js';
import * as anexos from '../anexos.js';
import { abrirFolha, empurrar, redesenharFolha, paginaAtual, voltarFolha } from './folha.js';

let desligar = null;
const vigiar = (pagina) => {
  desligar?.();
  let quadro = 0;
  desligar = ouvirEvento('biblioteca', () => {
    if (quadro || paginaAtual() !== pagina) return;
    quadro = setTimeout(() => { quadro = 0; if (paginaAtual() === pagina) redesenharFolha(); }, 400);
  });
};

const fmtMb = (letras) => (letras > 1e6 ? `${(letras / 1e6).toFixed(1).replace('.', ',')} mi letras` : `${Math.max(1, Math.round(letras / 1000))} mil letras`);

function barraTarefa(t) {
  if (!t) return '';
  const p = t.total ? Math.round((t.feitos / t.total) * 100) : 0;
  return `<div class="bib-tarefa"><div class="dl"><div class="barra"><i style="width:${p}%"></i></div><span class="progresso-txt">${esc(t.texto)}</span></div>
    <button class="botao pequeno secundario" id="bibCancelar" type="button">Cancelar</button></div>`;
}

/* ------------------------------ lista (grade) ------------------------------ */

const paginaLista = {
  titulo: 'Biblioteca',
  aoSair() { desligar?.(); desligar = null; },
  async desenhar(el) {
    vigiar(paginaLista);
    const cats = await bib.categorias();
    const temEmb = await embeddings.instalado();
    const t = bib.tarefaAtual();
    el.innerHTML = `
      <p class="sx-nota">Seu conhecimento offline. Crie categorias (Medicina, Ervas, Eletrônica…), importe PDFs, livros (EPUB), Word ou textos, e ligue a Biblioteca no chat: o AuGPT responde a partir desse conteúdo, mesmo sem internet.</p>
      ${temEmb ? '' : '<div class="cartao-modelo"><div class="cab"><strong>Precisa do EmbeddingGemma</strong></div><p>É ele que entende o conteúdo e acha os trechos certos. Baixe em Ajustes → Pesquisa (~232 MB).</p></div>'}
      ${barraTarefa(t)}
      <div class="bib-grade">
        ${cats.map((c) => `<button class="bib-card ${c.ativa ? 'ativa' : ''}" data-cat="${c.id}" type="button" style="--cor:${c.cor}">
          <span class="bib-icone">${esc(c.icone)}</span>
          <b>${esc(c.nome)}</b>
          <small>${c.docs.length} ${c.docs.length === 1 ? 'documento' : 'documentos'}${c.docs.length ? ` · ${fmtMb(bib.tamanhoCategoria(c))}` : ''}</small>
          ${c.ativa && c.docs.length ? '<span class="bib-on">no chat</span>' : ''}
        </button>`).join('')}
        <button class="bib-card nova" id="bibNova" type="button"><span class="bib-icone">＋</span><b>Nova categoria</b></button>
      </div>`;
    el.querySelectorAll('[data-cat]').forEach((b) => { b.onclick = () => abrirCategoria(b.dataset.cat); });
    $('bibNova').onclick = () => empurrar(paginaNova());
    $('bibCancelar')?.addEventListener('click', () => bib.cancelarTarefa());
  },
};

/* ------------------------------ nova / editar categoria ------------------------------ */

function paginaNova(existente = null) {
  let icone = existente?.icone || '📚';
  let cor = existente?.cor || bib.CORES_CAT[0];
  const pagina = {
    titulo: existente ? 'Editar categoria' : 'Nova categoria',
    desenhar(el) {
      el.innerHTML = `
        <div class="campo coluna"><label>Nome</label><input id="bibNome" class="caixa-texto" maxlength="40" placeholder="Ex.: Eletrônica" value="${esc(existente?.nome || '')}"></div>
        <div class="campo coluna"><label>Ícone</label><div class="bib-icones">${bib.ICONES_CAT.map((i) => `<button type="button" data-ic="${i}" class="${i === icone ? 'sel' : ''}">${i}</button>`).join('')}</div></div>
        <div class="campo coluna"><label>Cor</label><div class="bib-cores">${bib.CORES_CAT.map((c) => `<button type="button" data-cor="${c}" class="${c === cor ? 'sel' : ''}" style="background:${c}"></button>`).join('')}</div></div>
        <button class="botao" id="bibSalvar" type="button">${existente ? 'Salvar' : 'Criar e importar arquivos'}</button>`;
      el.querySelector('.bib-icones').onclick = (e) => { const b = e.target.closest('[data-ic]'); if (b) { icone = b.dataset.ic; redesenharFolha(); } };
      el.querySelector('.bib-cores').onclick = (e) => { const b = e.target.closest('[data-cor]'); if (b) { cor = b.dataset.cor; redesenharFolha(); } };
      $('bibNome').oninput = (e) => { pagina.nome = e.target.value; };
      if (pagina.nome !== undefined) $('bibNome').value = pagina.nome;
      $('bibSalvar').onclick = async () => {
        const nome = $('bibNome').value.trim();
        if (!nome) return aviso('Dê um nome para a categoria');
        if (existente) {
          await bib.editar(existente.id, { nome, icone, cor });
          voltarFolha();
          return;
        }
        const c = await bib.criar({ nome, icone, cor });
        voltarFolha();
        await abrirCategoria(c.id);
        importarPara(c.id);
      };
    },
  };
  return pagina;
}

/* ------------------------------ categoria ------------------------------ */

async function abrirCategoria(id) {
  empurrar(paginaCategoria(id));
}

async function importarPara(id) {
  const arquivos = await anexos.escolher('arquivo');
  if (!arquivos.length) return;
  aviso(`Importando ${arquivos.length} ${arquivos.length === 1 ? 'arquivo' : 'arquivos'}… pode sair desta tela`, 3500);
  try {
    const r = await bib.importar(id, arquivos, { garantirModelo: estado.garantirModelo });
    if (r.erros.length) aviso(`Alguns não entraram: ${r.erros.join(' · ')}`, 7000);
    else aviso('Importação concluída');
  } catch (e) {
    aviso(e.message, 6000);
  }
}

function paginaCategoria(id) {
  const pagina = {
    titulo: 'Categoria',
    aoSair() { desligar?.(); desligar = null; },
    async desenhar(el) {
      vigiar(pagina);
      const c = await bib.categoria(id);
      if (!c) { el.innerHTML = '<p class="sx-nota">Categoria apagada.</p>'; return; }
      const t = bib.tarefaAtual();
      el.innerHTML = `
        <div class="bib-cab" style="--cor:${c.cor}"><span class="bib-icone grande">${esc(c.icone)}</span><div><h2>${esc(c.nome)}</h2><small>${c.docs.length} ${c.docs.length === 1 ? 'documento' : 'documentos'} · ${c.docs.reduce((n, d) => n + d.trechos, 0)} trechos</small></div></div>
        ${campo('Usar no chat', 'Com a Biblioteca ligada no chat, esta categoria entra nas respostas', `<input class="chave" id="bibAtiva" type="checkbox" ${c.ativa ? 'checked' : ''}>`)}
        ${t && t.cat === id ? barraTarefa(t) : `<button class="botao" id="bibImportar" type="button">${ICONES.arquivo} Importar arquivos</button>`}
        <h3>Descrição</h3>
        <div class="bib-desc">${c.descricao ? esc(c.descricao).replace(/\n/g, '<br>') : '<span class="sx-nota">Ainda sem descrição. Ela é escrita sozinha depois da importação.</span>'}</div>
        ${c.docs.length ? `<button class="botao pequeno secundario" id="bibDescrever" type="button">Escrever a descrição de novo</button>` : ''}
        <h3>Documentos</h3>
        ${c.docs.length ? c.docs.map((d) => `<div class="bib-doc"><span>${ICONES.arquivo}</span><div><b>${esc(d.nome)}</b><small>${d.paginas ? `${d.paginas} pág. · ` : ''}${d.trechos} trechos · ${fmtMb(d.letras || 0)}</small></div><button class="icone" data-tirar="${d.id}" aria-label="Tirar">${ICONES.lixo || '×'}</button></div>`).join('') : '<p class="sx-nota">Nenhum documento ainda.</p>'}
        <div class="botoes bib-rodape">
          <button class="botao pequeno secundario" id="bibEditar" type="button">Editar nome e ícone</button>
          <button class="botao pequeno perigo" id="bibApagar" type="button">Apagar categoria</button>
        </div>`;
      $('bibAtiva').onchange = (e) => bib.editar(id, { ativa: e.target.checked });
      $('bibImportar')?.addEventListener('click', () => importarPara(id));
      $('bibCancelar')?.addEventListener('click', () => bib.cancelarTarefa());
      $('bibEditar').onclick = () => empurrar(paginaNova(c));
      $('bibDescrever')?.addEventListener('click', async (e) => {
        if (estado.gerando) return aviso('Espere a resposta do chat terminar');
        e.currentTarget.disabled = true;
        e.currentTarget.textContent = 'Escrevendo…';
        try { await bib.descrever(id, { garantirModelo: estado.garantirModelo }); } catch (er) { aviso(er.message, 5000); }
        redesenharFolha();
      });
      el.querySelectorAll('[data-tirar]').forEach((b) => {
        b.onclick = async () => {
          if (!confirm('Tirar este documento da categoria?')) return;
          await bib.apagarDocumento(id, b.dataset.tirar);
        };
      });
      $('bibApagar').onclick = async () => {
        if (!confirm(`Apagar a categoria “${c.nome}” e tudo que foi importado nela?`)) return;
        await bib.apagarCategoria(id);
        voltarFolha();
      };
    },
  };
  return pagina;
}

function campo(titulo, dica, controle) {
  return `<div class="campo"><label>${titulo}${dica ? `<small>${dica}</small>` : ''}</label>${controle}</div>`;
}

export function abrirBiblioteca(catId = null) {
  abrirFolha(paginaLista);
  if (catId) abrirCategoria(catId);
}

/* ------------------------------ botão "Biblioteca" do chat ------------------------------ */

export async function atualizarBotaoBiblioteca() {
  const b = $('btnBiblioteca');
  if (!b) return;
  const ativas = await bib.ativas();
  const ligada = cfg.bibliotecaLigada && ativas.length > 0;
  b.innerHTML = `${ICONES.livro}${ligada ? `Biblioteca · ${ativas.length}` : 'Biblioteca'}`;
  b.classList.toggle('ligada', ligada);
}

export async function abrirMenuBiblioteca() {
  const menu = $('menuBiblioteca');
  if (!menu.hidden) { menu.hidden = true; return; }
  const cats = await bib.categorias();
  menu.innerHTML = `
    <label class="bib-menu-geral"><input type="checkbox" id="bibLigada" ${cfg.bibliotecaLigada ? 'checked' : ''}> <b>Responder com a Biblioteca</b></label>
    ${cats.length ? cats.map((c) => `<label class="bib-menu-cat"><input type="checkbox" data-cat="${c.id}" ${c.ativa ? 'checked' : ''} ${c.docs.length ? '' : 'disabled'}> <span>${esc(c.icone)}</span> ${esc(c.nome)} <small>${c.docs.length ? `${c.docs.length} doc.` : 'vazia'}</small></label>`).join('') : '<p class="sx-nota">Nenhuma categoria ainda.</p>'}
    <button type="button" id="bibGerenciar"><b>Abrir a Biblioteca</b><small>Criar categorias e importar conteúdo</small></button>`;
  menu.hidden = false;
  $('bibLigada').onchange = (e) => { cfg.bibliotecaLigada = e.target.checked; salvarCfg(); atualizarBotaoBiblioteca(); };
  menu.querySelectorAll('[data-cat]').forEach((i) => {
    i.onchange = async () => {
      await bib.editar(i.dataset.cat, { ativa: i.checked });
      if (i.checked && !cfg.bibliotecaLigada) { cfg.bibliotecaLigada = true; salvarCfg(); $('bibLigada').checked = true; }
      atualizarBotaoBiblioteca();
    };
  });
  $('bibGerenciar').onclick = () => { menu.hidden = true; abrirBiblioteca(); };
}
