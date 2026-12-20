package com.d4v1k1ngg.augpt

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File

/**
 * O AuGPT com o resto do Android:
 *  - área de transferência: saber se tem algo copiado (sem ler, então sem o aviso "colou") e ler quando o usuário pede;
 *  - compartilhar: receber texto/link/imagem/arquivo de outros apps e mandar respostas para outros apps;
 *  - segundo plano: serviço com notificação enquanto o AuGPT responde, e aviso quando a resposta fica pronta.
 */
@CapacitorPlugin(
    name = "AuGPTSistema",
    permissions = [Permission(alias = "notificacoes", strings = [Manifest.permission.POST_NOTIFICATIONS])],
)
class AuGPTSistema : Plugin() {

    override fun load() {
        criarCanais(context)
        Lembretes.criarCanais(context)
        activity?.intent?.let { receber(it) }
        // palavra de ativação ligada: volta a ouvir ao abrir o app (o Android não deixa ligar o microfone sozinho no boot)
        if (Escuta.ligada(context) && Escuta.instalado(context) && temMicrofone()) try { ServicoEscuta.ligar(context) } catch (_: Throwable) {}
    }

    private fun temMicrofone() = ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED

    /* ------------------------------ assistente do Android e palavra de ativação ------------------------------ */

    @PluginMethod
    fun assistenteEstado(call: PluginCall) {
        call.resolve(JSObject().put("padrao", Assistente.ehPadrao(context)).put("bloqueado", Assistente.bloqueado(context))
            .put("sobreBloqueio", Assistente.sobreBloqueio))
    }

    /** Abre a tela do Android onde se escolhe o assistente digital. */
    @PluginMethod
    fun assistenteAbrirAjustes(call: PluginCall) {
        val tentativas = listOf(
            Intent(android.provider.Settings.ACTION_VOICE_INPUT_SETTINGS),
            Intent("android.settings.MANAGE_DEFAULT_APPS_SETTINGS"),
            Intent(android.provider.Settings.ACTION_SETTINGS),
        )
        for (i in tentativas) {
            try { activity.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return call.resolve() } catch (_: Throwable) {}
        }
        call.reject("Não consegui abrir os ajustes do Android.")
    }

    /** Fechou o modo voz que abriu por cima da tela de bloqueio: o app volta para trás dela. */
    @PluginMethod
    fun sairDoBloqueio(call: PluginCall) {
        activity.runOnUiThread { Assistente.sairDoBloqueio(activity); call.resolve() }
    }

    /** Pede o desbloqueio (para ações e dados pessoais com o celular bloqueado). { ok } */
    @PluginMethod
    fun desbloquear(call: PluginCall) {
        activity.runOnUiThread { Assistente.desbloquear(activity) { ok -> call.resolve(JSObject().put("ok", ok)) } }
    }

    @PluginMethod
    fun escutaEstado(call: PluginCall) {
        call.resolve(JSObject().put("instalado", Escuta.instalado(context)).put("ligada", Escuta.ligada(context))
            .put("palavra", Escuta.PALAVRA).put("nota", Escuta.ultimaNota.toDouble()))
    }

    /** { ligada?, sensibilidade?: 'alta'|'media'|'baixa', telaApagada? } — baixa os modelos (~3,6 MB) na 1ª vez. */
    @PluginMethod
    fun escutaConfigurar(call: PluginCall) {
        val ligada = call.getBoolean("ligada")
        if (ligada == true && !temMicrofone()) return call.reject("Permita o microfone para o AuGPT primeiro.")
        Thread {
            try {
                if (ligada == true && !Escuta.instalado(context)) Escuta.baixar(context)
                Escuta.guardar(context, ligada, call.getString("sensibilidade"), call.getBoolean("telaApagada"))
                if (ligada == true) ServicoEscuta.ligar(context)
                if (ligada == false) ServicoEscuta.desligar(context)
                call.resolve(JSObject().put("ligada", Escuta.ligada(context)))
            } catch (t: Throwable) {
                call.reject("Não consegui preparar a palavra: ${t.message ?: t}")
            }
        }.start()
    }

