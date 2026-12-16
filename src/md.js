/** Markdown pequeno e seguro (escapa todo HTML) para as respostas do modelo. */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(t, fontes) {
  let s = esc(t);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  // citações [1] viram bolinhas que abrem a fonte
  s = s.replace(/\[(\d{1,2})\]/g, (m, n) => {
    const f = fontes?.find((x) => x.n === Number(n));
    return f ? `<a class="cita" href="${esc(f.url)}" target="_blank" rel="noopener" title="${esc(f.site)}">${n}</a>` : m;
  });
  return s;
}

export function md(texto, fontes = []) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n');
  let out = '';
  let lista = null; // 'ul' | 'ol'
  let codigo = null;
  let paragrafo = [];
  const fecharP = () => { if (paragrafo.length) { out += `<p>${inline(paragrafo.join(' '), fontes)}</p>`; paragrafo = []; } };
  const fecharL = () => { if (lista) { out += `</${lista}>`; lista = null; } };
  for (const l of linhas) {
    if (codigo !== null) {
      if (/^```/.test(l)) { out += `<pre><code>${esc(codigo)}</code></pre>`; codigo = null; } else codigo += `${l}\n`;
      continue;
    }
    if (/^```/.test(l)) { fecharP(); fecharL(); codigo = ''; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    const ul = /^\s*[-*•]\s+(.*)$/.exec(l);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(l);
    if (h) { fecharP(); fecharL(); const n = Math.min(h[1].length + 1, 4); out += `<h${n}>${inline(h[2], fontes)}</h${n}>`; }
    else if (ul || ol) {
      fecharP();
      const tipo = ul ? 'ul' : 'ol';
      if (lista !== tipo) { fecharL(); out += `<${tipo}>`; lista = tipo; }
      out += `<li>${inline((ul || ol)[1], fontes)}</li>`;
    } else if (!l.trim()) { fecharP(); fecharL(); }
    else if (/^\s*---+\s*$/.test(l)) { fecharP(); fecharL(); out += '<hr>'; }
    else { fecharL(); paragrafo.push(l.trim()); }
  }
  if (codigo !== null) out += `<pre><code>${esc(codigo)}</code></pre>`;
  fecharP();
  fecharL();
  return out;
}

export { esc };
