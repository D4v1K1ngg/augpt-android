/**
 * SearXNG opcional pelo Termux: o AuGPT instala, configura e inicia o servidor sozinho.
 * O usuário só faz o que o Android exige de uma pessoa: instalar o Termux, liberar comandos externos
 * (um comando colado no Termux), dar a permissão ao AuGPT e tirar o Termux da economia de bateria.
 *
 * O servidor escuta só em 127.0.0.1:8888 (ninguém de fora do celular acessa).
 */
import { Nativo } from './nativo.js';
import { nativo } from './motor.js';
import { testarSearxng } from './pesquisa.js';

export const PORTA = 8888;
export const URL_LOCAL = `http://127.0.0.1:${PORTA}`;
/** Último commit do SearXNG antes da troca do httpx pelo curl_cffi (reserva para quando o curl_cffi não instala). */
const SEARXNG_SEM_CURL = '15b0c8ef3ab02a86131040e5eabc0d5b82bb9470';
export const LINK_TERMUX = 'https://f-droid.org/packages/com.termux/';

/** O usuário cola isto no Termux uma vez: libera o RUN_COMMAND para outros apps. */
export const COMANDO_LIBERAR =
  "mkdir -p ~/.termux && (grep -q '^allow-external-apps' ~/.termux/termux.properties 2>/dev/null && sed -i 's/^allow-external-apps.*/allow-external-apps=true/' ~/.termux/termux.properties || echo 'allow-external-apps=true' >> ~/.termux/termux.properties) && termux-reload-settings && echo 'AuGPT liberado. Pode voltar para o app.'";

/* Os scripts evitam a sintaxe ${...} do bash para não brigar com os template strings do JavaScript. */

const SCRIPT_INICIAR = [
  '#!/data/data/com.termux/files/usr/bin/bash',
  `P=${PORTA}`,
  'if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$P/healthz"; then echo "SearXNG já está rodando"; exit 0; fi',
  'termux-wake-lock 2>/dev/null || true',
  '. "$HOME/.augpt-searxng-venv/bin/activate"',
  'cd "$HOME/searxng"',
  'export SEARXNG_SETTINGS_PATH="$HOME/searxng/augpt-settings.yml"',
  'nohup python -m searx.webapp > "$HOME/searxng/augpt.log" 2>&1 &',
  'echo "SearXNG iniciando na porta $P"',
].join('\n');

const INSTALAR = [
  'set -e',
  `P=${PORTA}`,
  'D="$HOME/searxng"',
  'V="$HOME/.augpt-searxng-venv"',
  'passo() { echo; echo "=== AuGPT · SearXNG: $1 ==="; }',
  'trap \'echo; echo "❌ A instalação parou com erro. Volte ao AuGPT e toque em Reinstalar, ou mande este erro para o Claude."\' ERR',
  'termux-wake-lock 2>/dev/null || true',
  'passo "1/5 atualizando o Termux"',
  'yes | pkg update',
  'yes | pkg upgrade -o Dpkg::Options::=--force-confnew',
  'passo "2/5 instalando Python e ferramentas de compilação"',
  'pkg install -y python git curl clang make pkg-config libxml2 libxslt libffi openssl binutils libyaml',
  'pkg install -y python-pip 2>/dev/null || true',
  'pkg install -y python-lxml 2>/dev/null || true # lxml pronto evita a compilação mais demorada',
  'passo "3/5 baixando o SearXNG"',
  'pkill -f searx.webapp 2>/dev/null || true',
  'rm -rf "$D"',
  'git clone --depth 1 https://github.com/searxng/searxng "$D"',
  'passo "4/5 instalando dependências (pode levar 10 minutos ou mais)"',
  'rm -rf "$V"',
  'python -m venv --system-site-packages "$V"',
  '. "$V/bin/activate"',
  'pip install -U pip setuptools wheel pyyaml msgspec typing_extensions',
  'cd "$D"',
  // desde 03/09/2026 o SearXNG usa curl_cffi, que no Android só existe em wheel beta. Se não instalar,
  // volta para o último commit com httpx (funciona igual para o AuGPT).
  'VCURL=$(grep -i "^curl_cffi" requirements.txt | sed "s/.*==//")',
  'if [ -n "$VCURL" ] && ! pip install --pre "curl_cffi==$VCURL"; then',
  `  echo "⚠️ curl_cffi não instalou neste aparelho: usando a versão do SearXNG anterior a ele"`,
  `  git fetch -q --depth 1 origin ${SEARXNG_SEM_CURL}`,
  '  git checkout -q FETCH_HEAD',
  'fi',
  'pip install --use-pep517 --no-build-isolation -e .',
  'passo "5/5 configurando"',
  'CHAVE=$(python -c "import secrets;print(secrets.token_hex(32))")',
  'cat > "$D/augpt-settings.yml" <<FIM',
  'use_default_settings: true',
  'general:',
  '  instance_name: "AuGPT"',
  'server:',
  '  secret_key: "$CHAVE"',
  '  bind_address: "127.0.0.1"',
  '  port: $P',
  '  limiter: false',
  '  public_instance: false',
  '  image_proxy: false',
  'search:',
  '  formats:',
  '    - html',
  '    - json',
  'FIM',
  "cat > \"$HOME/augpt-searxng.sh\" <<'FIM'",
  SCRIPT_INICIAR,
  'FIM',
  'chmod +x "$HOME/augpt-searxng.sh"',
  'bash "$HOME/augpt-searxng.sh"',
  'echo',
  'echo "✅ SearXNG instalado e rodando. Pode voltar para o AuGPT."',
].join('\n');

export async function estado() {
  if (!nativo) return { instalado: false, permissao: false, rodando: await testarSearxng(URL_LOCAL) };
  const t = await Nativo.termuxEstado();
  return { ...t, rodando: await testarSearxng(URL_LOCAL) };
}

export const pedirPermissao = () => Nativo.termuxPedirPermissao();
export const abrirTermux = () => Nativo.termuxAbrir();
export const abrirBateriaTermux = () => Nativo.abrirConfiguracoesDoApp({ pacote: 'com.termux' });

/** Instala tudo, com o terminal do Termux aberto para o usuário acompanhar. */
export const instalar = () => Nativo.termuxExecutar({ script: INSTALAR, segundoPlano: false });

/** Inicia em segundo plano e espera responder (até `espera` ms). */
export async function iniciar(espera = 30000) {
  if (await testarSearxng(URL_LOCAL)) return true;
  await Nativo.termuxExecutar({ script: 'bash "$HOME/augpt-searxng.sh"', segundoPlano: true });
  const fim = Date.now() + espera;
  while (Date.now() < fim) {
    await new Promise((r) => setTimeout(r, 2000));
    if (await testarSearxng(URL_LOCAL, 2500)) return true;
  }
  return false;
}

export const parar = () => Nativo.termuxExecutar({ script: 'pkill -f searx.webapp; termux-wake-unlock 2>/dev/null; true', segundoPlano: true });
