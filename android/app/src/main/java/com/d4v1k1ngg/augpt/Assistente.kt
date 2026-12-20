package com.d4v1k1ngg.augpt

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.provider.Settings
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.util.Log
import androidx.core.app.NotificationCompat
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.FloatBuffer

/* ======================================================================================================
 * AuGPT como assistente padrão do Android (Ajustes do celular → Apps → Apps padrão → Assistente digital).
 * Segurar o botão home / lateral, o gesto de canto, "segurar o botão do fone" e o atalho da tela de
 * bloqueio abrem o modo conversa por voz.
 * ====================================================================================================== */

object Assistente {
    const val TAG = "AuGPT-assistente"

    /** Abre o modo voz (por cima da tela de bloqueio, se ela estiver ativa). */
    fun abrirVoz(ctx: Context, origem: String, comoAssistente: VoiceInteractionSession? = null) {
        val i = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            .putExtra("augptAbrir", "voz")
            .putExtra("augptTexto", origem)
            .putExtra("augptSobreBloqueio", bloqueado(ctx))
        try {
            if (comoAssistente != null && Build.VERSION.SDK_INT >= 23) comoAssistente.startAssistantActivity(i)
            else ctx.startActivity(i)
        } catch (t: Throwable) {
            Log.w(TAG, "não abriu o modo voz", t)
        }
    }

    fun bloqueado(ctx: Context) = (ctx.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked

    /** É o assistente padrão? */
    fun ehPadrao(ctx: Context): Boolean {
        val s = Settings.Secure.getString(ctx.contentResolver, "voice_interaction_service") ?: return false
        return ComponentName.unflattenFromString(s)?.packageName == ctx.packageName
    }

    /** Chamado pela MainActivity: mostra por cima da tela de bloqueio só quando veio do assistente/palavra. */
    @JvmStatic
    fun aplicarBloqueio(a: Activity, intent: Intent?) {
        if (intent?.getBooleanExtra("augptSobreBloqueio", false) != true) return
        intent.removeExtra("augptSobreBloqueio")
        sobreBloqueio = true
        if (Build.VERSION.SDK_INT >= 27) { a.setShowWhenLocked(true); a.setTurnScreenOn(true) }
        else @Suppress("DEPRECATION") a.window.addFlags(
            android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON,
        )
    }

    /** O app está aberto por cima da tela de bloqueio (só o modo voz pode aparecer). */
    @Volatile var sobreBloqueio = false

    /** Sai de cima da tela de bloqueio (fechou o modo voz): o app volta para trás dela. */
    fun sairDoBloqueio(a: Activity) {
        if (!sobreBloqueio) return
        sobreBloqueio = false
        if (Build.VERSION.SDK_INT >= 27) { a.setShowWhenLocked(false); a.setTurnScreenOn(false) }
        else @Suppress("DEPRECATION") a.window.clearFlags(
            android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON,
        )
        if (bloqueado(a)) a.moveTaskToBack(true)
    }

    /** Pede para desbloquear (digital, PIN…). ok(true) se desbloqueou. */
    fun desbloquear(a: Activity, ok: (Boolean) -> Unit) {
        val km = a.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        if (!km.isKeyguardLocked) return ok(true)
        if (Build.VERSION.SDK_INT < 26) return ok(false)
        km.requestDismissKeyguard(a, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() { sobreBloqueio = false; ok(true) }
            override fun onDismissCancelled() = ok(false)
            override fun onDismissError() = ok(false)
        })
    }
}

class AuGPTInteracao : VoiceInteractionService() {
    // atalho de voz da tela de bloqueio
    override fun onLaunchVoiceAssistFromKeyguard() = Assistente.abrirVoz(this, "bloqueio")
}

class AuGPTSessaoServico : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession = SessaoVoz(this)
}

/** Sessão sem tela própria: só abre o modo voz do app e some. */
class SessaoVoz(ctx: Context) : VoiceInteractionSession(ctx) {
    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        Assistente.abrirVoz(context, "assistente", this)
        hide()
    }
}

