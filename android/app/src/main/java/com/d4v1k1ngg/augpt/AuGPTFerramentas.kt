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
@CapacitorPlugin(
    name = "AuGPTFerramentas",
    permissions = [
        com.getcapacitor.annotation.Permission(alias = "fotos", strings = [android.Manifest.permission.READ_MEDIA_IMAGES]),
        com.getcapacitor.annotation.Permission(alias = "fotosAntigo", strings = [android.Manifest.permission.READ_EXTERNAL_STORAGE]),
    ],
)
class AuGPTFerramentas : Plugin() {

    private val escopo = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var scanner: ActivityResultLauncher<IntentSenderRequest>? = null
    private var chamadaScanner: PluginCall? = null

    private var seletorVideo: ActivityResultLauncher<androidx.activity.result.PickVisualMediaRequest>? = null
    private var chamadaVideo: PluginCall? = null

    private var seletorManga: ActivityResultLauncher<Array<String>>? = null
    private var chamadaManga: PluginCall? = null
    private var pedidoCaptura: ActivityResultLauncher<Intent>? = null
    private var seletorMomento: ActivityResultLauncher<androidx.activity.result.PickVisualMediaRequest>? = null
    private var chamadaMomento: PluginCall? = null
    private var chamadaBolha: PluginCall? = null

