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
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import com.google.ai.edge.litertlm.RepetitionPenaltyConfig
import com.google.ai.edge.litertlm.SpeculativeDecodingConfig
import com.google.ai.edge.litertlm.SpeculativeDecodingMode
import com.google.ai.edge.litertlm.ExperimentalApi
import com.google.ai.edge.litertlm.ExperimentalFlags
import com.google.ai.edge.litertlm.BenchmarkInfo
import com.google.ai.edge.litertlm.benchmark
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.async
import java.security.MessageDigest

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
                .put("versao", versao)
                .put("commit", BuildConfig.COMMIT)
                .put("codigo", try { androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0)) } catch (_: Throwable) { 0L }),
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
        val pasta = call.getString("pasta") ?: "modelos" // a voz usa "voz/supertonic"
        val parcial = File(context.getExternalFilesDir(null), "$pasta/$arquivo.parcial")
        parcial.parentFile?.mkdirs()
        parcial.delete()
        val pedido = DownloadManager.Request(Uri.parse(url))
            .setTitle("AuGPT · $titulo")
            .setDescription(call.getString("descricao") ?: "Baixando")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalFilesDir(context, null, "$pasta/$arquivo.parcial")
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
        // getLong do Capacitor devolve null para números pequenos (o JSON os lê como Integer)
        val id = call.data.optLong("id", -1L).takeIf { it >= 0 } ?: return call.reject("id vazio")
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
        // getLong do Capacitor devolve null para números pequenos (o JSON os lê como Integer)
        val id = call.data.optLong("id", -1L).takeIf { it >= 0 } ?: return call.reject("id vazio")
        dm.remove(id)
        call.resolve()
    }

    /* ------------------------------ interromper falando (detector de voz com cancelamento de eco) ------------------------------ */

    @Volatile private var vadRodando = false
    private var vadLinha: Thread? = null

    /**
     * Enquanto o AuGPT fala, escuta o microfone (fonte de chamada: com cancelamento de eco e redução de ruído).
     * Aprende o nível de fundo nos primeiros ~0,6 s (inclui o eco que sobrou da própria voz) e avisa
     * "vadFala" quando alguém fala claramente acima disso por ~0,3 s.
     */
    @PluginMethod
    fun vadIniciar(call: PluginCall) {
        if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) return call.reject("sem permissão do microfone")
        vadPararInterno()
        // margens maiores: com 7–11 dB o eco da própria voz do AuGPT disparava (relatório de 20/12)
        val margem = when (call.getString("sensibilidade") ?: "media") { "alta" -> 11.0; "baixa" -> 20.0; else -> 15.0 }
        vadRodando = true
        val linha = Thread {
            val taxa = 16000
            val min = android.media.AudioRecord.getMinBufferSize(taxa, android.media.AudioFormat.CHANNEL_IN_MONO, android.media.AudioFormat.ENCODING_PCM_16BIT)
            @Suppress("MissingPermission")
            val rec = try {
                android.media.AudioRecord(android.media.MediaRecorder.AudioSource.VOICE_COMMUNICATION, taxa, android.media.AudioFormat.CHANNEL_IN_MONO, android.media.AudioFormat.ENCODING_PCM_16BIT, maxOf(min, 3200))
            } catch (_: Throwable) { null }
            if (rec == null || rec.state != android.media.AudioRecord.STATE_INITIALIZED) { rec?.release(); vadRodando = false; return@Thread }
            val eco = if (android.media.audiofx.AcousticEchoCanceler.isAvailable()) android.media.audiofx.AcousticEchoCanceler.create(rec.audioSessionId)?.apply { enabled = true } else null
            val ruido = if (android.media.audiofx.NoiseSuppressor.isAvailable()) android.media.audiofx.NoiseSuppressor.create(rec.audioSessionId)?.apply { enabled = true } else null
            val quadro = ShortArray(320) // 20 ms
            var fundo = -60.0
            var aprendidos = 0
            var acima = 0
            var falhas = 0
            try {
                rec.startRecording()
                while (vadRodando) {
                    val n = rec.read(quadro, 0, quadro.size)
                    if (n <= 0) continue
                    var soma = 0.0
                    for (i in 0 until n) soma += quadro[i].toDouble() * quadro[i]
                    val db = 10 * kotlin.math.log10(soma / n / (32768.0 * 32768.0) + 1e-10)
                    if (aprendidos < 30) { fundo = if (aprendidos == 0) db else fundo * 0.85 + db * 0.15; aprendidos++; continue }
                    val limiar = maxOf(fundo + margem, -36.0)
                    if (db > limiar) { acima++; falhas = 0 } else {
                        if (acima > 0 && ++falhas > 4) { acima = 0; falhas = 0 }
                        fundo = fundo * 0.97 + db * 0.03 // o fundo acompanha devagar (fala do AuGPT varia)
                    }
                    if (acima >= 30) { // ~0,6 s de fala contínua (tosse, eco e palavra solta não contam)
                        notifyListeners("vadFala", JSObject().put("db", db).put("fundo", fundo))
                        acima = 0
                        vadRodando = false
                    }
                }
            } catch (_: Throwable) {
            } finally {
                try { rec.stop() } catch (_: Throwable) {}
                eco?.release(); ruido?.release(); rec.release()
            }
        }
        vadLinha = linha
        linha.start()
        call.resolve()
    }

    private fun vadPararInterno() {
        vadRodando = false
        vadLinha?.join(300)
        vadLinha = null
    }

    @PluginMethod
    fun vadParar(call: PluginCall) { vadPararInterno(); call.resolve() }

    /* ------------------------------ ditado do modo voz (eventos ditadoPronto / ditadoParcial / ditadoFim) ------------------------------ */

    private val ditado by lazy {
        Ditado(context) { evento, dados ->
            val o = JSObject()
            dados.keys().forEach { k -> o.put(k, dados.get(k)) }
            notifyListeners(evento, o)
        }
    }

    /** { silencioMs = 1800, continuarMs = 1400, maxMs = 30000 } */
    @PluginMethod
    fun ditadoIniciar(call: PluginCall) {
        if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            return call.reject("Permissão do microfone negada.")
        if (!android.speech.SpeechRecognizer.isRecognitionAvailable(context)) return call.reject("Reconhecimento de voz indisponível. Instale/ative o app Google.")
        ditado.preferido = call.getString("reconhecedor")?.takeIf { it.isNotBlank() && it != "auto" }
        ditado.iniciar(call.getInt("silencioMs", 1800)!!, call.getInt("continuarMs", 1400)!!, call.getInt("maxMs", 30000)!!, call.getInt("esperaMs", 7000)!!)
        call.resolve()
    }

    @PluginMethod
    fun ditadoParar(call: PluginCall) { ditado.parar(call.getString("motivo") ?: "parado"); call.resolve() }

    /* ------------------------------ downloads próprios (velocidade, pausar, continuar) ------------------------------ */

    @PluginMethod
    fun baixar2Iniciar(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("url vazia")
        val arquivo = call.getString("arquivo") ?: return call.reject("arquivo vazio")
        val pasta = call.getString("pasta") ?: "modelos"
        val destino = File(context.getExternalFilesDir(null), "$pasta/$arquivo.parcial")
        val t = Baixador.novo(context, url, destino, call.getString("titulo") ?: arquivo, call.getBoolean("dadosMoveis", true) ?: true)
        call.resolve(JSObject().put("id", t.id))
    }

    @PluginMethod
    fun baixar2Estado(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("id vazio")
        val t = Baixador.pegar(context, id) ?: Baixador.tarefasConcluidas[id] ?: return call.resolve(JSObject().put("estado", "sumiu"))
        call.resolve(JSObject().put("estado", t.estado).put("motivo", t.motivo).put("bytes", t.bytes).put("total", t.total).put("velocidade", t.velocidade))
    }

    @PluginMethod
    fun baixar2Pausar(call: PluginCall) { call.getString("id")?.let { Baixador.pausar(it) }; call.resolve() }

    @PluginMethod
    fun baixar2Continuar(call: PluginCall) { call.getString("id")?.let { Baixador.continuar(context, it) }; call.resolve() }

    @PluginMethod
    fun baixar2Cancelar(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("id vazio")
        Thread { Baixador.cancelar(id); call.resolve() }.start()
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

    /** SHA-256 de um arquivo da pasta do app (confere os downloads da voz). caminho relativo a files externos. */
    @PluginMethod
    fun sha256Arquivo(call: PluginCall) {
        val rel = call.getString("caminho") ?: return call.reject("caminho vazio")
        escopo.launch {
            try {
                val f = File(context.getExternalFilesDir(null), rel)
                val md = MessageDigest.getInstance("SHA-256")
                f.inputStream().use { ent ->
                    val buf = ByteArray(1 shl 20)
                    while (true) { val n = ent.read(buf); if (n < 0) break; md.update(buf, 0, n) }
                }
                call.resolve(JSObject().put("sha256", md.digest().joinToString("") { "%02x".format(it) }).put("bytes", f.length()))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /* ------------------------------ EmbeddingGemma (escolha dos trechos da pesquisa) ------------------------------ */

    private var embed: Embeddings? = null
    private fun pastaEmbed() = File(context.getExternalFilesDir(null), "pesquisa/embeddinggemma")

    @PluginMethod
    fun embedCarregar(call: PluginCall) {
        escopo.launch {
            try {
                val e = embed ?: Embeddings(pastaEmbed()).also { embed = it }
                val t0 = System.currentTimeMillis()
                e.carregar(threadsEmbed())
                call.resolve(JSObject().put("ms", System.currentTimeMillis() - t0))
            } catch (t: Throwable) {
                embed = null
                call.reject("Não foi possível carregar o EmbeddingGemma: ${t.message}")
            }
        }
    }

    /** Núcleos para o EmbeddingGemma: todos menos 2 (para a interface e o áudio), até 6. */
    private fun threadsEmbed() = (Runtime.getRuntime().availableProcessors() - 2).coerceIn(2, 6)

    /** { consulta: [ids], textos: [[ids], ...] } → { notas: [cosseno, ...] } */
    @PluginMethod
    fun embedPontuar(call: PluginCall) {
        val consulta = call.getArray("consulta") ?: return call.reject("sem consulta")
        val textos = call.getArray("textos") ?: return call.reject("sem textos")
        val q = LongArray(consulta.length()) { consulta.getLong(it) }
        val lista = (0 until textos.length()).map { i -> val a = textos.getJSONArray(i); LongArray(a.length()) { a.getLong(it) } }
        escopo.launch {
            try {
                val e = embed ?: Embeddings(pastaEmbed()).also { embed = it }
                e.carregar(threadsEmbed())
                val t0 = System.currentTimeMillis()
                val notas = e.pontuar(q, lista)
                val arr = com.getcapacitor.JSArray()
                for (n in notas) arr.put(n.toDouble())
                call.resolve(JSObject().put("notas", arr).put("ms", System.currentTimeMillis() - t0))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /* ------------------------------ Biblioteca (conhecimento offline) ------------------------------ */

    private val biblioteca by lazy { Biblioteca(File(context.filesDir, "biblioteca")) }

    private fun idsDe(a: org.json.JSONArray) = LongArray(a.length()) { a.getLong(it) }

    /** { cat, doc, textos: [[ids]] } → acrescenta os vetores ao índice. { n } */
    @PluginMethod
    fun bibIndexar(call: PluginCall) {
        val cat = call.getString("cat") ?: return call.reject("sem categoria")
        val doc = call.getString("doc") ?: return call.reject("sem documento")
        val textos = call.getArray("textos") ?: return call.reject("sem textos")
        val lista = (0 until textos.length()).map { idsDe(textos.getJSONArray(it)) }
        escopo.launch {
            try {
                val e = embed ?: Embeddings(pastaEmbed()).also { embed = it }
                e.carregar(threadsEmbed())
                val vets = ArrayList<FloatArray>(lista.size)
                // lotes de tamanhos parecidos; a ordem original é mantida no índice
                val ordem = lista.indices.sortedBy { lista[it].size }
                val resultado = arrayOfNulls<FloatArray>(lista.size)
                for (bloco in ordem.chunked(8)) {
                    val vs = e.vetores(bloco.map { lista[it] })
                    bloco.forEachIndexed { k, idx -> resultado[idx] = vs[k] }
                }
                resultado.forEach { vets.add(it!!) }
                biblioteca.acrescentar(cat, doc, vets)
                call.resolve(JSObject().put("n", vets.size))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /** { cats: [...], consulta: [ids], k } → { achados: [{ cat, doc, i, nota }] } */
    @PluginMethod
    fun bibBuscar(call: PluginCall) {
        val cats = call.getArray("cats")?.let { a -> List(a.length()) { a.getString(it) } } ?: emptyList()
        val consulta = call.getArray("consulta") ?: return call.reject("sem consulta")
        val k = call.getInt("k", 8) ?: 8
        val q = idsDe(consulta)
        escopo.launch {
            try {
                val e = embed ?: Embeddings(pastaEmbed()).also { embed = it }
                e.carregar(threadsEmbed())
                val v = e.vetores(listOf(q))[0]
                val arr = com.getcapacitor.JSArray()
                for (a in biblioteca.buscar(cats, v, k)) arr.put(JSObject().put("cat", a.cat).put("doc", a.doc).put("i", a.i).put("nota", a.nota.toDouble()))
                call.resolve(JSObject().put("achados", arr))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /** { cat, k } → { temas: [{ tamanho, exemplos: [{ doc, i }] }], total } */
    @PluginMethod
    fun bibTemas(call: PluginCall) {
        val cat = call.getString("cat") ?: return call.reject("sem categoria")
        val k = call.getInt("k", 5) ?: 5
        escopo.launch {
            try {
                val arr = com.getcapacitor.JSArray()
                for (t in biblioteca.temas(cat, k)) {
                    val ex = com.getcapacitor.JSArray()
                    t.exemplos.forEach { (d, i) -> ex.put(JSObject().put("doc", d).put("i", i)) }
                    arr.put(JSObject().put("tamanho", t.tamanho).put("exemplos", ex))
                }
                call.resolve(JSObject().put("temas", arr).put("total", biblioteca.contar(cat)))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /** { cat, doc? } apaga o documento (ou a categoria inteira) do índice. */
    @PluginMethod
    fun bibApagar(call: PluginCall) {
        val cat = call.getString("cat") ?: return call.reject("sem categoria")
        biblioteca.apagar(cat, call.getString("doc"))
        call.resolve()
    }

    @PluginMethod
    fun embedLiberar(call: PluginCall) {
        embed?.liberar()
        embed = null
        call.resolve()
    }

    /* ------------------------------ áudio (converter e gravar) ------------------------------ */

    /**
     * { caminho (absoluto), pasta (relativa a filesDir), segundos } → { pedacos: [caminhos WAV 16 kHz mono], duracao }
     */
    @PluginMethod
    fun audioPreparar(call: PluginCall) {
        val entrada = File(call.getString("caminho")?.removePrefix("file://") ?: return call.reject("sem caminho"))
        val pasta = File(context.filesDir, call.getString("pasta") ?: "anexos/audio")
        val seg = (call.getInt("segundos", 30) ?: 30).coerceIn(5, 120)
        escopo.launch {
            try {
                val (partes, duracao) = Audio.converter(entrada, pasta, seg)
                val arr = com.getcapacitor.JSArray()
                partes.forEach { arr.put(it.absolutePath) }
                call.resolve(JSObject().put("pedacos", arr).put("duracao", duracao))
            } catch (t: Throwable) {
                call.reject("Não consegui ler o áudio: ${t.message}")
            }
        }
    }

    private var gravador: Audio.Gravador? = null
    private var arquivoGravacao: File? = null

    /** Começa a gravar do microfone (16 kHz mono). Eventos "gravarNivel" { nivel 0–1 } a cada 100 ms. */
    @PluginMethod
    fun gravarIniciar(call: PluginCall) {
        gravador?.cancelar()
        val f = File(context.cacheDir, "gravacao-${System.currentTimeMillis()}.wav")
        try {
            val g = Audio.Gravador(f) { n -> notifyListeners("gravarNivel", JSObject().put("nivel", n.toDouble())) }
            g.iniciar()
            gravador = g
            arquivoGravacao = f
            // gravação longa (reunião): serviço de microfone para continuar com a tela apagada
            if (call.getBoolean("segundoPlano") == true) try {
                androidx.core.content.ContextCompat.startForegroundService(context, android.content.Intent(context, ServicoGravacao::class.java))
            } catch (_: Throwable) {}
            call.resolve()
        } catch (t: Throwable) {
            gravador = null
            call.reject(t.message ?: t.toString())
        }
    }

    /** Para a gravação: { caminho, duracao }. */
    @PluginMethod
    fun gravarParar(call: PluginCall) {
        val g = gravador ?: return call.reject("não está gravando")
        gravador = null
        context.stopService(android.content.Intent(context, ServicoGravacao::class.java))
        escopo.launch {
            try {
                val d = g.parar()
                call.resolve(JSObject().put("caminho", arquivoGravacao!!.absolutePath).put("duracao", d))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    @PluginMethod
    fun gravarCancelar(call: PluginCall) {
        gravador?.cancelar()
        gravador = null
        context.stopService(android.content.Intent(context, ServicoGravacao::class.java))
        arquivoGravacao?.delete()
        call.resolve()
    }

    /* ------------------------------ OCR (ML Kit, no aparelho) ------------------------------ */

    /** Lê o texto de uma foto: { texto, linhas: [...] }. Ajuda o Gemma com marcas, rótulos e botões. */
    @PluginMethod
    fun ocrImagem(call: PluginCall) {
        val caminho = call.getString("caminho")?.removePrefix("file://") ?: return call.reject("sem caminho")
        try {
            val img = com.google.mlkit.vision.common.InputImage.fromFilePath(context, android.net.Uri.fromFile(File(caminho)))
            val leitor = com.google.mlkit.vision.text.TextRecognition.getClient(com.google.mlkit.vision.text.latin.TextRecognizerOptions.DEFAULT_OPTIONS)
            leitor.process(img)
                .addOnSuccessListener { r ->
                    val linhas = com.getcapacitor.JSArray()
                    r.textBlocks.forEach { b -> b.lines.forEach { l -> if (l.text.isNotBlank()) linhas.put(l.text) } }
                    call.resolve(JSObject().put("texto", r.text).put("linhas", linhas))
                    leitor.close()
                }
                .addOnFailureListener { e ->
                    call.reject(e.message ?: e.toString())
                    leitor.close()
                }
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    /* ------------------------------ MobileCLIP (identificar imagens) ------------------------------ */

    private var clip: Clip? = null
    private fun pastaClip() = File(context.getExternalFilesDir(null), "visao/mobileclip")

    @PluginMethod
    fun clipCarregar(call: PluginCall) {
        escopo.launch {
            try {
                val c = clip ?: Clip(pastaClip()).also { clip = it }
                c.carregar(call.getInt("threads", 4) ?: 4)
                call.resolve()
            } catch (t: Throwable) {
                clip = null
                call.reject("Não foi possível carregar o MobileCLIP: ${t.message}")
            }
        }
    }

    /**
     * { foto: caminho, textos: [[ids]], urls: [[url…] por hipótese] } →
     * { texto: [cosseno por texto], imagens: [[cosseno por url, -2 se não baixou]] }
     */
    @PluginMethod
    fun clipPontuar(call: PluginCall) {
        val foto = call.getString("foto")?.removePrefix("file://") ?: return call.reject("sem foto")
        val textos = call.getArray("textos")
        val urls = call.getArray("urls")
        escopo.launch {
            try {
                val c = clip ?: Clip(pastaClip()).also { clip = it }
                c.carregar(4)
                val bmp = Clip.abrirFoto(foto) ?: error("não consegui abrir a foto")
                val vFoto = c.vetorImagem(bmp)
                bmp.recycle()
                val rTexto = com.getcapacitor.JSArray()
                if (textos != null) for (i in 0 until textos.length()) {
                    val a = textos.getJSONArray(i)
                    val ids = LongArray(a.length()) { a.getLong(it) }
                    rTexto.put(Clip.cos(vFoto, c.vetorTexto(ids)).toDouble())
                }
                val rImg = com.getcapacitor.JSArray()
                if (urls != null) {
                    // baixa as miniaturas em paralelo; o modelo roda uma de cada vez
                    val listas = (0 until urls.length()).map { i -> val a = urls.getJSONArray(i); List(a.length()) { a.getString(it) } }
                    val baixadas = kotlinx.coroutines.coroutineScope {
                        listas.map { l -> l.map { u -> async(Dispatchers.IO) { Clip.baixarImagem(u) } } }.map { l -> l.map { it.await() } }
                    }
                    for (l in baixadas) {
                        val arr = com.getcapacitor.JSArray()
                        for (b in l) {
                            if (b == null) { arr.put(-2.0); continue }
                            val v = try { c.vetorImagem(b) } catch (_: Throwable) { null }
                            b.recycle()
                            arr.put(if (v == null) -2.0 else Clip.cos(vFoto, v).toDouble())
                        }
                        rImg.put(arr)
                    }
                }
                call.resolve(JSObject().put("texto", rTexto).put("imagens", rImg))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    @PluginMethod
    fun clipLiberar(call: PluginCall) {
        clip?.liberar()
        clip = null
        call.resolve()
    }

    /* ------------------------------ voz Supertonic ------------------------------ */

    private var voz: Supertonic? = null
    private var fala: Job? = null
    private var falaId = ""
    private var faixa: android.media.AudioTrack? = null

    private fun pastaVoz() = File(context.getExternalFilesDir(null), "voz/supertonic")

    @PluginMethod
    fun supertonicCarregar(call: PluginCall) {
        escopo.launch {
            try {
                val v = voz ?: Supertonic(pastaVoz()).also { voz = it }
                val t0 = System.currentTimeMillis()
                v.carregar(threadsVoz())
                call.resolve(JSObject().put("ms", System.currentTimeMillis() - t0))
            } catch (t: Throwable) {
                voz = null
                call.reject("Não foi possível carregar a voz: ${t.message}")
            }
        }
    }

    /**
     * Fala uma lista de trechos (cada um já em ids). Gera o próximo enquanto o anterior toca.
     * Eventos "vozEstado": { id, estado: 'falando' | 'fim' | 'erro', trecho, erro }.
     */
    @PluginMethod
    fun supertonicFalar(call: PluginCall) {
        val trechos = call.getArray("trechos") ?: return call.reject("sem trechos")
        val nome = call.getString("voz") ?: "M1"
        val velocidade = (call.getDouble("velocidade") ?: 1.0).toFloat()
        val id = call.getString("id") ?: ""
        val lista = (0 until trechos.length()).map { i ->
            val a = trechos.getJSONArray(i)
            LongArray(a.length()) { a.getLong(it) }
        }
        pararFala()
        call.resolve()
        falaId = id
        fala = escopo.launch {
            val v = voz ?: Supertonic(pastaVoz()).also { voz = it }
            var track: android.media.AudioTrack? = null
            try {
                v.carregar(threadsVoz())
                if (!isActive) return@launch
                track = Supertonic.novoAudioTrack(v.taxaDeAmostragem)
                faixa = track
                val taxa = v.taxaDeAmostragem.toDouble()
                val pronto = ArrayList<FloatArray>()
                val fila = Channel<FloatArray>(Channel.UNLIMITED)
                var tocando = false
                var gerado = 0.0 // segundos de áudio gerados
                var gasto = 0.0 // segundos gastos gerando
                val t = track
                val tocador = launch {
                    for (pcm in fila) {
                        // a faixa pode ter sido solta por um "parar" no meio: não toca (e não derruba o app)
                        if (t.state != android.media.AudioTrack.STATE_INITIALIZED) break
                        if (!tocando) {
                            try { t.play() } catch (_: IllegalStateException) { break }
                            tocando = true
                        }
                        var feito = 0
                        while (feito < pcm.size && isActive) {
                            val n = try { t.write(pcm, feito, pcm.size - feito, android.media.AudioTrack.WRITE_NON_BLOCKING) } catch (_: Throwable) { -1 }
                            if (n < 0) break
                            feito += n
                            if (feito < pcm.size) kotlinx.coroutines.delay(15)
                        }
                        if (!isActive) break
                    }
                }
                // quanto falta gerar (estimado pelas letras) — para decidir quanto juntar antes de tocar
                val letras = lista.map { it.size.toDouble() }
                val totalLetras = letras.sum()
                var letrasFeitas = 0.0
                var soltou = false
                for ((i, ids) in lista.withIndex()) {
                    if (!isActive) break
                    val t0 = System.nanoTime()
                    val pcm = v.sintetizar(ids, nome, velocidade)
                    gasto += (System.nanoTime() - t0) / 1e9
                    gerado += pcm.size / taxa
                    letrasFeitas += letras[i]
                    if (i == 0) notifyListeners("vozEstado", JSObject().put("id", id).put("estado", "falando").put("rtf", if (gerado > 0) gasto / gerado else 0.0))
                    if (pcm.isEmpty()) continue
                    if (soltou) { fila.send(pcm); continue }
                    pronto.add(pcm)
                    // celular mais lento que a fala: junta áudio suficiente para não parar no meio.
                    // Toca quando o que já está pronto cobre o tempo que falta gerar o resto.
                    val rtf = if (gerado > 0) gasto / gerado else 1.0
                    val faltaLetras = totalLetras - letrasFeitas
                    val faltaAudio = if (letrasFeitas > 0) gerado * faltaLetras / letrasFeitas else 0.0
                    val faltaGerar = faltaAudio * rtf
                    // pronto (gerado) ≥ tempo extra que o resto leva para gerar além de tocar (faltaGerar − faltaAudio)
                    if (gerado >= faltaGerar - faltaAudio + 0.3 || faltaLetras <= 0) {
                        pronto.forEach { fila.send(it) }
                        pronto.clear()
                        soltou = true
                    }
                }
                pronto.forEach { fila.send(it) }
                fila.close()
                tocador.join()
                // espera o que ainda está no buffer do AudioTrack terminar de tocar
                kotlinx.coroutines.delay(350)
                notifyListeners("vozEstado", JSObject().put("id", id).put("estado", "fim").put("rtf", if (gerado > 0) gasto / gerado else 0.0))
            } catch (c: CancellationException) {
                notifyListeners("vozEstado", JSObject().put("id", id).put("estado", "fim"))
            } catch (t: Throwable) {
                notifyListeners("vozEstado", JSObject().put("id", id).put("estado", "erro").put("erro", t.message ?: t.toString()))
            } finally {
                // solta só a SUA faixa: a de uma fala nova (que já começou) não é mexida
                try { track?.stop() } catch (_: Throwable) {}
                try { track?.release() } catch (_: Throwable) {}
                if (faixa === track) faixa = null
            }
        }
    }

    /** Núcleos para a voz: até 6 (os grandes do processador); mais que isso disputa com a interface. */
    private fun threadsVoz() = Runtime.getRuntime().availableProcessors().coerceIn(2, 6)

    private fun pararFala() {
        val tinha = fala?.isActive == true
        fala?.cancel()
        fala = null
        try { faixa?.pause(); faixa?.flush() } catch (_: Throwable) {}
        if (tinha) notifyListeners("vozEstado", JSObject().put("id", falaId).put("estado", "parado"))
    }

    @PluginMethod
    fun supertonicParar(call: PluginCall) {
        pararFala()
        call.resolve()
    }

    @PluginMethod
    fun supertonicLiberar(call: PluginCall) {
        pararFala()
        escopo.launch {
            voz?.liberar()
            voz = null
            call.resolve()
        }
    }

    /* ------------------------------ LiteRT-LM (Gemma 4) ------------------------------ */

    // erro não tratado numa tarefa de fundo vira um aviso no log, não derruba o app inteiro
    private val semDerrubar = kotlinx.coroutines.CoroutineExceptionHandler { _, t -> android.util.Log.e("AuGPT", "erro numa tarefa de fundo", t) }
    private val escopo = CoroutineScope(SupervisorJob() + Dispatchers.Default + semDerrubar)
    private var motor: Engine? = null
    private var chaveCarregada: String? = null
    private var backendAtual = ""
    private var mtpAtual = ""
    private var visaoAtual = false
    private var audioAtual = false
    private var geracao: Job? = null

    /** "auto" | "ligado" | "desligado" → modo do MTP (drafter de previsão de vários tokens). */
    private fun modoMtp(m: String?): SpeculativeDecodingMode = when (m) {
        "ligado" -> SpeculativeDecodingMode.ON
        "desligado" -> SpeculativeDecodingMode.OFF
        else -> SpeculativeDecodingMode.ADAPTIVE
    }

    private fun infoParaJs(i: BenchmarkInfo): JSObject = JSObject()
        .put("inicio", i.initTimeInSecond)
        .put("primeiroToken", i.timeToFirstTokenInSecond)
        .put("tokensEntrada", i.lastPrefillTokenCount)
        .put("tokensSaida", i.lastDecodeTokenCount)
        .put("leitura", i.lastPrefillTokensPerSecond)
        .put("geracao", i.lastDecodeTokensPerSecond)

    /**
     * Carrega um .litertlm. Tenta a GPU e cai para a CPU se a GPU não iniciar.
     * Com MTP ligado ou automático, se o drafter não iniciar tenta de novo sem ele.
     */
    @OptIn(ExperimentalApi::class)
    @PluginMethod
    fun litertCarregar(call: PluginCall) {
        val caminho = call.getString("caminho")?.removePrefix("file://") ?: return call.reject("caminho vazio")
        val querGpu = call.getBoolean("gpu", true) ?: true
        val tokens = call.getInt("contexto", 8192) ?: 8192
        val mtp = call.getString("mtp") ?: "auto"
        val querVisao = call.getBoolean("visao", false) ?: false
        val querAudio = call.getBoolean("audio", false) ?: false
        // alguns modelos (LFM2.5-VL) só aceitam o codificador de imagem no processador
        val visaoCpu = call.getBoolean("visaoCpu", false) ?: false
        // Gemma 4: quantos tokens cada imagem pode usar (70, 140, 280, 560 ou 1120); mais = enxerga mais detalhe
        val detalhe = call.getInt("detalheImagem", 0)?.takeIf { it in listOf(70, 140, 280, 560, 1120) }
        val chave = "$caminho|$querGpu|$tokens|$mtp|$querVisao|$detalhe|$querAudio|$visaoCpu"
        escopo.launch {
            if (motor != null && chave == chaveCarregada) {
                call.resolve(JSObject().put("backend", backendAtual).put("mtp", mtpAtual).put("visao", visaoAtual).put("audio", audioAtual))
                return@launch
            }
            liberarMotor()
            // mede leitura/geração de verdade em cada resposta (getBenchmarkInfo)
            try { ExperimentalFlags.enableBenchmark = true } catch (_: Throwable) {}
            // (backend, mtp, visão): sem conseguir com tudo, tenta tirando o MTP e depois a visão
            data class Tentativa(val b: String, val m: String, val v: Boolean, val d: Int?, val a: Boolean)
            val tentativas = mutableListOf<Tentativa>()
            for (b in if (querGpu) listOf("gpu", "cpu") else listOf("cpu")) {
                tentativas.add(Tentativa(b, mtp, querVisao, detalhe, querAudio))
                if (mtp != "desligado") tentativas.add(Tentativa(b, "desligado", querVisao, detalhe, querAudio))
                // o detalhe das imagens pode passar do que o modelo aceita (ex.: 1120 > 280 no E2B): tenta sem ele antes de largar o áudio
                if (querAudio && querVisao && detalhe != null) tentativas.add(Tentativa(b, "desligado", true, null, true))
                if (querAudio) tentativas.add(Tentativa(b, "desligado", querVisao, detalhe, false))
                if (querVisao && detalhe != null) tentativas.add(Tentativa(b, "desligado", true, null, false))
                if (querVisao) tentativas.add(Tentativa(b, "desligado", false, null, false))
            }
            var erroAudio: String? = null
            var erro: Throwable? = null
            var erroMtp: String? = null
            var erroVisao: String? = null
            for ((b, m, v, d, a) in tentativas) {
                var e: Engine? = null
                try {
                    try { ExperimentalFlags.visualTokenBudget = if (v) d else null } catch (_: Throwable) {}
                    e = Engine(
                        EngineConfig(
                            modelPath = caminho,
                            backend = if (b == "gpu") Backend.GPU() else Backend.CPU(),
                            maxNumTokens = tokens,
                            cacheDir = context.cacheDir.path,
                            speculativeDecodingConfig = SpeculativeDecodingConfig(mode = modoMtp(m)),
                            visionBackend = if (v) (if (b == "gpu" && !visaoCpu) Backend.GPU() else Backend.CPU()) else null,
                            maxNumImages = if (v) 4 else null,
                            // o áudio roda no processador (como no exemplo oficial do LiteRT-LM)
                            audioBackend = if (a) Backend.CPU() else null,
                        ),
                    )
                    e.initialize()
                    motor = e
                    chaveCarregada = chave
                    backendAtual = b
                    mtpAtual = m
                    visaoAtual = v
                    audioAtual = a
                    call.resolve(
                        JSObject().put("backend", b).put("mtp", m).put("visao", v).put("detalheImagem", d ?: 0).put("audio", a).put("erroAudio", erroAudio)
                            .put("erroGpu", if (b == "cpu") erro?.message else null).put("erroMtp", erroMtp).put("erroVisao", erroVisao),
                    )
                    return@launch
                } catch (t: Throwable) {
                    if (a) erroAudio = t.message ?: t.toString()
                    if (v) erroVisao = t.message ?: t.toString()
                    if (m != "desligado") erroMtp = t.message ?: t.toString()
                    erro = t
                    try { e?.close() } catch (_: Throwable) {}
                }
            }
            call.reject("Não foi possível carregar o modelo: ${erro?.message}")
        }
    }

    /**
     * Teste de velocidade do LiteRT-LM (o mesmo do Google AI Edge Gallery): libera o modelo do chat,
     * roda N vezes e devolve cada rodada. Resolve com { rodadas: [...], backend }.
     */
    @OptIn(ExperimentalApi::class)
    @PluginMethod
    fun litertBenchmark(call: PluginCall) {
        val caminho = call.getString("caminho")?.removePrefix("file://") ?: return call.reject("caminho vazio")
        val gpu = call.getBoolean("gpu", true) ?: true
        val mtp = call.getString("mtp") ?: "desligado"
        val entrada = call.getInt("entrada", 256) ?: 256
        val saida = call.getInt("saida", 256) ?: 256
        val vezes = (call.getInt("rodadas", 3) ?: 3).coerceIn(1, 5)
        escopo.launch {
            liberarMotor()
            val lista = org.json.JSONArray()
            try {
                repeat(vezes) { i ->
                    val info = benchmark(
                        modelPath = caminho,
                        backend = if (gpu) Backend.GPU() else Backend.CPU(),
                        prefillTokens = entrada,
                        decodeTokens = saida,
                        cacheDir = context.cacheDir.path,
                        speculativeDecodingConfig = SpeculativeDecodingConfig(mode = modoMtp(mtp)),
                    )
                    lista.put(infoParaJs(info))
                    notifyListeners("benchProgresso", JSObject().put("feitas", i + 1).put("total", vezes))
                }
                call.resolve(JSObject().put("rodadas", lista).put("backend", if (gpu) "gpu" else "cpu").put("mtp", mtp))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /**
     * Gera uma resposta. Manda o texto acumulado no evento "litertToken" ({ id, texto }) e
     * resolve com { texto, parado } no fim.
     */
    @OptIn(ExperimentalApi::class)
    @PluginMethod
    fun litertGerar(call: PluginCall) {
        val m = motor ?: return call.reject("Nenhum modelo LiteRT carregado.")
        val id = call.getString("id") ?: ""
        val sistema = call.getString("sistema")?.takeIf { it.isNotBlank() } ?: "Você é um assistente útil."
        val mensagem = call.getString("mensagem") ?: ""
        val temperatura = call.getDouble("temperatura") ?: 0.6
        val maxTokens = call.getInt("maxTokens", 1024) ?: 1024
        val topK = (call.getInt("topK", 64) ?: 64).coerceAtLeast(1)
        val topP = (call.getDouble("topP") ?: 0.95).coerceIn(0.0, 1.0)
        val semente = call.getInt("semente", 0) ?: 0
        val repeticao = call.getDouble("repeticao")
        val pensar = call.getBoolean("pensar", false) ?: false
        val historico = call.getArray("historico")
        val imagens = call.getArray("imagens")?.let { a -> (0 until a.length()).map { a.getString(it).removePrefix("file://") } } ?: emptyList()
        if (imagens.isNotEmpty() && !visaoAtual) return call.reject("O modelo foi carregado sem a parte de visão. Recarregue com imagens ligadas.")
        val audios = call.getArray("audios")?.let { a -> (0 until a.length()).map { a.getString(it).removePrefix("file://") } } ?: emptyList()
        if (audios.isNotEmpty() && !audioAtual) return call.reject("O modelo foi carregado sem a parte de áudio.")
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
                samplerConfig = SamplerConfig(topK = topK, topP = topP, temperature = temperatura.coerceAtLeast(0.0), seed = semente),
                maxOutputToken = maxTokens,
                thinkingConfig = ThinkingConfig(enableThinking = pensar),
            )
            val conversa = m.createConversation(config)
            val texto = StringBuilder()
            val pensamento = StringBuilder()
            try {
                val penalidade = repeticao?.takeIf { it > 0 && it != 1.0 }?.let { RepetitionPenaltyConfig(repetitionPenalty = it.toFloat()) }
                val conteudo = if (imagens.isEmpty() && audios.isEmpty()) Contents.of(mensagem)
                else Contents.of(imagens.map { Content.ImageFile(it) } + audios.map { Content.AudioFile(it) } + Content.Text(mensagem))
                conversa.sendMessageAsync(conteudo, repetitionPenaltyConfig = penalidade).collect { pedaco ->
                    texto.append(pedaco.toString())
                    pedaco.channels.values.forEach { pensamento.append(it) }
                    notifyListeners("litertToken", JSObject().put("id", id).put("texto", texto.toString()).put("pensamento", pensamento.toString()))
                }
                val r = JSObject().put("texto", texto.toString()).put("pensamento", pensamento.toString()).put("parado", false)
                try { r.put("medida", infoParaJs(conversa.getBenchmarkInfo())) } catch (_: Throwable) {}
                call.resolve(r)
            } catch (c: CancellationException) {
                call.resolve(JSObject().put("texto", texto.toString()).put("pensamento", pensamento.toString()).put("parado", true))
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
        mtpAtual = ""
        visaoAtual = false
        audioAtual = false
    }

    override fun handleOnDestroy() {
        pararFala()
        voz?.liberar()
        embed?.liberar()
        clip?.liberar()
        liberarMotor()
        super.handleOnDestroy()
    }
}