/**
 * O Android exige um "reconhecedor de fala" junto com o assistente, e ao escolher o AuGPT como assistente ele
 * passa a ser o reconhecedor padrão do celular. Para o ditado do próprio AuGPT e o de outros apps continuarem
 * funcionando, este repassa tudo ao reconhecedor do Google (ou outro que esteja instalado).
 */
class AuGPTReconhecimento : RecognitionService() {
    private var real: SpeechRecognizer? = null

    private fun outroReconhecedor(): ComponentName? {
        val lista = packageManager.queryIntentServices(Intent(RecognitionService.SERVICE_INTERFACE), 0)
            .map { ComponentName(it.serviceInfo.packageName, it.serviceInfo.name) }
            .filter { it.packageName != packageName }
        return lista.firstOrNull { it.packageName == "com.google.android.googlequicksearchbox" }
            ?: lista.firstOrNull { it.packageName.startsWith("com.google") }
            ?: lista.firstOrNull()
    }

    override fun onStartListening(intent: Intent, cb: Callback) {
        val alvo = outroReconhecedor() ?: return cb.error(SpeechRecognizer.ERROR_CLIENT)
        real?.destroy()
        real = SpeechRecognizer.createSpeechRecognizer(this, alvo).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(p: Bundle?) = cb.readyForSpeech(p ?: Bundle())
                override fun onBeginningOfSpeech() = cb.beginningOfSpeech()
                override fun onRmsChanged(v: Float) = cb.rmsChanged(v)
                override fun onBufferReceived(b: ByteArray?) { b?.let { cb.bufferReceived(it) } }
                override fun onEndOfSpeech() = cb.endOfSpeech()
                override fun onError(e: Int) = cb.error(e)
                override fun onResults(r: Bundle?) = cb.results(r ?: Bundle())
                override fun onPartialResults(r: Bundle?) = cb.partialResults(r ?: Bundle())
                override fun onEvent(t: Int, p: Bundle?) {}
            })
            startListening(intent)
        }
    }

    override fun onStopListening(cb: Callback) { real?.stopListening() }
    override fun onCancel(cb: Callback) { real?.cancel() }
    override fun onDestroy() { real?.destroy(); real = null; super.onDestroy() }
}

/* ======================================================================================================
 * Palavra de ativação ("Hey Jarvis"), sem internet: openWakeWord (Apache 2.0) em ONNX.
 * Áudio 16 kHz → espectrograma mel (8 quadros a cada 80 ms) → embedding de 96 números (janelas de 76
 * quadros) → classificador olha os últimos 16 embeddings (~1,3 s) e dá a nota 0…1.
 * ====================================================================================================== */

object Escuta {
    private const val BASE = "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/"
    val ARQUIVOS = listOf("melspectrogram.onnx", "embedding_model.onnx", "hey_jarvis_v0.1.onnx")
    const val PALAVRA = "Hey Jarvis"

    fun pasta(ctx: Context) = File(ctx.filesDir, "escuta")
    fun instalado(ctx: Context) = ARQUIVOS.all { File(pasta(ctx), it).length() > 100_000 }

    /** Baixa os 3 modelos (~3,6 MB). */
    fun baixar(ctx: Context) {
        pasta(ctx).mkdirs()
        for (nome in ARQUIVOS) {
            val f = File(pasta(ctx), nome)
            if (f.length() > 100_000) continue
            val tmp = File(pasta(ctx), "$nome.parte")
            var url = URL(BASE + nome)
            var con: HttpURLConnection
            var saltos = 0
            while (true) { // o GitHub redireciona para outro domínio (o HttpURLConnection não segue sozinho)
                con = url.openConnection() as HttpURLConnection
                con.instanceFollowRedirects = false
                con.connectTimeout = 20000; con.readTimeout = 30000
                val c = con.responseCode
                if (c in 300..399 && saltos++ < 5) { url = URL(url, con.getHeaderField("Location")); con.disconnect(); continue }
                if (c != 200) throw RuntimeException("Download falhou ($c)")
                break
            }
            con.inputStream.use { e -> tmp.outputStream().use { s -> e.copyTo(s) } }
            if (!tmp.renameTo(f)) throw RuntimeException("Não salvou $nome")
        }
    }