    override fun load() {
        seletorMomento = activity.registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            val call = chamadaMomento ?: return@registerForActivityResult
            chamadaMomento = null
            if (uri == null) return@registerForActivityResult call.reject("cancelado")
            escopo.launch {
                try { call.resolve(Momentos.importar(context, uri, nomeArquivo(uri))) } catch (t: Throwable) { call.reject(t.message ?: t.toString()) }
            }
        }
        pedidoCaptura = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            val call = chamadaBolha ?: return@registerForActivityResult
            chamadaBolha = null
            if (r.resultCode != android.app.Activity.RESULT_OK || r.data == null) return@registerForActivityResult call.reject("A captura da tela não foi permitida.")
            val i = Intent(context, ServicoBolhaManga::class.java).putExtra("codigo", r.resultCode).putExtra("dados", r.data)
            androidx.core.content.ContextCompat.startForegroundService(context, i)
            call.resolve(JSObject().put("ativo", true))
        }
        seletorManga = activity.registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            val call = chamadaManga ?: return@registerForActivityResult
            chamadaManga = null
            if (uris.isNullOrEmpty()) return@registerForActivityResult call.reject("cancelado")
            escopo.launch {
                try {
                    val fontes = uris.map { u -> nomeArquivo(u) to { context.contentResolver.openInputStream(u) } }
                    call.resolve(Manga.importar(context, fontes) { t -> notifyListeners("mangaEstado", JSObject().put("texto", t)) })
                } catch (t: Throwable) {
                    call.reject(t.message ?: t.toString())
                }
            }
        }
        seletorVideo = activity.registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            val call = chamadaVideo ?: return@registerForActivityResult
            chamadaVideo = null
            if (uri == null) return@registerForActivityResult call.reject("cancelado")
            escopo.launch { prepararVideo(call, uri) }
        }
        scanner = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
            val call = chamadaScanner ?: return@registerForActivityResult
            chamadaScanner = null
            val res = GmsDocumentScanningResult.fromActivityResultIntent(r.data)
            if (r.resultCode != android.app.Activity.RESULT_OK || res == null) return@registerForActivityResult call.reject("cancelado")
            escopo.launch { processarDigitalizacao(call, res) }
        }
    }

    /* ------------------------------ mangá ------------------------------ */

    private fun nomeArquivo(u: Uri): String = try {
        context.contentResolver.query(u, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    } catch (_: Throwable) { null } ?: (u.lastPathSegment ?: "pagina.jpg")

    /** Escolhe um capítulo: várias imagens, ou um CBZ/ZIP, ou um PDF. */
    @PluginMethod
    fun mangaEscolher(call: PluginCall) {
        chamadaManga = call
        seletorManga?.launch(arrayOf("image/*", "application/zip", "application/x-cbz", "application/vnd.comicbook+zip", "application/x-zip-compressed", "application/pdf", "application/octet-stream"))
            ?: call.reject("indisponível")
    }

    /** Importa arquivos que já estão no celular (vindos do compartilhamento). */
    @PluginMethod
    fun mangaImportar(call: PluginCall) {
        val caminhos = call.getArray("caminhos")?.let { a -> (0 until a.length()).map { a.getString(it).removePrefix("file://") } } ?: emptyList()
        if (caminhos.isEmpty()) return call.reject("sem arquivos")
        escopo.launch {
            try {
                val fontes = caminhos.map { c -> File(c).name to { File(c).inputStream() as java.io.InputStream? } }
                call.resolve(Manga.importar(context, fontes) { t -> notifyListeners("mangaEstado", JSObject().put("texto", t)) })
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /**
     * Bolha flutuante que traduz a tela de qualquer app. Precisa de "sobrepor a outros apps" e,
     * a cada vez que liga, da permissão de capturar a tela (o Android pergunta sempre).
     */
    @PluginMethod
    fun mangaBolha(call: PluginCall) {
        val ligar = call.getBoolean("ligar", true) ?: true
        if (!ligar) {
            context.startService(Intent(context, ServicoBolhaManga::class.java).setAction(ServicoBolhaManga.ACAO_PARAR))
            return call.resolve(JSObject().put("ativo", false))
        }
        call.getString("idioma")?.let { ServicoBolhaManga.prefs(context).edit().putString("idioma", it).apply() }
        if (ServicoBolhaManga.ativo) return call.resolve(JSObject().put("ativo", true))
        if (!android.provider.Settings.canDrawOverlays(context)) {
            val i = Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(i)
            return call.reject("sobreposicao")
        }
        val mpm = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as android.media.projection.MediaProjectionManager
        chamadaBolha = call
        pedidoCaptura?.launch(mpm.createScreenCaptureIntent()) ?: call.reject("indisponível")
    }

    @PluginMethod
    fun mangaBolhaEstado(call: PluginCall) {
        call.resolve(JSObject().put("ativo", ServicoBolhaManga.ativo).put("sobreposicao", android.provider.Settings.canDrawOverlays(context))
            .put("idioma", ServicoBolhaManga.prefs(context).getString("idioma", "en")))
    }

    /** Lê o texto de uma página com a posição de cada bloco. idioma: en (latino), ja, ko, zh. */
    @PluginMethod
    fun mangaLer(call: PluginCall) {
        val caminho = call.getString("caminho")?.removePrefix("file://") ?: return call.reject("sem caminho")
        val idioma = call.getString("idioma") ?: "en"
        escopo.launch {
            try { call.resolve(Manga.ler(caminho, idioma)) } catch (t: Throwable) { call.reject(t.message ?: t.toString()) }
        }
    }

    /** Guarda a tradução de uma página (JSON ao lado da imagem). */
    @PluginMethod
    fun mangaSalvar(call: PluginCall) {
        val caminho = call.getString("caminho")?.removePrefix("file://") ?: return call.reject("sem caminho")
        val texto = call.getString("texto") ?: ""
        escopo.launch {
            try {
                val f = File(caminho)
                if (!f.canonicalPath.startsWith(File(context.filesDir, "manga").canonicalPath)) return@launch call.reject("fora da pasta do mangá")
                f.writeText(texto)
                call.resolve()
            } catch (t: Throwable) { call.reject(t.message ?: t.toString()) }
        }
    }

    @PluginMethod
    fun mangaApagar(call: PluginCall) {
        val id = call.getString("id")?.takeIf { Regex("^m\\d+$").matches(it) } ?: return call.reject("id inválido")
        escopo.launch { Manga.pasta(context, id).deleteRecursively(); call.resolve() }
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

    /* ------------------------------ galeria por sentido (MobileCLIP) ------------------------------ */

    private val galeriaClip by lazy { Galeria(context) }
    private val galeriaEg2 by lazy { Galeria(context, "indice-eg2") }
    /** Com o EmbeddingGemma 2 baixado, a galeria usa ele (entende português e é bem melhor); senão o MobileCLIP. */
    private val galeria get() = if (Embed2.instalado(context)) galeriaEg2 else galeriaClip
    private var clipGaleria: Clip? = null
    private fun aliasFotos() = if (Build.VERSION.SDK_INT >= 33) "fotos" else "fotosAntigo"
    private fun temFotos() = getPermissionState(aliasFotos()) == com.getcapacitor.PermissionState.GRANTED ||
        (Build.VERSION.SDK_INT >= 34 && androidx.core.content.ContextCompat.checkSelfPermission(context, "android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == android.content.pm.PackageManager.PERMISSION_GRANTED)

    @PluginMethod
    fun galeriaEstado(call: PluginCall) {
        val g = galeria
        val total = if (temFotos()) try { g.fotosDoAparelho().size } catch (_: Throwable) { -1 } else -1
        call.resolve(JSObject().put("permitido", temFotos()).put("indexadas", g.quantidade).put("trabalhando", g.trabalhando)
            .put("motor", if (g === galeriaEg2) "eg2" else "clip").put("total", total))
    }

    @PluginMethod
    fun galeriaPermissao(call: PluginCall) {
        if (temFotos()) return galeriaEstado(call)
        requestPermissionForAlias(aliasFotos(), call, "retornoFotos")
    }

    @com.getcapacitor.annotation.PermissionCallback
    private fun retornoFotos(call: PluginCall) = galeriaEstado(call)

    private fun clipPronto(): Clip {
        val c = clipGaleria ?: Clip(File(context.getExternalFilesDir(null), "visao/mobileclip")).also { clipGaleria = it }
        c.carregar(4)
        return c
    }

    /** Indexa as fotos que faltam, em segundo plano. Eventos "galeriaProgresso" { feitas, total, fim }. */
    @PluginMethod
    fun galeriaIndexar(call: PluginCall) {
        if (!temFotos()) return call.reject("sem permissão para ver as fotos")
        if (galeria.trabalhando) return call.resolve(JSObject().put("jaRodando", true))
        call.resolve()
        escopo.launch {
            try {
                val g = galeria
                if (g === galeriaEg2) g.indexar({ b -> Embed2.imagem(context, b) }, 384) { f, t -> notifyListeners("galeriaProgresso", JSObject().put("feitas", f).put("total", t)) }
                else { val c = clipPronto(); g.indexar({ b -> c.vetorImagem(b) }, 256) { f, t -> notifyListeners("galeriaProgresso", JSObject().put("feitas", f).put("total", t)) } }
                notifyListeners("galeriaProgresso", JSObject().put("feitas", galeria.quantidade).put("fim", true))
            } catch (t: Throwable) {
                notifyListeners("galeriaProgresso", JSObject().put("erro", t.message ?: t.toString()).put("fim", true))
            }
        }
    }

    @PluginMethod
    fun galeriaParar(call: PluginCall) {
        galeria.cancelar = true
        call.resolve()
    }

    @PluginMethod
    fun galeriaApagar(call: PluginCall) {
        galeria.cancelar = true
        galeria.apagar()
        call.resolve()
    }

    /**
     * { texto, k } (EmbeddingGemma 2) ou { ids: [tokens do CLIP], k } ou { parecidaCom: id, k }
     * → { fotos: [{ id, data, nota, miniatura }] }
     */
    @PluginMethod
    fun galeriaBuscar(call: PluginCall) {
        val k = call.getInt("k", 24) ?: 24
        val texto = call.getString("texto")
        val parecida = call.data.optLong("parecidaCom", -1L)
        val a = call.getArray("ids")
        if (texto == null && a == null && parecida < 0) return call.reject("sem texto")
        escopo.launch {
            try {
                val g = galeria
                val lista = when {
                    parecida >= 0 -> g.parecidas(parecida, k)
                    g === galeriaEg2 -> g.buscar(Embed2.texto(context, texto ?: ""), k)
                    else -> g.buscar(clipPronto().vetorTexto(LongArray(a!!.length()) { a.getLong(it) }), k)
                }
                val r = JSArray()
                for ((id, data, nota) in lista) {
                    val mini = galeria.miniaturaEmArquivo(id) ?: continue
                    r.put(JSObject().put("id", id).put("data", data).put("nota", nota.toDouble()).put("miniatura", mini.absolutePath))
                }
                call.resolve(JSObject().put("fotos", r))
            } catch (t: Throwable) {
                call.reject(t.message ?: t.toString())
            }
        }
    }

    /* ------------------------------ YouTube (NewPipe Extractor) ------------------------------ */

    /** { url, comentarios } → dados do vídeo, legenda com horários e comentários mais curtidos. */
    @PluginMethod
    fun ytVideo(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("sem url")
        val n = call.getInt("comentarios", 15) ?: 15
        escopo.launch {
            try { call.resolve(YouTube.video(url, n)) } catch (t: Throwable) { call.reject(mensagemYt(t)) }
        }
    }

    @PluginMethod
    fun ytBuscar(call: PluginCall) {
        val q = call.getString("consulta") ?: return call.reject("sem consulta")
        val k = call.getInt("k", 5) ?: 5
        escopo.launch {
            try { call.resolve(JSObject().put("videos", YouTube.buscar(q, k))) } catch (t: Throwable) { call.reject(mensagemYt(t)) }
        }
    }

    /** Baixa só o áudio de um vídeo (para o Gemma ouvir quando não há legenda). Eventos "ytAudioProgresso". */
    @PluginMethod
    fun ytAudio(call: PluginCall) {
        val url = call.getString("audioUrl") ?: return call.reject("sem áudio")
        val ext = call.getString("ext") ?: "m4a"
        escopo.launch {
            try {
                val c = YouTube.baixarAudio(context, url, ext) { f, t -> notifyListeners("ytAudioProgresso", JSObject().put("bytes", f).put("total", t)) }
                call.resolve(JSObject().put("caminho", c))
            } catch (t: Throwable) { call.reject(mensagemYt(t)) }
        }
    }

    private fun mensagemYt(t: Throwable): String {
        val m = t.message ?: t.toString()
        return when {
            t is org.schabi.newpipe.extractor.exceptions.AgeRestrictedContentException -> "Vídeo com restrição de idade: o YouTube exige login."
            t is org.schabi.newpipe.extractor.exceptions.PrivateContentException -> "Esse vídeo é privado."
            t is org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException -> "O vídeo não está disponível ($m)."
            t is org.schabi.newpipe.extractor.exceptions.ReCaptchaException -> "O YouTube pediu verificação de robô. Tente daqui a pouco."
            else -> "Não consegui abrir no YouTube: $m"
        }
    }

    /* ------------------------------ momentos nos vídeos ------------------------------ */

    @PluginMethod
    fun momentosEscolher(call: PluginCall) {
        chamadaMomento = call
        seletorMomento?.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)) ?: call.reject("indisponível")
    }

    @PluginMethod
    fun momentosLista(call: PluginCall) { escopo.launch { call.resolve(JSObject().put("videos", Momentos.lista(context))) } }

    /** Indexa em segundo plano. Eventos "momentosProgresso" { id, feitas, total, fim, erro }. */
    @PluginMethod
    fun momentosIndexar(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("sem id")
        if (Momentos.trabalhando != null) return call.reject("Já estou lendo outro vídeo.")
        if (!Embed2.instalado(context)) return call.reject("Baixe o EmbeddingGemma 2 primeiro.")
        call.resolve()
        escopo.launch {
            try {
                Momentos.indexar(context, id) { f, t -> notifyListeners("momentosProgresso", JSObject().put("id", id).put("feitas", f).put("total", t)) }
                notifyListeners("momentosProgresso", JSObject().put("id", id).put("fim", true))
            } catch (t: Throwable) {
                notifyListeners("momentosProgresso", JSObject().put("id", id).put("fim", true).put("erro", if (Momentos.cancelar) "" else (t.message ?: t.toString())))
            }
        }
    }

    @PluginMethod
    fun momentosParar(call: PluginCall) { Momentos.cancelar = true; call.resolve() }

    @PluginMethod
    fun momentosBuscar(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("sem id")
        val texto = call.getString("texto") ?: return call.reject("sem texto")
        val k = call.getInt("k", 5) ?: 5
        escopo.launch {
            try { call.resolve(JSObject().put("momentos", Momentos.buscar(context, id, texto, k))) } catch (t: Throwable) { call.reject(t.message ?: t.toString()) }
        }
    }

    @PluginMethod
    fun momentosClipe(call: PluginCall) {
        val id = call.getString("id") ?: return call.reject("sem id")
        val ini = call.data.optLong("inicio", 0L)
        val fim = call.data.optLong("fim", 0L)
        escopo.launch {
            try { call.resolve(JSObject().put("onde", Momentos.salvarClipe(context, id, ini, fim))) } catch (t: Throwable) { call.reject(t.message ?: t.toString()) }
        }
    }

    @PluginMethod
    fun momentosApagar(call: PluginCall) {
        val id = call.getString("id")?.takeIf { Regex("^v\\d+$").matches(it) } ?: return call.reject("id inválido")
        escopo.launch { Momentos.pasta(context, id).deleteRecursively(); call.resolve() }
    }

    /* ------------------------------ EmbeddingGemma 2 ------------------------------ */

    @PluginMethod
    fun emb2Estado(call: PluginCall) {
        call.resolve(JSObject().put("instalado", Embed2.instalado(context)).put("carregado", Embed2.carregado).put("processador", Embed2.noProcessador)
            .put("url", Embed2.URL).put("arquivo", Embed2.ARQUIVO).put("pasta", Embed2.PASTA))
    }

    /** { textos: [...] } → { vetores: [[768 números], ...] } */
    @PluginMethod
    fun emb2Textos(call: PluginCall) {
        val a = call.getArray("textos") ?: return call.reject("sem textos")
        escopo.launch {
            try {
                val r = JSArray()
                for (i in 0 until a.length()) r.put(JSArray(Embed2.texto(context, a.getString(i)).map { it.toDouble() }))
                call.resolve(JSObject().put("vetores", r))
            } catch (t: Throwable) { call.reject(t.message ?: t.toString()) }
        }
    }

    @PluginMethod
    fun emb2Liberar(call: PluginCall) { escopo.launch { Embed2.liberar(); call.resolve() } }

    @PluginMethod
    fun emb2Apagar(call: PluginCall) {
        escopo.launch {
            Embed2.liberar()
            Embed2.arquivo(context).delete()
            call.resolve()
        }
    }

    /** Abre a foto no app de galeria do celular. */
    @PluginMethod
    fun galeriaAbrir(call: PluginCall) {
        val id = call.data.optLong("id", -1)
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(galeria.uri(id), "image/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
            call.resolve()
        } catch (t: Throwable) {
            call.reject(t.message ?: "não abriu")
        }
    }

    /** Copia a foto para anexar no chat. */
    @PluginMethod
    fun galeriaCopiar(call: PluginCall) {
        val id = call.data.optLong("id", -1)
        escopo.launch {
            val f = galeria.copiaParaAnexo(id)
            if (f == null) call.reject("não consegui copiar a foto") else call.resolve(JSObject().put("caminho", f.absolutePath).put("nome", f.name))
        }
    }

    /* ------------------------------ vídeo ------------------------------ */

    /** Escolhe um vídeo e prepara: quadros em grades 2x2 (com o tempo) + o áudio em pedaços de 30 s. */
    @PluginMethod
    fun videoEscolher(call: PluginCall) {
        chamadaVideo = call
        seletorVideo?.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)) ?: call.reject("indisponível")
    }

    private fun prepararVideo(call: PluginCall, uri: Uri) {
        val id = "v${System.currentTimeMillis()}"
        val pasta = File(context.filesDir, "anexos/$id").apply { mkdirs() }
        try {
            notifyListeners("videoEstado", JSObject().put("texto", "Copiando o vídeo…"))
            val copia = File(context.cacheDir, "$id.mp4")
            context.contentResolver.openInputStream(uri)?.use { inp -> copia.outputStream().use { inp.copyTo(it) } }
            val nome = try {
                context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
            } catch (_: Throwable) { null } ?: "vídeo.mp4"
            val mmr = android.media.MediaMetadataRetriever()
            mmr.setDataSource(copia.absolutePath)
            val duracaoMs = mmr.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            // até 8 quadros (2 grades de 4); vídeos curtos, 1 a cada ~2 s
            val n = when {
                duracaoMs <= 4000 -> 4
                else -> 8
            }
            notifyListeners("videoEstado", JSObject().put("texto", "Tirando os quadros…"))
            val quadros = (0 until n).mapNotNull { i ->
                val t = (duracaoMs * (i + 0.5) / n).toLong()
                val b = try {
                    if (Build.VERSION.SDK_INT >= 27) mmr.getScaledFrameAtTime(t * 1000, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 640, 640)
                    else mmr.getFrameAtTime(t * 1000, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                } catch (_: Throwable) { null }
                b?.let { t to it }
            }
            mmr.release()
            val grades = JSArray()
            quadros.chunked(4).forEachIndexed { g, grupo ->
                val f = File(pasta, "grade-$g.jpg")
                grade(grupo).let { bmp -> f.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 88, it) }; bmp.recycle() }
                grades.put(f.absolutePath)
            }
            quadros.forEach { it.second.recycle() }
            notifyListeners("videoEstado", JSObject().put("texto", "Separando o áudio…"))
            val pedacos = JSArray()
            var duracaoAudio = 0.0
            try {
                val (partes, d) = Audio.converter(copia, File(pasta, "audio"), 30)
                partes.forEach { pedacos.put(it.absolutePath) }
                duracaoAudio = d
            } catch (_: Throwable) { /* vídeo sem áudio */ }
            copia.delete()
            call.resolve(
                JSObject().put("id", id).put("nome", nome).put("duracao", duracaoMs / 1000.0)
                    .put("grades", grades).put("quadros", quadros.size).put("pedacos", pedacos).put("duracaoAudio", duracaoAudio),
            )
        } catch (t: Throwable) {
            call.reject("Não consegui ler o vídeo: ${t.message}")
        }
    }

    /** Junta 4 quadros numa grade 2x2 com o tempo de cada um no canto. */
    private fun grade(grupo: List<Pair<Long, android.graphics.Bitmap>>): android.graphics.Bitmap {
        val lado = 560
        val out = android.graphics.Bitmap.createBitmap(lado * 2, lado * 2, android.graphics.Bitmap.Config.ARGB_8888)
        val cv = android.graphics.Canvas(out)
        cv.drawColor(android.graphics.Color.BLACK)
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG or android.graphics.Paint.FILTER_BITMAP_FLAG)
        val txt = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.WHITE; textSize = 34f; isFakeBoldText = true }
        val fundo = android.graphics.Paint().apply { color = android.graphics.Color.argb(170, 0, 0, 0) }
        grupo.forEachIndexed { i, (t, b) ->
            val x = (i % 2) * lado
            val y = (i / 2) * lado
            val k = minOf(lado.toFloat() / b.width, lado.toFloat() / b.height)
            val w = b.width * k
            val h = b.height * k
            val dst = android.graphics.RectF(x + (lado - w) / 2, y + (lado - h) / 2, x + (lado + w) / 2, y + (lado + h) / 2)
            cv.drawBitmap(b, null, dst, p)
            val s = t / 1000
            val rot = "%d:%02d".format(s / 60, s % 60)
            cv.drawRect(x + 8f, y + 8f, x + 20f + txt.measureText(rot), y + 52f, fundo)
            cv.drawText(rot, x + 14f, y + 42f, txt)
        }
        return out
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