    /** O modo voz pega o microfone: { pausar: true } ao abrir, false ao fechar. */
    @PluginMethod
    fun escutaPausar(call: PluginCall) {
        Escuta.pausadaPeloApp = call.getBoolean("pausar", false) == true
        call.resolve()
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        receber(intent)
    }

    /* ------------------------------ área de transferência ------------------------------ */

    private val clip get() = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

    /** Só a descrição (tipo e quando): não lê o conteúdo, então o Android não mostra "AuGPT colou". */
    @PluginMethod
    fun areaInfo(call: PluginCall) {
        val d: ClipDescription? = try { clip.primaryClipDescription } catch (_: Throwable) { null }
        if (d == null || !clip.hasPrimaryClip()) return call.resolve(JSObject().put("tem", false))
        val tipo = when {
            d.hasMimeType("image/*") -> "imagem"
            d.hasMimeType("text/*") -> "texto"
            else -> "outro"
        }
        val quando = if (Build.VERSION.SDK_INT >= 26) d.timestamp else 0L
        call.resolve(JSObject().put("tem", true).put("tipo", tipo).put("quando", quando).put("rotulo", d.label?.toString() ?: ""))
    }

    /** Lê o que foi copiado: { texto } ou { arquivo, nome, mime } (imagem salva no cache). */
    @PluginMethod
    fun areaLer(call: PluginCall) {
        val c = try { clip.primaryClip } catch (_: Throwable) { null }
        val item = c?.takeIf { it.itemCount > 0 }?.getItemAt(0) ?: return call.reject("A área de transferência está vazia.")
        val uri = item.uri
        if (uri != null) {
            val mime = context.contentResolver.getType(uri) ?: ""
            if (mime.startsWith("image/") || mime.isEmpty()) {
                val f = copiarParaCache(uri, "copiado", "imagem-copiada")
                if (f != null) return call.resolve(JSObject().put("arquivo", f.first.absolutePath).put("nome", f.second).put("mime", mime.ifEmpty { "image/png" }))
            }
        }
        val texto = item.coerceToText(context)?.toString() ?: ""
        if (texto.isBlank()) return call.reject("Não consegui ler o que foi copiado.")
        call.resolve(JSObject().put("texto", texto))
    }

    /* ------------------------------ compartilhar ------------------------------ */

    private var pendente: JSObject? = null

    private var telaPendente: String? = null
    private var textoPendente: String = ""