    // ajustes (gravados pelo JS em Ajustes → Assistente)
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("escuta", Context.MODE_PRIVATE)
    fun ligada(ctx: Context) = prefs(ctx).getBoolean("ligada", false)
    fun limiar(ctx: Context) = when (prefs(ctx).getString("sensibilidade", "media")) { "alta" -> 0.3f; "baixa" -> 0.7f; else -> 0.5f }
    fun telaApagada(ctx: Context) = prefs(ctx).getBoolean("telaApagada", false)
    fun guardar(ctx: Context, ligada: Boolean?, sensibilidade: String?, telaApagada: Boolean?) {
        prefs(ctx).edit().apply {
            ligada?.let { putBoolean("ligada", it) }
            sensibilidade?.let { putString("sensibilidade", it) }
            telaApagada?.let { putBoolean("telaApagada", it) }
        }.apply()
    }

    /** Pausada enquanto o modo voz do app usa o microfone. */
    @Volatile var pausadaPeloApp = false
    @Volatile var ultimaNota = 0f
}

/** Detector em fluxo (uma instância por serviço). */
class DetectorPalavra(ctx: Context) : AutoCloseable {
    private val env = OrtEnvironment.getEnvironment()
    private val opc = OrtSession.SessionOptions().apply { setIntraOpNumThreads(1); setInterOpNumThreads(1) }
    private val mel = env.createSession(File(Escuta.pasta(ctx), Escuta.ARQUIVOS[0]).path, opc)
    private val emb = env.createSession(File(Escuta.pasta(ctx), Escuta.ARQUIVOS[1]).path, opc)
    private val cla = env.createSession(File(Escuta.pasta(ctx), Escuta.ARQUIVOS[2]).path, opc)

    // últimos 1760 amostras (1280 novas + 480 de contexto, como no openWakeWord)
    private val janela = FloatArray(1760)
    private val mels = ArrayDeque<FloatArray>() // quadros de 32
    private val embs = ArrayDeque<FloatArray>() // vetores de 96
    private var quadros = 0

    init { repeat(76) { mels.addLast(FloatArray(32) { 1f }) } } // começa como o openWakeWord (uns)

    /** 1280 amostras (80 ms) → nota 0…1 da palavra. */
    fun passo(pcm: ShortArray): Float {
        System.arraycopy(janela, 1280, janela, 0, 480)
        for (i in 0 until 1280) janela[480 + i] = pcm[i].toFloat()
        // mel
        OnnxTensor.createTensor(env, FloatBuffer.wrap(janela), longArrayOf(1, 1760)).use { t ->
            mel.run(mapOf(mel.inputNames.first() to t)).use { r ->
                val saida = (r.get(0) as OnnxTensor).floatBuffer
                val n = saida.remaining() / 32
                for (q in 0 until n) mels.addLast(FloatArray(32) { saida.get() / 10f + 2f })
            }
        }
        while (mels.size > 120) mels.removeFirst()
        quadros++
        // embedding dos últimos 76 quadros
        val x = FloatArray(76 * 32)
        val ultimos = mels.toList().takeLast(76)
        ultimos.forEachIndexed { i, q -> System.arraycopy(q, 0, x, i * 32, 32) }
        OnnxTensor.createTensor(env, FloatBuffer.wrap(x), longArrayOf(1, 76, 32, 1)).use { t ->
            emb.run(mapOf(emb.inputNames.first() to t)).use { r ->
                val b = (r.get(0) as OnnxTensor).floatBuffer
                embs.addLast(FloatArray(96) { b.get() })
            }
        }
        while (embs.size > 16) embs.removeFirst()
        if (embs.size < 16 || quadros < 20) return 0f // ~1,6 s para encher (o openWakeWord também ignora o começo)
        val f = FloatArray(16 * 96)
        embs.forEachIndexed { i, e -> System.arraycopy(e, 0, f, i * 96, 96) }
        return OnnxTensor.createTensor(env, FloatBuffer.wrap(f), longArrayOf(1, 16, 96)).use { t ->
            cla.run(mapOf(cla.inputNames.first() to t)).use { r -> (r.get(0) as OnnxTensor).floatBuffer.get(0) }
        }
    }

    override fun close() { mel.close(); emb.close(); cla.close(); opc.close() }
}

