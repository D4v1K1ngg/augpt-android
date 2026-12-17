package com.d4v1k1ngg.augpt

import android.app.ActivityManager
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.result.ActivityResult
import com.getcapacitor.annotation.ActivityCallback
import java.io.File
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.SamplerConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Peça nativa do AuGPT Android:
 *  - Termux: manda comandos para o Termux (instalar/iniciar o SearXNG) pelo RUN_COMMAND.
 *  - LiteRT-LM: roda o Gemma 4 com a GPU do aparelho (motor do Google, arquivos .litertlm).
 */
@CapacitorPlugin(
    name = "AuGPTNativo",
    permissions = [Permission(alias = "termux", strings = ["com.termux.permission.RUN_COMMAND"])],
)
class AuGPTNativo : Plugin() {

    /* ------------------------------ Termux ------------------------------ */

    private val termux = "com.termux"
    private val home = "/data/data/com.termux/files/home"
    private val bash = "/data/data/com.termux/files/usr/bin/bash"

    private fun termuxInstalado(): Boolean = try {
        context.packageManager.getPackageInfo(termux, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    private fun temPermissao() = getPermissionState("termux") == PermissionState.GRANTED

    @PluginMethod
    fun termuxEstado(call: PluginCall) {
        call.resolve(JSObject().put("instalado", termuxInstalado()).put("permissao", termuxInstalado() && temPermissao()))
    }

    @PluginMethod
    fun termuxPedirPermissao(call: PluginCall) {
        if (!termuxInstalado()) return call.reject("Instale o Termux primeiro.")
        if (temPermissao()) return call.resolve(JSObject().put("permissao", true))
        requestPermissionForAlias("termux", call, "retornoPermissao")
    }

    @PermissionCallback
    private fun retornoPermissao(call: PluginCall) {
        call.resolve(JSObject().put("permissao", temPermissao()))
    }

    /** Roda um script bash no Termux. segundoPlano=false abre o terminal para o usuário ver o andamento. */
    @PluginMethod
    fun termuxExecutar(call: PluginCall) {
        val script = call.getString("script") ?: return call.reject("script vazio")
        val segundoPlano = call.getBoolean("segundoPlano", true) ?: true
        if (!termuxInstalado()) return call.reject("Termux não está instalado.")
        if (!temPermissao()) return call.reject("Falta a permissão \"Executar comandos no ambiente Termux\".")
        val intent = Intent().apply {
            setClassName(termux, "com.termux.app.RunCommandService")
            action = "com.termux.RUN_COMMAND"
            putExtra("com.termux.RUN_COMMAND_PATH", bash)
            putExtra("com.termux.RUN_COMMAND_ARGUMENTS", arrayOf("-c", script))
            putExtra("com.termux.RUN_COMMAND_WORKDIR", home)
            putExtra("com.termux.RUN_COMMAND_BACKGROUND", segundoPlano)
            putExtra("com.termux.RUN_COMMAND_SESSION_ACTION", "0") // abre a sessão nova na frente
        }
        try {
            context.startService(intent)
            call.resolve()
        } catch (e: Exception) {
            // o erro mais comum: allow-external-apps=true ainda não está no termux.properties
            call.reject("O Termux recusou o comando: ${e.message}")
        }
    }

    @PluginMethod
    fun termuxAbrir(call: PluginCall) {
        val i = context.packageManager.getLaunchIntentForPackage(termux) ?: return call.reject("Termux não está instalado.")
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    /** Abre a tela do app nas configurações (para tirar o Termux da otimização de bateria). */
    @PluginMethod
    fun abrirConfiguracoesDoApp(call: PluginCall) {
        val pacote = call.getString("pacote") ?: termux
        val i = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pacote"))
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    /* ------------------------------ aparelho ------------------------------ */

    /** RAM, processador, recursos da CPU e a variante do APK — para recomendar modelos que cabem e rodam bem. */
    @PluginMethod
    fun aparelhoInfo(call: PluginCall) {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        val cpuinfo = try { File("/proc/cpuinfo").readText() } catch (_: Throwable) { "" }
        val recursos = Regex("(?m)^Features\\s*:\\s*(.*)$").find(cpuinfo)?.groupValues?.get(1)?.split(" ")?.toSet() ?: emptySet()
        val soc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) "${Build.SOC_MANUFACTURER} ${Build.SOC_MODEL}".trim() else Build.HARDWARE
        val versao = try { context.packageManager.getPackageInfo(context.packageName, 0).versionName } catch (_: Throwable) { "?" }
        call.resolve(
            JSObject()
                .put("ramTotal", mi.totalMem)
                .put("ramLivre", mi.availMem)
                .put("fabricante", Build.MANUFACTURER)
                .put("modelo", Build.MODEL)
                .put("soc", soc)
                .put("android", Build.VERSION.RELEASE)
                .put("api", Build.VERSION.SDK_INT)
                .put("nucleos", Runtime.getRuntime().availableProcessors())
                .put("i8mm", recursos.contains("i8mm"))
                .put("dotprod", recursos.contains("asimddp"))
                .put("variante", BuildConfig.VARIANTE_LLAMA)
                .put("versao", versao),
        )
    }

    private fun pastaModelos(): File = File(context.getExternalFilesDir(null), "modelos").apply { mkdirs() }

    @PluginMethod
    fun espacoLivre(call: PluginCall) {
        val st = StatFs(pastaModelos().path)
        call.resolve(JSObject().put("livre", st.availableBytes).put("total", st.totalBytes))
    }

    /* ------------------------------ downloads (DownloadManager do Android) ------------------------------ */
    // Barra de progresso sempre (o próprio Android segue os redirecionamentos do Hugging Face), notificação,
    // continua com o app fechado e retoma se a conexão cair.

    private val dm get() = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    @PluginMethod
    fun baixarIniciar(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("url vazia")
        val arquivo = call.getString("arquivo") ?: return call.reject("arquivo vazio")
        val titulo = call.getString("titulo") ?: arquivo
        val parcial = File(pastaModelos(), "$arquivo.parcial")
        parcial.delete()
        val pedido = DownloadManager.Request(Uri.parse(url))
            .setTitle("AuGPT · $titulo")
            .setDescription("Baixando modelo")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalFilesDir(context, null, "modelos/$arquivo.parcial")
            .setAllowedOverMetered(call.getBoolean("dadosMoveis", true) ?: true)
            .setAllowedOverRoaming(false)
        try {
            val id = dm.enqueue(pedido)
            call.resolve(JSObject().put("id", id))
        } catch (e: Exception) {
            call.reject("Não foi possível iniciar o download: ${e.message}")
        }
    }

    @PluginMethod
    fun baixarEstado(call: PluginCall) {
        val id = call.getLong("id") ?: return call.reject("id vazio")
        dm.query(DownloadManager.Query().setFilterById(id)).use { c ->
            if (c == null || !c.moveToFirst()) return call.resolve(JSObject().put("estado", "sumiu"))
            val status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
            val motivo = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
            val estado = when (status) {
                DownloadManager.STATUS_PENDING -> "esperando"
                DownloadManager.STATUS_RUNNING -> "baixando"
                DownloadManager.STATUS_PAUSED -> "pausado"
                DownloadManager.STATUS_SUCCESSFUL -> "ok"
                else -> "falhou"
            }
            val porque = when {
                status == DownloadManager.STATUS_PAUSED && motivo == DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "esperando conexão"
                status == DownloadManager.STATUS_PAUSED && motivo == DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "esperando Wi-Fi"
                status == DownloadManager.STATUS_PAUSED && motivo == DownloadManager.PAUSED_WAITING_TO_RETRY -> "conexão caiu, vai tentar de novo"
                status == DownloadManager.STATUS_FAILED && motivo == DownloadManager.ERROR_INSUFFICIENT_SPACE -> "sem espaço no celular"
                status == DownloadManager.STATUS_FAILED && motivo == DownloadManager.ERROR_HTTP_DATA_ERROR -> "erro de conexão"
                status == DownloadManager.STATUS_FAILED && motivo >= 400 -> "o servidor respondeu HTTP $motivo"
                status == DownloadManager.STATUS_FAILED -> "erro $motivo"
                else -> ""
            }
            call.resolve(
                JSObject()
                    .put("estado", estado)
                    .put("motivo", porque)
                    .put("bytes", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)))
                    .put("total", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))),
            )
        }
    }

    @PluginMethod
    fun baixarCancelar(call: PluginCall) {
        val id = call.getLong("id") ?: return call.reject("id vazio")
        dm.remove(id)
        call.resolve()
    }

    /* ------------------------------ importar modelo do celular ------------------------------ */

    @PluginMethod
    fun importarModelo(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        startActivityForResult(call, intent, "retornoImportar")
    }

    @ActivityCallback
    private fun retornoImportar(call: PluginCall, resultado: ActivityResult) {
        val uri = resultado.data?.data ?: return call.reject("Nenhum arquivo escolhido.")
        val cr = context.contentResolver
        var nome = "modelo"
        var tamanho = -1L
        cr.query(uri, null, null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { nome = c.getString(it) }
                c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 }?.let { tamanho = c.getLong(it) }
            }
        }
        if (!nome.endsWith(".gguf", true) && !nome.endsWith(".litertlm", true)) {
            return call.reject("Escolha um arquivo .gguf ou .litertlm (o escolhido foi \"$nome\").")
        }
        escopo.launch {
            val destino = File(pastaModelos(), nome)
            val parcial = File(pastaModelos(), "$nome.parcial")
            try {
                cr.openInputStream(uri).use { entrada ->
                    parcial.outputStream().use { saida ->
                        val buf = ByteArray(1 shl 20)
                        var copiados = 0L
                        var ultimo = 0L
                        while (true) {
                            val n = entrada!!.read(buf)
                            if (n < 0) break
                            saida.write(buf, 0, n)
                            copiados += n
                            if (copiados - ultimo > 32L * 1024 * 1024) {
                                ultimo = copiados
                                notifyListeners("importarProgresso", JSObject().put("bytes", copiados).put("total", tamanho))
                            }
                        }
                    }
                }
                destino.delete()
                parcial.renameTo(destino)
                call.resolve(JSObject().put("arquivo", nome).put("bytes", destino.length()))
            } catch (t: Throwable) {
                parcial.delete()
                call.reject("Não foi possível copiar o arquivo: ${t.message}")
            }
        }
    }

    /* ------------------------------ LiteRT-LM (Gemma 4) ------------------------------ */

    private val escopo = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var motor: Engine? = null
    private var chaveCarregada: String? = null
    private var backendAtual = ""
    private var geracao: Job? = null

    /** Carrega um .litertlm. Tenta a GPU e cai para a CPU se a GPU não iniciar. */
    @PluginMethod
    fun litertCarregar(call: PluginCall) {
        val caminho = call.getString("caminho")?.removePrefix("file://") ?: return call.reject("caminho vazio")
        val querGpu = call.getBoolean("gpu", true) ?: true
        val tokens = call.getInt("contexto", 8192) ?: 8192
        val chave = "$caminho|$querGpu|$tokens"
        escopo.launch {
            if (motor != null && chave == chaveCarregada) {
                call.resolve(JSObject().put("backend", backendAtual))
                return@launch
            }
            liberarMotor()
            val tentativas = if (querGpu) listOf("gpu", "cpu") else listOf("cpu")
            var erro: Throwable? = null
            for (b in tentativas) {
                var e: Engine? = null
                try {
                    e = Engine(
                        EngineConfig(
                            modelPath = caminho,
                            backend = if (b == "gpu") Backend.GPU() else Backend.CPU(),
                            maxNumTokens = tokens,
                            cacheDir = context.cacheDir.path,
                        ),
                    )
                    e.initialize()
                    motor = e
                    chaveCarregada = chave
                    backendAtual = b
                    call.resolve(JSObject().put("backend", b).put("erroGpu", erro?.message))
                    return@launch
                } catch (t: Throwable) {
                    erro = t
                    try { e?.close() } catch (_: Throwable) {}
                }
            }
            call.reject("Não foi possível carregar o modelo: ${erro?.message}")
        }
    }

    /**
     * Gera uma resposta. Manda o texto acumulado no evento "litertToken" ({ id, texto }) e
     * resolve com { texto, parado } no fim.
     */
    @PluginMethod
    fun litertGerar(call: PluginCall) {
        val m = motor ?: return call.reject("Nenhum modelo LiteRT carregado.")
        val id = call.getString("id") ?: ""
        val sistema = call.getString("sistema")?.takeIf { it.isNotBlank() } ?: "Você é um assistente útil."
        val mensagem = call.getString("mensagem") ?: ""
        val temperatura = call.getDouble("temperatura") ?: 0.6
        val maxTokens = call.getInt("maxTokens", 1024) ?: 1024
        val historico = call.getArray("historico")
        val iniciais = mutableListOf<Message>()
        if (historico != null) {
            for (i in 0 until historico.length()) {
                val o = historico.getJSONObject(i)
                val texto = o.optString("content")
                iniciais.add(if (o.optString("role") == "assistant") Message.model(texto) else Message.user(texto))
            }
        }
        geracao?.cancel()
        geracao = escopo.launch {
            val config = ConversationConfig(
                systemInstruction = Contents.of(sistema),
                initialMessages = iniciais,
                samplerConfig = SamplerConfig(topK = 64, topP = 0.95, temperature = temperatura),
                maxOutputToken = maxTokens,
            )
            val conversa = m.createConversation(config)
            val texto = StringBuilder()
            try {
                conversa.sendMessageAsync(mensagem).collect { pedaco ->
                    texto.append(pedaco.toString())
                    notifyListeners("litertToken", JSObject().put("id", id).put("texto", texto.toString()))
                }
                call.resolve(JSObject().put("texto", texto.toString()).put("parado", false))
            } catch (c: CancellationException) {
                call.resolve(JSObject().put("texto", texto.toString()).put("parado", true))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            } finally {
                try { conversa.close() } catch (_: Throwable) {}
            }
        }
    }

    @PluginMethod
    fun litertParar(call: PluginCall) {
        geracao?.cancel()
        call.resolve()
    }

    @PluginMethod
    fun litertLiberar(call: PluginCall) {
        escopo.launch {
            liberarMotor()
            call.resolve()
        }
    }

    private fun liberarMotor() {
        geracao?.cancel()
        try { motor?.close() } catch (_: Throwable) {}
        motor = null
        chaveCarregada = null
        backendAtual = ""
    }

    override fun handleOnDestroy() {
        liberarMotor()
        super.handleOnDestroy()
    }
}