    private fun receber(intent: Intent) {
        // notificação de lembrete / resumo do dia: abrir a tela de notas
        val telaAcao = if (intent.action == RapidaActivity.ACAO_FOTO) "foto" else null
        (intent.getStringExtra("augptAbrir") ?: telaAcao)?.let { tela ->
            val texto = intent.getStringExtra("augptTexto") ?: ""
            intent.removeExtra("augptAbrir")
            intent.removeExtra("augptTexto")
            if (telaAcao != null) intent.action = null
            telaPendente = tela
            textoPendente = texto
            notifyListeners("abrirTela", JSObject().put("tela", tela).put("texto", texto).put("bloqueio", Assistente.sobreBloqueio), true)
        }
        // texto selecionado em outro app → "Perguntar ao AuGPT"
        if (intent.action == Intent.ACTION_PROCESS_TEXT) {
            val t = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString() ?: ""
            intent.action = null
            if (t.isBlank()) return
            val r = JSObject().put("texto", t).put("selecao", true)
            pendente = r
            notifyListeners("compartilhado", r, true)
            return
        }
        val acao = intent.action
        if (acao != Intent.ACTION_SEND && acao != Intent.ACTION_SEND_MULTIPLE) return
        val r = JSObject()
        val texto = listOfNotNull(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
            .filter { it.isNotBlank() }.distinct().joinToString("\n")
        if (texto.isNotBlank()) r.put("texto", texto)
        val uris = mutableListOf<Uri>()
        if (acao == Intent.ACTION_SEND) {
            @Suppress("DEPRECATION")
            (intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))?.let { uris.add(it) }
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.addAll(it) }
        }
        val arquivos = JSArray()
        for ((i, u) in uris.take(8).withIndex()) {
            val f = copiarParaCache(u, "compartilhado", "arquivo-$i") ?: continue
            arquivos.put(JSObject().put("caminho", f.first.absolutePath).put("nome", f.second).put("mime", context.contentResolver.getType(u) ?: intent.type ?: ""))
        }
        if (arquivos.length() > 0) r.put("arquivos", arquivos)
        // não processa de novo ao recriar a tela
        intent.action = null
        if (r.length() == 0) return
        pendente = r
        notifyListeners("compartilhado", r, true)
    }

    /** Ícones da barra de status e de navegação escuros (tema claro) ou claros (tema escuro). */
    @PluginMethod
    fun barras(call: PluginCall) {
        val claras = call.getBoolean("claras") ?: false
        activity.runOnUiThread {
            val c = androidx.core.view.WindowCompat.getInsetsController(activity.window, activity.window.decorView)
            c.isAppearanceLightStatusBars = claras
            c.isAppearanceLightNavigationBars = claras
            activity.window.decorView.setBackgroundColor(if (claras) 0xFFF6F1E9.toInt() else 0xFF0D0B08.toInt())
        }
        call.resolve()
    }

    /** Tela pedida por uma notificação ao abrir o app (uma vez só). */
    @PluginMethod
    fun telaPegar(call: PluginCall) {
        val t = telaPendente
        telaPendente = null
        call.resolve(JSObject().put("tela", t ?: "").put("texto", textoPendente).put("bloqueio", Assistente.sobreBloqueio))
        textoPendente = ""
    }

    /** Notas feitas na janelinha rápida sem abrir o app (o JS importa e limpa). */
    @PluginMethod
    fun notasRapidas(call: PluginCall) {
        call.resolve(JSObject().put("notas", JSArray(RapidaActivity.tirarNotasRapidas(context).toString())))
    }

    /** Mostra/esconde o "AuGPT Rápido" na lista de apps (para pôr no botão lateral). */
    @PluginMethod
    fun rapidaNaLista(call: PluginCall) {
        val cn = android.content.ComponentName(context, "${context.packageName}.RapidaAtalho")
        val pm = context.packageManager
        call.getBoolean("ligado")?.let { ligado ->
            pm.setComponentEnabledSetting(cn,
                if (ligado) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP)
        }
        call.resolve(JSObject().put("ligado", pm.getComponentEnabledSetting(cn) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED))
    }

    /** Pede ao launcher para pôr o widget na tela inicial (Android 8+, se o launcher deixar). */
    @PluginMethod
    fun pedirWidget(call: PluginCall) {
        val g = android.appwidget.AppWidgetManager.getInstance(context)
        val ok = Build.VERSION.SDK_INT >= 26 && g.isRequestPinAppWidgetSupported &&
            g.requestPinAppWidget(android.content.ComponentName(context, WidgetAuGPT::class.java), null, null)
        call.resolve(JSObject().put("ok", ok))
    }

    /** Pede para pôr o bloco "AuGPT" nas configurações rápidas (Android 13+). */
    @PluginMethod
    fun pedirBloco(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 33) return call.resolve(JSObject().put("ok", false))
        val sb = context.getSystemService(android.app.StatusBarManager::class.java)
        try {
            sb.requestAddTileService(
                android.content.ComponentName(context, BlocoAuGPT::class.java), "AuGPT",
                android.graphics.drawable.Icon.createWithResource(context, R.drawable.ic_notificacao),
                context.mainExecutor,
            ) { r -> call.resolve(JSObject().put("ok", r == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED || r == android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED)) }
        } catch (t: Throwable) {
            call.resolve(JSObject().put("ok", false).put("erro", t.message))
        }
    }

    /* ------------------------------ lembretes ------------------------------ */

    @PluginMethod
    fun lembreteSalvar(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("sem id")
        val quando = call.data.optLong("quando", 0L)
        if (quando <= 0) return call.reject("sem horário")
        val item = org.json.JSONObject()
            .put("id", id)
            .put("titulo", call.getString("titulo") ?: "Lembrete")
            .put("texto", call.getString("texto") ?: "")
            .put("quando", quando)
            .put("repetir", call.getString("repetir") ?: "nao")
            .put("tipo", call.getString("tipo") ?: "lembrete")
        Lembretes.salvar(context, item)
        call.resolve(JSObject().put("quando", Lembretes.item(context, id)?.optLong("quando") ?: quando).put("exato", Lembretes.podeExato(context)))
    }

    @PluginMethod
    fun lembreteRemover(call: PluginCall) {
        Lembretes.remover(context, call.getString("id") ?: "")
        call.resolve()
    }

    /** Os lembretes agendados (com o próximo horário) e os marcados como "Feito" pela notificação. */
    @PluginMethod
    fun lembretesEstado(call: PluginCall) {
        val itens = JSArray()
        Lembretes.lista(context).forEach { itens.put(JSObject(it.toString())) }
        call.resolve(JSObject().put("itens", itens).put("feitos", JSArray(Lembretes.tirarFeitos(context).toString())).put("exato", Lembretes.podeExato(context)))
    }

    @PluginMethod
    fun pendenciasResumo(call: PluginCall) {
        Lembretes.guardarPendencias(context, call.getArray("textos") ?: JSArray())
        call.resolve()
    }

    /** Teste: mostra o Resumo do dia agora. */
    @PluginMethod
    fun resumoAgora(call: PluginCall) {
        val tmp = org.json.JSONObject().put("id", "resumo-teste").put("titulo", "Resumo do dia").put("tipo", "resumo").put("repetir", "nao").put("quando", System.currentTimeMillis() + 2000)
        Lembretes.salvar(context, tmp)
        call.resolve()
    }

    @PluginMethod
    fun pedirAlarmesExatos(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= 31 && !Lembretes.podeExato(context)) {
            try {
                activity.startActivity(Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}")))
            } catch (_: Throwable) {}
        }
        call.resolve(JSObject().put("exato", Lembretes.podeExato(context)))
    }

    /** O que outro app mandou para o AuGPT (uma vez só). */
    @PluginMethod
    fun compartilhadoPegar(call: PluginCall) {
        val p = pendente
        pendente = null
        call.resolve(p ?: JSObject())
    }

    /** Abre o menu de compartilhar do Android com um texto. */
    @PluginMethod
    fun compartilharTexto(call: PluginCall) {
        val texto = call.getString("texto") ?: return call.reject("texto vazio")
        val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, texto)
        call.getString("titulo")?.let { i.putExtra(Intent.EXTRA_SUBJECT, it) }
        activity.startActivity(Intent.createChooser(i, "Compartilhar resposta").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    /** Grava um texto num arquivo do cache e abre o menu de compartilhar do Android com ele (WhatsApp, Drive, Arquivos…). */
    @PluginMethod
    fun compartilharArquivo(call: PluginCall) {
        val nome = (call.getString("nome") ?: "augpt.txt").replace(Regex("[^A-Za-z0-9 ._-]"), "_")
        val conteudo = call.getString("conteudo") ?: return call.reject("sem conteúdo")
        val mime = call.getString("mime") ?: "text/plain"
        try {
            val dir = File(context.cacheDir, "exportar").apply { mkdirs() }
            val f = File(dir, nome)
            f.writeText(conteudo)
            val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", f)
            val i = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_SUBJECT, call.getString("titulo") ?: nome)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.startActivity(Intent.createChooser(i, call.getString("titulo") ?: "Exportar").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
            call.resolve()
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    /** Salva um texto na pasta Downloads/AuGPT do celular. { nome, conteudo, mime } → { caminho, uri } */
    @PluginMethod
    fun salvarDownload(call: PluginCall) {
        val nome = (call.getString("nome") ?: "augpt.txt").replace(Regex("[^A-Za-z0-9 ._-]"), "_")
        val conteudo = call.getString("conteudo") ?: return call.reject("sem conteúdo")
        val mime = call.getString("mime") ?: "text/plain"
        Thread {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    val cr = context.contentResolver
                    val valores = android.content.ContentValues().apply {
                        put(android.provider.MediaStore.Downloads.DISPLAY_NAME, nome)
                        put(android.provider.MediaStore.Downloads.MIME_TYPE, mime)
                        put(android.provider.MediaStore.Downloads.RELATIVE_PATH, "${android.os.Environment.DIRECTORY_DOWNLOADS}/AuGPT")
                        put(android.provider.MediaStore.Downloads.IS_PENDING, 1)
                    }
                    val uri = cr.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, valores) ?: throw RuntimeException("O Android não criou o arquivo")
                    cr.openOutputStream(uri)?.use { it.write(conteudo.toByteArray()) } ?: throw RuntimeException("Não abriu o arquivo")
                    valores.clear(); valores.put(android.provider.MediaStore.Downloads.IS_PENDING, 0)
                    cr.update(uri, valores, null, null)
                    lastDownload = uri to mime
                    call.resolve(JSObject().put("caminho", "Downloads/AuGPT/$nome").put("uri", uri.toString()))
                } else {
                    @Suppress("DEPRECATION")
                    val dir = File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS), "AuGPT").apply { mkdirs() }
                    File(dir, nome).writeText(conteudo)
                    call.resolve(JSObject().put("caminho", "Downloads/AuGPT/$nome"))
                }
            } catch (t: Throwable) {
                call.reject("Não salvou: ${t.message ?: t}")
            }
        }.start()
    }

    private var lastDownload: Pair<Uri, String>? = null

    /** Abre o último arquivo salvo em Downloads (no app de arquivos/leitor). */
    @PluginMethod
    fun abrirDownload(call: PluginCall) {
        val (uri, mime) = lastDownload ?: return call.reject("Nada salvo ainda")
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
            call.resolve()
        } catch (_: Throwable) {
            try { activity.startActivity(Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); call.resolve() } catch (t: Throwable) { call.reject(t.message ?: "") }
        }
    }

    private fun nomeDe(u: Uri): String? = try {
        context.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    } catch (_: Throwable) { null }

    private fun copiarParaCache(u: Uri, pasta: String, padrao: String): Pair<File, String>? = try {
        var nome = (nomeDe(u) ?: u.lastPathSegment ?: padrao).substringAfterLast('/').replace(Regex("[^\\p{L}\\p{N} ._()-]"), "_").take(120)
        if (!nome.contains('.')) {
            val mime = context.contentResolver.getType(u) ?: ""
            nome += when {
                mime.startsWith("image/") -> "." + mime.substringAfter('/').substringBefore('+')
                mime == "application/pdf" -> ".pdf"
                mime.startsWith("text/") -> ".txt"
                else -> ""
            }
        }
        val dir = File(context.cacheDir, pasta).apply { mkdirs() }
        val f = File(dir, "${System.currentTimeMillis()}-$nome")
        context.contentResolver.openInputStream(u)?.use { ent -> f.outputStream().use { ent.copyTo(it) } } ?: throw IllegalStateException()
        f to nome
    } catch (_: Throwable) { null }

    /* ------------------------------ atualizar o app ------------------------------ */

    /** O Android deixa o AuGPT instalar APKs? (permissão "instalar apps desconhecidos") */
    @PluginMethod
    fun podeInstalar(call: PluginCall) {
        val pode = Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()
        call.resolve(JSObject().put("pode", pode))
    }

    /** Abre a tela do Android onde o usuário libera "instalar apps desconhecidos" para o AuGPT. */
    @PluginMethod
    fun abrirPermissaoInstalar(call: PluginCall) {
        val i = Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        try { activity.startActivity(i) } catch (_: Throwable) {
            activity.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
        }
        call.resolve()
    }

    /** Abre o instalador do Android com o APK baixado (caminho relativo a getExternalFilesDir). */
    @PluginMethod
    fun instalarApk(call: PluginCall) {
        val rel = call.getString("caminho") ?: return call.reject("sem caminho")
        val f = File(context.getExternalFilesDir(null), rel)
        if (!f.exists()) return call.reject("APK não encontrado")
        val uri = androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", f)
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            activity.startActivity(i)
            call.resolve()
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    /* ------------------------------ segundo plano e notificações ------------------------------ */

    @PluginMethod
    fun notificacoesEstado(call: PluginCall) {
        call.resolve(JSObject().put("permitido", podeNotificar()))
    }

    @PluginMethod
    fun notificacoesPedir(call: PluginCall) {
        if (Build.VERSION.SDK_INT < 33 || podeNotificar()) return call.resolve(JSObject().put("permitido", podeNotificar()))
        requestPermissionForAlias("notificacoes", call, "retornoNotificacoes")
    }

    @PermissionCallback
    private fun retornoNotificacoes(call: PluginCall) {
        call.resolve(JSObject().put("permitido", podeNotificar()))
    }

    private fun podeNotificar(): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

    /** Liga o serviço que mantém o AuGPT vivo enquanto responde fora da tela. */
    @PluginMethod
    fun segundoPlanoIniciar(call: PluginCall) {
        val i = Intent(context, ServicoResposta::class.java).putExtra("texto", call.getString("texto") ?: "Respondendo…")
        try {
            ContextCompat.startForegroundService(context, i)
            call.resolve()
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    @PluginMethod
    fun segundoPlanoAtualizar(call: PluginCall) {
        ServicoResposta.atualizar(context, call.getString("texto") ?: "")
        call.resolve()
    }

    @PluginMethod
    fun segundoPlanoParar(call: PluginCall) {
        context.stopService(Intent(context, ServicoResposta::class.java))
        call.resolve()
    }

    /** Notificação comum (ex.: "resposta pronta"); tocar abre o app. */
    @PluginMethod
    fun notificar(call: PluginCall) {
        if (!podeNotificar()) return call.resolve(JSObject().put("enviada", false))
        val n = NotificationCompat.Builder(context, CANAL_PRONTA)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(call.getString("titulo") ?: "AuGPT")
            .setContentText(call.getString("texto") ?: "")
            .setStyle(NotificationCompat.BigTextStyle().bigText(call.getString("texto") ?: ""))
            .setContentIntent(abrirApp(context))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .build()
        try { NotificationManagerCompat.from(context).notify(2, n) } catch (_: SecurityException) {}
        call.resolve(JSObject().put("enviada", true))
    }

    companion object {
        const val CANAL_TRABALHO = "trabalhando"
        const val CANAL_PRONTA = "respostas"

        fun criarCanais(ctx: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CANAL_TRABALHO, "AuGPT trabalhando", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Aparece enquanto o AuGPT pesquisa ou escreve com o app fora da tela"
                setShowBadge(false)
            })
            nm.createNotificationChannel(NotificationChannel(CANAL_PRONTA, "Respostas prontas", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Avisa quando uma resposta termina com o app fora da tela"
            })
        }

        fun abrirApp(ctx: Context): PendingIntent {
            val i = Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }
}