/** Fica ouvindo a palavra de ativação com o app fechado (notificação fixa, exigência do Android). */
class ServicoEscuta : Service() {
    @Volatile private var rodando = false
    private var linha: Thread? = null
    @Volatile private var telaLigada = true

    private val receptorTela = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            telaLigada = i.action != Intent.ACTION_SCREEN_OFF
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACAO_DESLIGAR) {
            Escuta.guardar(this, false, null, null)
            parar(); stopSelf(); return START_NOT_STICKY
        }
        AuGPTSistema.criarCanais(this)
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(ID, notificacao(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(ID, notificacao())
        } catch (t: Throwable) {
            Log.w(Assistente.TAG, "não iniciou a escuta", t); stopSelf(); return START_NOT_STICKY
        }
        if (!rodando) iniciar()
        return START_STICKY
    }

    private fun notificacao(): Notification {
        val desligar = PendingIntent.getService(this, 41, Intent(this, ServicoEscuta::class.java).setAction(ACAO_DESLIGAR), PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, AuGPTSistema.CANAL_TRABALHO)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle("Diga “${Escuta.PALAVRA}”")
            .setContentText("O AuGPT está esperando a palavra (sem internet)")
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(AuGPTSistema.abrirApp(this))
            .addAction(0, "Desligar", desligar)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()
    }

    @SuppressLint("MissingPermission")
    private fun iniciar() {
        rodando = true
        registerReceiver(receptorTela, IntentFilter().apply { addAction(Intent.ACTION_SCREEN_OFF); addAction(Intent.ACTION_SCREEN_ON) })
        linha = Thread({
            val detector = try { DetectorPalavra(this) } catch (t: Throwable) { Log.w(Assistente.TAG, "modelos da palavra", t); rodando = false; stopSelf(); return@Thread }
            val tam = maxOf(AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), 1280 * 4)
            var rec: AudioRecord? = null
            val pcm = ShortArray(1280)
            var calma = 0L
            try {
                while (rodando) {
                    val pausar = Escuta.pausadaPeloApp || (!telaLigada && !Escuta.telaApagada(this))
                    if (pausar) {
                        if (rec != null) { rec.stop(); rec.release(); rec = null }
                        Thread.sleep(300); continue
                    }
                    if (rec == null) {
                        rec = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, tam)
                        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); rec = null; Thread.sleep(2000); continue }
                        rec.startRecording()
                    }
                    var lidas = 0
                    while (lidas < 1280 && rodando) {
                        val n = rec.read(pcm, lidas, 1280 - lidas)
                        if (n <= 0) break
                        lidas += n
                    }
                    if (lidas < 1280) { rec.stop(); rec.release(); rec = null; Thread.sleep(500); continue } // outro app pegou o microfone
                    val nota = detector.passo(pcm)
                    Escuta.ultimaNota = nota
                    val agora = System.currentTimeMillis()
                    if (nota >= Escuta.limiar(this) && agora > calma) {
                        calma = agora + 3000
                        Log.i(Assistente.TAG, "palavra detectada ($nota)")
                        Escuta.pausadaPeloApp = true // o app retoma quando o modo voz fechar
                        rec.stop(); rec.release(); rec = null
                        Assistente.abrirVoz(this, "palavra")
                    }
                }
            } catch (t: Throwable) {
                Log.w(Assistente.TAG, "escuta caiu", t)
            } finally {
                rec?.let { try { it.stop() } catch (_: Throwable) {}; it.release() }
                detector.close()
            }
        }, "augpt-escuta").apply { priority = Thread.MIN_PRIORITY; start() }
    }

    private fun parar() {
        rodando = false
        try { unregisterReceiver(receptorTela) } catch (_: Throwable) {}
        linha?.join(1500)
        linha = null
    }

    override fun onDestroy() { parar(); super.onDestroy() }

    companion object {
        const val ID = 7
        const val ACAO_DESLIGAR = "com.d4v1k1ngg.augpt.ESCUTA_DESLIGAR"
        fun ligar(ctx: Context) {
            val i = Intent(ctx, ServicoEscuta::class.java)
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        }
        fun desligar(ctx: Context) { ctx.stopService(Intent(ctx, ServicoEscuta::class.java)) }
    }
}
