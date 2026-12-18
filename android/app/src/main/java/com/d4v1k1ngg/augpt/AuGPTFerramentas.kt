package com.d4v1k1ngg.augpt

import android.app.ActivityManager
import android.app.NotificationManager
import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.TranslatorOptions
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Fase 3 — o AuGPT como ferramenta do Android:
 *  - controle do celular: lanterna, volume, brilho, modo de som, painéis de Wi‑Fi/Bluetooth/…, estado (bateria, espaço, memória);
 *  - scanner de documentos (ML Kit: bordas, perspectiva, PDF) + leitura do texto (OCR);
 *  - tradutor offline (ML Kit Translation + identificação do idioma);
 *  - resumo de notificações (NotificationListenerService, só com permissão do usuário; tudo fica no aparelho).
 */
@CapacitorPlugin(name = "AuGPTFerramentas")
class AuGPTFerramentas : Plugin() {

    private val escopo = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var scanner: ActivityResultLauncher<IntentSenderRequest>? = null
    private var chamadaScanner: PluginCall? = null

    override fun load() {
        scanner = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
            val call = chamadaScanner ?: return@registerForActivityResult
            chamadaScanner = null
            val res = GmsDocumentScanningResult.fromActivityResultIntent(r.data)
            if (r.resultCode != android.app.Activity.RESULT_OK || res == null) return@registerForActivityResult call.reject("cancelado")
            escopo.launch { processarDigitalizacao(call, res) }
        }
    }

    /* ------------------------------ controle do celular ------------------------------ */

    private val audio get() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var lanternaLigada = false

    @PluginMethod
    fun controlar(call: PluginCall) {
        val tipo = call.getString("tipo") ?: return call.reject("sem tipo")
        try {
            when (tipo) {
                "lanterna" -> {
                    val cm = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
                    val id = cm.cameraIdList.firstOrNull { cm.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }
                        ?: return call.reject("Este celular não tem lanterna.")
                    val ligar = call.getBoolean("ligar") ?: !lanternaLigada
                    cm.setTorchMode(id, ligar)
                    lanternaLigada = ligar
                    call.resolve(JSObject().put("ok", true).put("ligada", ligar))
                }
                "volume" -> {
                    val stream = when (call.getString("canal")) {
                        "toque" -> AudioManager.STREAM_RING
                        "alarme" -> AudioManager.STREAM_ALARM
                        "notificacao" -> AudioManager.STREAM_NOTIFICATION
                        "chamada" -> AudioManager.STREAM_VOICE_CALL
                        else -> AudioManager.STREAM_MUSIC
                    }
                    val max = audio.getStreamMaxVolume(stream)
                    when (val nivel = call.getString("nivel") ?: "") {
                        "mais" -> audio.adjustStreamVolume(stream, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI)
                        "menos" -> audio.adjustStreamVolume(stream, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI)
                        "mudo" -> audio.adjustStreamVolume(stream, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI)
                        "som" -> audio.adjustStreamVolume(stream, AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI)
                        else -> {
                            val pct = nivel.filter { it.isDigit() }.toIntOrNull()?.coerceIn(0, 100) ?: 50
                            audio.setStreamVolume(stream, Math.round(pct / 100f * max), AudioManager.FLAG_SHOW_UI)
                        }
                    }
                    call.resolve(JSObject().put("ok", true).put("nivel", Math.round(audio.getStreamVolume(stream) * 100f / max)))
                }
                "brilho" -> {
                    if (!Settings.System.canWrite(context)) return call.resolve(JSObject().put("ok", false).put("permissao", "brilho"))
                    val r = context.contentResolver
                    val nivel = call.getString("nivel") ?: ""
                    if (nivel == "auto") {
                        Settings.System.putInt(r, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC)
                        return call.resolve(JSObject().put("ok", true).put("auto", true))
                    }
                    Settings.System.putInt(r, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
                    val atual = Settings.System.getInt(r, Settings.System.SCREEN_BRIGHTNESS, 128)
                    val novo = when (nivel) {
                        "mais" -> atual + 50
                        "menos" -> atual - 50
                        else -> Math.round((nivel.filter { it.isDigit() }.toIntOrNull()?.coerceIn(0, 100) ?: 50) / 100f * 255)
                    }.coerceIn(1, 255)
                    Settings.System.putInt(r, Settings.System.SCREEN_BRIGHTNESS, novo)
                    call.resolve(JSObject().put("ok", true).put("nivel", Math.round(novo * 100f / 255)))
                }
                "som" -> {
                    val modo = when (call.getString("modo")) {
                        "silencioso" -> AudioManager.RINGER_MODE_SILENT
                        "vibrar" -> AudioManager.RINGER_MODE_VIBRATE
                        else -> AudioManager.RINGER_MODE_NORMAL
                    }
                    try {
                        audio.ringerMode = modo
                        call.resolve(JSObject().put("ok", true))
                    } catch (_: SecurityException) {
                        call.resolve(JSObject().put("ok", false).put("permissao", "naoPerturbe"))
                    }
                }
                "painel" -> {
                    val i = when (call.getString("qual")) {
                        "wifi" -> Intent(if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_WIFI else Settings.ACTION_WIFI_SETTINGS)
                        "internet", "dados" -> Intent(if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_INTERNET_CONNECTIVITY else Settings.ACTION_WIRELESS_SETTINGS)
                        "nfc" -> Intent(if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_NFC else Settings.ACTION_NFC_SETTINGS)
                        "volume" -> Intent(if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_VOLUME else Settings.ACTION_SOUND_SETTINGS)
                        "bluetooth" -> Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
                        "localizacao" -> Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
                        "modo_aviao" -> Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS)
                        "nao_perturbe" -> Intent("android.settings.ZEN_MODE_SETTINGS")
                        "bateria", "economia" -> Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS)
                        "tela" -> Intent(Settings.ACTION_DISPLAY_SETTINGS)
                        "som" -> Intent(Settings.ACTION_SOUND_SETTINGS)
                        "armazenamento" -> Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS)
                        "hotspot" -> Intent("android.settings.TETHER_SETTINGS")
                        else -> Intent(Settings.ACTION_SETTINGS)
                    }
                    abrir(i)
                    call.resolve(JSObject().put("ok", true))
                }
                else -> call.reject("controle desconhecido: $tipo")
            }
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    private fun abrir(i: Intent) {
        try {
            activity.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Throwable) {
            activity.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    /** Abre a tela do Android onde o usuário libera uma permissão especial. */
    @PluginMethod
    fun abrirPermissao(call: PluginCall) {
        val pkg = Uri.parse("package:${context.packageName}")
        val i = when (call.getString("qual")) {
            "brilho" -> Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, pkg)
            "naoPerturbe" -> Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
            "notificacoes" -> if (Build.VERSION.SDK_INT >= 30)
                Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(context, LeitorNotificacoes::class.java).flattenToString())
            else Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")
            else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
        }
        try { abrir(i) } catch (_: Throwable) { abrir(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")) }
        call.resolve()
    }

    /** Bateria, espaço, memória e o que está ligado. */
    @PluginMethod
    fun estado(call: PluginCall) {
        val bat = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val nivel = bat?.let { it.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) * 100 / it.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1) } ?: -1
        val status = bat?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val carregando = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        val temp = (bat?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0) / 10.0
        val bm = context.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val falta = if (Build.VERSION.SDK_INT >= 28 && carregando) bm.computeChargeTimeRemaining() else -1L
        val st = StatFs(Environment.getDataDirectory().path)
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mem = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        val pm = context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
        call.resolve(
            JSObject()
                .put("bateria", nivel).put("carregando", carregando).put("temperatura", temp).put("cargaFaltaMs", falta)
                .put("economia", pm.isPowerSaveMode)
                .put("espacoLivre", st.availableBytes).put("espacoTotal", st.totalBytes)
                .put("ramLivre", mem.availMem).put("ramTotal", mem.totalMem)
                .put("volumeMidia", Math.round(audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)))
                .put("modoSom", when (audio.ringerMode) { AudioManager.RINGER_MODE_SILENT -> "silencioso"; AudioManager.RINGER_MODE_VIBRATE -> "vibrar"; else -> "normal" })
                .put("lanterna", lanternaLigada),
        )
    }

    /* ------------------------------ scanner de documentos ------------------------------ */

    @PluginMethod
    fun digitalizar(call: PluginCall) {
        val opc = GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(true)
            .setPageLimit(call.getInt("paginas", 20) ?: 20)
            .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG, GmsDocumentScannerOptions.RESULT_FORMAT_PDF)
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .build()
        GmsDocumentScanning.getClient(opc).getStartScanIntent(activity)
            .addOnSuccessListener { sender ->
                chamadaScanner = call
                scanner?.launch(IntentSenderRequest.Builder(sender).build()) ?: call.reject("scanner indisponível")
            }
            .addOnFailureListener { e -> call.reject(e.message ?: "O scanner do Google não está disponível neste celular.") }
    }

    private fun processarDigitalizacao(call: PluginCall, res: GmsDocumentScanningResult) {
        try {
            val pasta = File(context.cacheDir, "digitalizado").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
            val carimbo = SimpleDateFormat("yyyy-MM-dd HH-mm", Locale("pt", "BR")).format(Date())
            val nome = "Documento $carimbo"
            var pdf = ""
            res.pdf?.let { p ->
                val f = File(pasta, "$nome.pdf")
                context.contentResolver.openInputStream(p.uri)?.use { inp -> f.outputStream().use { inp.copyTo(it) } }
                pdf = f.absolutePath
            }
            val leitor = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
            val textos = mutableListOf<String>()
            val imagens = JSArray()
            res.pages?.forEachIndexed { i, pg ->
                val img = File(pasta, "pagina-${i + 1}.jpg")
                context.contentResolver.openInputStream(pg.imageUri)?.use { inp -> img.outputStream().use { inp.copyTo(it) } }
                imagens.put(img.absolutePath)
                val t = try { Tasks.await(leitor.process(InputImage.fromFilePath(context, Uri.fromFile(img)))).text } catch (_: Throwable) { "" }
                textos.add(if ((res.pages?.size ?: 1) > 1) "--- Página ${i + 1} ---\n$t" else t)
            }
            leitor.close()
            val texto = textos.joinToString("\n\n").trim()
            val txt = File(pasta, "$nome.txt").apply { writeText(texto) }
            call.resolve(
                JSObject().put("pdf", pdf).put("txt", txt.absolutePath).put("nome", nome)
                    .put("texto", texto).put("paginas", res.pages?.size ?: 0).put("imagens", imagens),
            )
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    /** Copia um arquivo para Downloads (o usuário acha no app Arquivos). */
    @PluginMethod
    fun salvarEmDownloads(call: PluginCall) {
        val caminho = call.getString("caminho") ?: return call.reject("sem caminho")
        val f = File(caminho)
        val nome = call.getString("nome") ?: f.name
        val mime = call.getString("mime") ?: "application/pdf"
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, nome)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/AuGPT")
                }
                val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: return call.reject("não consegui criar o arquivo")
                context.contentResolver.openOutputStream(uri)?.use { out -> f.inputStream().use { it.copyTo(out) } }
            } else {
                val dest = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "AuGPT/$nome").apply { parentFile?.mkdirs() }
                f.copyTo(dest, overwrite = true)
            }
            call.resolve(JSObject().put("ok", true).put("onde", "Downloads/AuGPT/$nome"))
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    /** Compartilha um arquivo que já existe (ex.: o PDF digitalizado). */
    @PluginMethod
    fun compartilharCaminho(call: PluginCall) {
        val f = File(call.getString("caminho") ?: return call.reject("sem caminho"))
        try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", f)
            val i = Intent(Intent.ACTION_SEND).setType(call.getString("mime") ?: "application/pdf").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.startActivity(Intent.createChooser(i, f.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
            call.resolve()
        } catch (t: Throwable) {
            call.reject(t.message ?: t.toString())
        }
    }

    /* ------------------------------ tradutor offline ------------------------------ */

    /** { texto, para, de? } → { texto, de, para }. Baixa o idioma na primeira vez (~30 MB cada). */
    @PluginMethod
    fun traduzir(call: PluginCall) {
        val texto = call.getString("texto") ?: return call.reject("sem texto")
        val para = TranslateLanguage.fromLanguageTag(call.getString("para") ?: "pt") ?: return call.reject("idioma de destino não suportado")
        escopo.launch {
            try {
                var de = call.getString("de")?.takeIf { it.isNotBlank() && it != "auto" }
                if (de == null) {
                    val id = LanguageIdentification.getClient()
                    de = Tasks.await(id.identifyLanguage(texto.take(1000)))
                    id.close()
                    if (de == "und") de = "en"
                }
                val origem = TranslateLanguage.fromLanguageTag(de!!) ?: return@launch call.reject("Não sei traduzir do idioma “$de” offline.")
                if (origem == para) return@launch call.resolve(JSObject().put("texto", texto).put("de", origem).put("para", para).put("igual", true))
                val tr = Translation.getClient(TranslatorOptions.Builder().setSourceLanguage(origem).setTargetLanguage(para).build())
                notifyListeners("traducaoEstado", JSObject().put("texto", "Preparando o idioma (na primeira vez baixa ~30 MB)…"))
                Tasks.await(tr.downloadModelIfNeeded(DownloadConditions.Builder().build()))
                notifyListeners("traducaoEstado", JSObject().put("texto", "Traduzindo…"))
                // parágrafo por parágrafo: mantém a formatação e não perde o fim de textos longos
                val saida = texto.split("\n").joinToString("\n") { p -> if (p.isBlank()) p else Tasks.await(tr.translate(p)) }
                tr.close()
                call.resolve(JSObject().put("texto", saida).put("de", origem).put("para", para))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    @PluginMethod
    fun idiomasBaixados(call: PluginCall) {
        RemoteModelManager.getInstance().getDownloadedModels(TranslateRemoteModel::class.java)
            .addOnSuccessListener { ms -> call.resolve(JSObject().put("idiomas", JSArray(ms.map { it.language }))) }
            .addOnFailureListener { e -> call.reject(e.message ?: "erro") }
    }

    @PluginMethod
    fun apagarIdioma(call: PluginCall) {
        val l = call.getString("idioma") ?: return call.reject("sem idioma")
        RemoteModelManager.getInstance().deleteDownloadedModel(TranslateRemoteModel.Builder(l).build())
            .addOnSuccessListener { call.resolve() }
            .addOnFailureListener { e -> call.reject(e.message ?: "erro") }
    }

    /* ------------------------------ notificações ------------------------------ */

    @PluginMethod
    fun notifEstado(call: PluginCall) {
        val ok = NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
        call.resolve(JSObject().put("permitido", ok).put("ignorados", JSArray(LeitorNotificacoes.ignorados(context).toList())))
    }

    @PluginMethod
    fun notifLista(call: PluginCall) {
        val desde = call.data.optLong("desde", System.currentTimeMillis() - 24 * 3600 * 1000L)
        val itens = LeitorNotificacoes.lista(context).filter { it.optLong("em") >= desde }
        call.resolve(JSObject().put("itens", JSArray(itens.map { JSObject(it.toString()) })))
    }

    @PluginMethod
    fun notifLimpar(call: PluginCall) {
        LeitorNotificacoes.limpar(context)
        call.resolve()
    }

    @PluginMethod
    fun notifIgnorar(call: PluginCall) {
        LeitorNotificacoes.ignorar(context, call.getString("pacote") ?: "", call.getBoolean("ignorar") ?: true)
        call.resolve()
    }
}

/**
 * Guarda as notificações que chegam (só texto: app, título, mensagem, hora) para o AuGPT resumir.
 * Só funciona depois que o usuário libera "Acesso às notificações" para o AuGPT. Nada sai do celular.
 */
class LeitorNotificacoes : NotificationListenerService() {

    override fun onListenerConnected() {
        try { activeNotifications?.forEach { guardar(it) } } catch (_: Throwable) {}
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        guardar(sbn)
    }

    private fun guardar(sbn: StatusBarNotification) {
        try {
            if (sbn.packageName == packageName || sbn.isOngoing) return
            val n = sbn.notification
            if (n.flags and android.app.Notification.FLAG_GROUP_SUMMARY != 0) return
            if (n.category in setOf(NotificationCompat.CATEGORY_PROGRESS, NotificationCompat.CATEGORY_SERVICE, NotificationCompat.CATEGORY_TRANSPORT, NotificationCompat.CATEGORY_SYSTEM)) return
            if (sbn.packageName in ignorados(this)) return
            val ex = n.extras
            val titulo = ex.getCharSequence(android.app.Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""
            // conversas (WhatsApp, Telegram…): as últimas mensagens com quem mandou
            val msgs = try {
                NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n)?.messages?.takeLast(5)
                    ?.joinToString("\n") { m -> "${m.person?.name ?: ""}${if (m.person?.name != null) ": " else ""}${m.text}" }
            } catch (_: Throwable) { null }
            val texto = (msgs ?: ex.getCharSequence(android.app.Notification.EXTRA_BIG_TEXT)?.toString() ?: ex.getCharSequence(android.app.Notification.EXTRA_TEXT)?.toString() ?: "").trim()
            if (titulo.isEmpty() && texto.isEmpty()) return
            val app = try { packageManager.getApplicationLabel(packageManager.getApplicationInfo(sbn.packageName, 0)).toString() } catch (_: Throwable) { sbn.packageName }
            val item = JSONObject().put("app", app).put("pacote", sbn.packageName).put("titulo", titulo.take(200)).put("texto", texto.take(1200)).put("em", sbn.postTime).put("chave", sbn.key)
            adicionar(this, item)
        } catch (_: Throwable) {}
    }

    companion object {
        private const val ARQUIVO = "notificacoes.json"
        private const val MAX = 400
        private val trava = Any()

        private fun arquivo(ctx: Context) = File(ctx.filesDir, ARQUIVO)

        fun lista(ctx: Context): List<JSONObject> = synchronized(trava) {
            val a = try { JSONArray(arquivo(ctx).readText()) } catch (_: Throwable) { JSONArray() }
            List(a.length()) { a.getJSONObject(it) }
        }

        private fun adicionar(ctx: Context, item: JSONObject) = synchronized(trava) {
            val limite = System.currentTimeMillis() - 48 * 3600 * 1000L
            val atual = lista(ctx).filter { it.optLong("em") >= limite }.toMutableList()
            // a mesma notificação atualizada (ex.: mais mensagens na conversa) substitui a anterior
            atual.removeAll { it.optString("chave") == item.optString("chave") }
            atual.add(item)
            val fica = atual.takeLast(MAX)
            arquivo(ctx).writeText(JSONArray(fica).toString())
        }

        fun limpar(ctx: Context) = synchronized(trava) { arquivo(ctx).delete() }

        fun ignorados(ctx: Context): Set<String> = ctx.getSharedPreferences("notificacoes", Context.MODE_PRIVATE).getStringSet("ignorados", emptySet()) ?: emptySet()

        fun ignorar(ctx: Context, pacote: String, sim: Boolean) {
            val p = ctx.getSharedPreferences("notificacoes", Context.MODE_PRIVATE)
            val s = (p.getStringSet("ignorados", emptySet()) ?: emptySet()).toMutableSet()
            if (sim) s.add(pacote) else s.remove(pacote)
            p.edit().putStringSet("ignorados", s).apply()
            if (sim) synchronized(trava) { arquivo(ctx).writeText(JSONArray(lista(ctx).filter { it.optString("pacote") != pacote }).toString()) }
        }
    }
}
