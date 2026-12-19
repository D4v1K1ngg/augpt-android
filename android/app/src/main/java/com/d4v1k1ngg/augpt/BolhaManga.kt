package com.d4v1k1ngg.augpt

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.TypedValue
import android.view.Gravity
import android.view.GestureDetector
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Bolha flutuante do mangá: fica por cima de qualquer app. Um toque captura a tela, lê os balões
 * e escreve a tradução por cima; segurar arrasta; dois toques abrem os ajustes.
 */
class ServicoBolhaManga : Service() {
    companion object {
        const val ACAO_PARAR = "com.d4v1k1ngg.augpt.BOLHA_PARAR"
        const val CANAL = "bolha_manga"
        const val ID_NOTIF = 7301
        @Volatile var ativo = false
        fun prefs(ctx: Context) = ctx.getSharedPreferences("manga_bolha", Context.MODE_PRIVATE)
    }

    private lateinit var wm: WindowManager
    private val main = Handler(Looper.getMainLooper())
    private val trabalho = Executors.newSingleThreadExecutor()
    private var threadCaptura: HandlerThread? = null

    private var projecao: MediaProjection? = null
    private var tela: VirtualDisplay? = null
    private var leitorImg: ImageReader? = null
    private val trava = Any()
    private var ultima: Image? = null
    private var larguraCap = 0
    private var alturaCap = 0

    private var bolha: FrameLayout? = null
    private lateinit var pBolha: WindowManager.LayoutParams
    private var camada: CamadaTraducao? = null
    private lateinit var pCamada: WindowManager.LayoutParams
    private var painel: View? = null
    private var ocupado = false
    private var pulso: ValueAnimator? = null

    private val tradutor = TradutorDeTela()

    override fun onBind(intent: Intent?): IBinder? = null

    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACAO_PARAR) {
            stopSelf()
            return START_NOT_STICKY
        }
        criarCanal()
        val parar = PendingIntent.getService(this, 1, Intent(this, ServicoBolhaManga::class.java).setAction(ACAO_PARAR), PendingIntent.FLAG_IMMUTABLE)
        val abrir = PendingIntent.getActivity(this, 2, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Bolha de tradução ligada")
            .setContentText("Toque na bolha para traduzir a tela")
            .setOngoing(true)
            .setContentIntent(abrir)
            .addAction(0, "Desligar", parar)
            .build()
        ServiceCompat.startForeground(this, ID_NOTIF, n, if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0)

        if (projecao != null) return START_NOT_STICKY // já ligada
        val codigo = intent?.getIntExtra("codigo", 0) ?: 0
        @Suppress("DEPRECATION")
        val dados: Intent? = if (Build.VERSION.SDK_INT >= 33) intent?.getParcelableExtra("dados", Intent::class.java) else intent?.getParcelableExtra("dados")
        if (dados == null) { stopSelf(); return START_NOT_STICKY }
        try {
            val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            projecao = mpm.getMediaProjection(codigo, dados)
            projecao?.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() { main.post { stopSelf() } }
            }, main)
            wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
            criarCaptura()
            criarCamada()
            criarBolha()
            ativo = true
        } catch (t: Throwable) {
            Toast.makeText(this, "Não consegui ligar a bolha: ${t.message}", Toast.LENGTH_LONG).show()
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun criarCanal() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CANAL) == null) nm.createNotificationChannel(NotificationChannel(CANAL, "Bolha de tradução", NotificationManager.IMPORTANCE_LOW))
    }

    /* ------------------------------ captura da tela ------------------------------ */

    private fun tamanhoTela(): Rect {
        return if (Build.VERSION.SDK_INT >= 30) wm.maximumWindowMetrics.bounds
        else {
            val m = android.util.DisplayMetrics()
            @Suppress("DEPRECATION") wm.defaultDisplay.getRealMetrics(m)
            Rect(0, 0, m.widthPixels, m.heightPixels)
        }
    }

    private fun criarCaptura() {
        val r = tamanhoTela()
        larguraCap = r.width()
        alturaCap = r.height()
        val th = HandlerThread("bolha-captura").apply { start() }
        threadCaptura = th
        val leitor = novoLeitor(larguraCap, alturaCap, Handler(th.looper))
        tela = projecao!!.createVirtualDisplay("AuGPT-bolha", larguraCap, alturaCap, resources.displayMetrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, leitor.surface, null, null)
    }

    private fun novoLeitor(w: Int, h: Int, handler: Handler): ImageReader {
        val leitor = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3)
        leitor.setOnImageAvailableListener({ rd ->
            val img = try { rd.acquireLatestImage() } catch (_: Throwable) { null } ?: return@setOnImageAvailableListener
            synchronized(trava) { ultima?.close(); ultima = img }
        }, handler)
        leitorImg?.let { velho -> synchronized(trava) { ultima?.close(); ultima = null }; velho.close() }
        leitorImg = leitor
        return leitor
    }

    /** Girou a tela: ajusta o tamanho da captura. */
    private fun conferirTamanho() {
        val r = tamanhoTela()
        if (r.width() == larguraCap && r.height() == alturaCap) return
        larguraCap = r.width(); alturaCap = r.height()
        val leitor = novoLeitor(larguraCap, alturaCap, Handler(threadCaptura!!.looper))
        tela?.resize(larguraCap, alturaCap, resources.displayMetrics.densityDpi)
        tela?.surface = leitor.surface
    }

    private fun quadroAtual(): Bitmap? = synchronized(trava) {
        val img = ultima ?: return null
        val p = img.planes[0]
        val ps = p.pixelStride
        val sobra = p.rowStride - ps * img.width
        val b = Bitmap.createBitmap(img.width + sobra / ps, img.height, Bitmap.Config.ARGB_8888)
        p.buffer.rewind()
        b.copyPixelsFromBuffer(p.buffer)
        if (b.width == img.width) b else Bitmap.createBitmap(b, 0, 0, img.width, img.height).also { b.recycle() }
    }

    /* ------------------------------ bolha ------------------------------ */

    private fun tipoJanela() = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE

    @SuppressLint("ClickableViewAccessibility")
    private fun criarBolha() {
        val tam = dp(54f).toInt()
        val f = FrameLayout(this)
        f.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(0xF0201C17.toInt())
            setStroke(dp(2f).toInt(), 0xFFE9B949.toInt())
        }
        f.elevation = dp(6f)
        val ic = ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher_round)
            val m = dp(7f).toInt()
            layoutParams = FrameLayout.LayoutParams(tam - m * 2, tam - m * 2, Gravity.CENTER)
        }
        f.addView(ic)
        val pr = prefs(this)
        val area = tamanhoTela()
        pBolha = WindowManager.LayoutParams(tam, tam, tipoJanela(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.START
            x = pr.getInt("x", area.width() - tam - dp(8f).toInt())
            y = pr.getInt("y", (area.height() * 0.35).toInt())
        }
        var arrastando = false
        val gestos = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean { toque(); return true }
            override fun onDoubleTap(e: MotionEvent): Boolean { abrirPainel(); return true }
            override fun onLongPress(e: MotionEvent) {
                arrastando = true
                f.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                f.animate().scaleX(1.15f).scaleY(1.15f).setDuration(120).start()
            }
        })
        f.setOnTouchListener { v, e ->
            if (arrastando) {
                when (e.actionMasked) {
                    MotionEvent.ACTION_MOVE -> {
                        pBolha.x = (e.rawX - v.width / 2f).toInt()
                        pBolha.y = (e.rawY - v.height / 2f).toInt()
                        wm.updateViewLayout(f, pBolha)
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        arrastando = false
                        f.animate().scaleX(1f).scaleY(1f).setDuration(120).start()
                        encostar()
                    }
                }
                return@setOnTouchListener true
            }
            gestos.onTouchEvent(e)
            true
        }
        wm.addView(f, pBolha)
        bolha = f
    }

    /** Solta a bolha: ela gruda na borda mais perto. */
    private fun encostar() {
        val f = bolha ?: return
        val area = tamanhoTela()
        val margem = dp(6f).toInt()
        val alvo = if (pBolha.x + f.width / 2 < area.width() / 2) margem else area.width() - f.width - margem
        pBolha.y = pBolha.y.coerceIn(dp(30f).toInt(), area.height() - f.height - dp(30f).toInt())
        ValueAnimator.ofInt(pBolha.x, alvo).apply {
            duration = 180
            addUpdateListener { pBolha.x = it.animatedValue as Int; try { wm.updateViewLayout(f, pBolha) } catch (_: Throwable) {} }
            start()
        }
        prefs(this).edit().putInt("x", alvo).putInt("y", pBolha.y).apply()
    }

    private fun pulsar(ligar: Boolean) {
        pulso?.cancel()
        val f = bolha ?: return
        if (!ligar) { f.alpha = 1f; return }
        pulso = ValueAnimator.ofFloat(1f, 0.45f).apply {
            duration = 520; repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE
            addUpdateListener { f.alpha = it.animatedValue as Float }
            start()
        }
    }

    /* ------------------------------ camada com a tradução ------------------------------ */

    private fun criarCamada() {
        val c = CamadaTraducao(this) { limpar() }
        pCamada = WindowManager.LayoutParams(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT, tipoJanela(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.START
            if (Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        c.visibility = View.GONE
        wm.addView(c, pCamada)
        camada = c
    }

    private fun mostrarCamada(baloes: List<TradutorDeTela.Balao>) {
        val c = camada ?: return
        c.baloes = baloes
        // visível: recebe o toque (um toque em qualquer lugar apaga a tradução e volta ao app)
        pCamada.flags = pCamada.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
        c.visibility = View.VISIBLE
        wm.updateViewLayout(c, pCamada)
        c.invalidate()
    }

    private fun limpar() {
        val c = camada ?: return
        if (c.visibility != View.VISIBLE) return
        c.visibility = View.GONE
        c.baloes = emptyList()
        pCamada.flags = pCamada.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        try { wm.updateViewLayout(c, pCamada) } catch (_: Throwable) {}
    }

    /* ------------------------------ traduzir ------------------------------ */

    private fun toque() {
        fecharPainel()
        if (ocupado) return
        if (camada?.visibility == View.VISIBLE) { limpar(); return } // segundo toque: volta ao original
        traduzirTela()
    }

    private fun traduzirTela() {
        val f = bolha ?: return
        ocupado = true
        conferirTamanho()
        f.visibility = View.INVISIBLE // a bolha não pode sair na foto
        main.postDelayed({
            trabalho.execute {
                val bmp = quadroAtual()
                main.post { f.visibility = View.VISIBLE; pulsar(true) }
                if (bmp == null) {
                    main.post { pulsar(false); ocupado = false; Toast.makeText(this, "A tela ainda não foi capturada. Toque de novo.", Toast.LENGTH_SHORT).show() }
                    return@execute
                }
                try {
                    val idioma = prefs(this).getString("idioma", "en") ?: "en"
                    val barra = resources.getIdentifier("status_bar_height", "dimen", "android").let { if (it > 0) resources.getDimensionPixelSize(it) else 0 }
                    val baloes = tradutor.traduzir(this, bmp, idioma, barra) { aviso -> main.post { Toast.makeText(this, aviso, Toast.LENGTH_SHORT).show() } }
                    main.post {
                        pulsar(false)
                        ocupado = false
                        if (baloes.isEmpty()) Toast.makeText(this, "Não achei texto para traduzir nesta tela.", Toast.LENGTH_SHORT).show()
                        else { mostrarCamada(baloes); bolha?.let { b -> wm.removeView(b); wm.addView(b, pBolha) } } // bolha por cima da camada
                    }
                } catch (t: Throwable) {
                    main.post { pulsar(false); ocupado = false; Toast.makeText(this, "Não traduziu: ${t.message}", Toast.LENGTH_LONG).show() }
                } finally {
                    bmp.recycle()
                }
            }
        }, 260)
    }

    /* ------------------------------ painel de ajustes ------------------------------ */

    private fun abrirPainel() {
        if (painel != null) { fecharPainel(); return }
        limpar()
        val pr = prefs(this)
        val dourado = 0xFFE9B949.toInt()
        val raiz = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val p = dp(14f).toInt()
            setPadding(p, p, p, p)
            background = GradientDrawable().apply { cornerRadius = dp(18f); setColor(0xF7201C17.toInt()); setStroke(dp(1f).toInt(), 0x33FFFFFF) }
            elevation = dp(8f)
        }
        fun texto(t: String, tam: Float, cor: Int, negrito: Boolean = false) = TextView(this).apply {
            text = t; setTextColor(cor); textSize = tam; if (negrito) typeface = Typeface.DEFAULT_BOLD
        }
        raiz.addView(texto("Tradução da tela", 16f, Color.WHITE, true))
        raiz.addView(texto("1 toque traduz · segurar arrasta · 2 toques abrem aqui", 12f, 0xFFA89F90.toInt()).apply { setPadding(0, dp(2f).toInt(), 0, dp(10f).toInt()) })
        raiz.addView(texto("Idioma do texto", 12f, 0xFFA89F90.toInt()))
        val linha = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(6f).toInt(), 0, dp(10f).toInt()) }
        val idiomas = listOf("en" to "Inglês", "ja" to "Japonês", "ko" to "Coreano", "zh" to "Chinês")
        val chips = mutableListOf<TextView>()
        fun pintar() {
            val atual = pr.getString("idioma", "en")
            chips.forEachIndexed { i, c ->
                val sel = idiomas[i].first == atual
                c.setTextColor(if (sel) 0xFF1A1510.toInt() else Color.WHITE)
                c.background = GradientDrawable().apply { cornerRadius = dp(14f); setColor(if (sel) dourado else 0x22FFFFFF) }
            }
        }
        idiomas.forEach { (cod, nome) ->
            val c = texto(nome, 13f, Color.WHITE).apply {
                val h = dp(10f).toInt(); val v = dp(6f).toInt()
                setPadding(h, v, h, v)
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6f).toInt() }
                setOnClickListener { pr.edit().putString("idioma", cod).apply(); pintar() }
            }
            chips.add(c); linha.addView(c)
        }
        pintar()
        raiz.addView(linha)
        fun botao(t: String, destaque: Boolean, faz: () -> Unit) = texto(t, 14f, if (destaque) 0xFF1A1510.toInt() else Color.WHITE, true).apply {
            gravity = Gravity.CENTER
            val v = dp(10f).toInt()
            setPadding(v, v, v, v)
            background = GradientDrawable().apply { cornerRadius = dp(12f); setColor(if (destaque) dourado else 0x22FFFFFF) }
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6f).toInt() }
            setOnClickListener { faz() }
        }
        raiz.addView(botao("Traduzir agora", true) { fecharPainel(); main.postDelayed({ traduzirTela() }, 150) })
        raiz.addView(botao("Abrir o AuGPT", false) {
            fecharPainel()
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("augptAbrir", "manga"))
        })
        raiz.addView(botao("Desligar a bolha", false) { stopSelf() })

        val area = tamanhoTela()
        val larg = dp(290f).toInt()
        val p = WindowManager.LayoutParams(larg, WindowManager.LayoutParams.WRAP_CONTENT, tipoJanela(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
            PixelFormat.TRANSLUCENT).apply {
            gravity = Gravity.TOP or Gravity.START
            val naDireita = pBolha.x > area.width() / 2
            x = if (naDireita) (pBolha.x - larg + dp(54f).toInt()).coerceAtLeast(dp(8f).toInt()) else pBolha.x
            y = (pBolha.y + dp(62f).toInt()).coerceAtMost(area.height() - dp(330f).toInt())
        }
        raiz.setOnTouchListener { _, e -> if (e.actionMasked == MotionEvent.ACTION_OUTSIDE) fecharPainel(); false }
        raiz.alpha = 0f; raiz.scaleX = 0.92f; raiz.scaleY = 0.92f
        wm.addView(raiz, p)
        raiz.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(140).start()
        painel = raiz
    }

    private fun fecharPainel() {
        val p = painel ?: return
        painel = null
        try { wm.removeView(p) } catch (_: Throwable) {}
    }

    override fun onDestroy() {
        ativo = false
        pulso?.cancel()
        fecharPainel()
        listOfNotNull(bolha, camada).forEach { try { wm.removeView(it) } catch (_: Throwable) {} }
        bolha = null; camada = null
        try { tela?.release() } catch (_: Throwable) {}
        synchronized(trava) { ultima?.close(); ultima = null }
        try { leitorImg?.close() } catch (_: Throwable) {}
        try { projecao?.stop() } catch (_: Throwable) {}
        projecao = null
        threadCaptura?.quitSafely()
        trabalho.execute { tradutor.fechar() }
        trabalho.shutdown()
        super.onDestroy()
    }
}

/** Desenha as traduções por cima da tela. Um toque nela apaga e devolve a tela original. */
@SuppressLint("ViewConstructor")
class CamadaTraducao(ctx: Context, private val aoTocar: () -> Unit) : View(ctx) {
    var baloes: List<TradutorDeTela.Balao> = emptyList()
    private val pinta = Paint(Paint.ANTI_ALIAS_FLAG)
    private val pos = IntArray(2)

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) aoTocar()
        return true
    }

    override fun onDraw(canvas: Canvas) {
        getLocationOnScreen(pos)
        canvas.save()
        canvas.translate(-pos[0].toFloat(), -pos[1].toFloat()) // coordenadas da tela inteira (como na captura)
        val raio = resources.displayMetrics.density * 5
        for (b in baloes) {
            if (!b.caixaPropria) {
                pinta.color = b.fundo
                for (r in b.apagar) canvas.drawRoundRect(r, raio, raio, pinta)
            }
        }
        for (b in baloes) {
            val lay = b.layout ?: continue
            if (b.caixaPropria) {
                pinta.color = 0xEEFFFFFF.toInt()
                canvas.drawRoundRect(b.area, raio * 1.6f, raio * 1.6f, pinta)
            }
            canvas.save()
            canvas.translate(b.area.left, b.area.centerY() - lay.height / 2f)
            lay.draw(canvas)
            canvas.restore()
        }
        canvas.restore()
    }
}

/** Mesma lógica do leitor de mangá (src/manga.js), em Kotlin, para rodar com o app em segundo plano. */
class TradutorDeTela {
    class Balao(
        var caixa: RectF,
        val linhas: MutableList<Pair<String, Rect>>,
        var texto: String = "",
        var maiusculas: Boolean = false,
        var linhaH: Float = 20f,
        var fundo: Int = Color.WHITE,
        var cor: Int = Color.BLACK,
        var area: RectF = RectF(),
        var caixaPropria: Boolean = false,
        var apagar: List<RectF> = emptyList(),
        var traducao: String = "",
        var layout: StaticLayout? = null,
    )

    private var leitores = HashMap<String, TextRecognizer>()
    private var tradutores = HashMap<String, Translator>()
    private val idLingua = LanguageIdentification.getClient()

    fun fechar() {
        leitores.values.forEach { it.close() }
        tradutores.values.forEach { it.close() }
        idLingua.close()
    }

    private fun leitor(idioma: String) = leitores.getOrPut(idioma) {
        when (idioma) {
            "ja" -> TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build())
            "ko" -> TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())
            "zh" -> TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
            else -> TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        }
    }

    private fun tradutor(idioma: String, aviso: (String) -> Unit): Translator {
        val t = tradutores.getOrPut(idioma) {
            val de = when (idioma) { "ja" -> TranslateLanguage.JAPANESE; "ko" -> TranslateLanguage.KOREAN; "zh" -> TranslateLanguage.CHINESE; else -> TranslateLanguage.ENGLISH }
            Translation.getClient(TranslatorOptions.Builder().setSourceLanguage(de).setTargetLanguage(TranslateLanguage.PORTUGUESE).build())
        }
        val baixar = t.downloadModelIfNeeded(DownloadConditions.Builder().build())
        if (!baixar.isComplete) aviso("Preparando o tradutor (só na primeira vez)…")
        Tasks.await(baixar)
        return t
    }

    fun traduzir(ctx: Context, bmp: Bitmap, idioma: String, barraStatus: Int, aviso: (String) -> Unit): List<Balao> {
        val cjk = idioma in setOf("ja", "ko", "zh")
        val r = Tasks.await(leitor(idioma).process(InputImage.fromBitmap(bmp, 0)))
        val baloes = agrupar(r.textBlocks.mapNotNull { b ->
            val bb = b.boundingBox ?: return@mapNotNull null
            if (bb.bottom <= barraStatus + 4) return@mapNotNull null // relógio, ícones
            Balao(RectF(bb), b.lines.mapNotNull { l -> l.boundingBox?.let { l.text to it } }.toMutableList())
        }, cjk)
        if (baloes.isEmpty()) return baloes
        // só o que está em outra língua (botões e textos em português ficam como estão)
        val estrangeiros = baloes.filter { b ->
            if (cjk) return@filter true
            val lingua = try { Tasks.await(idLingua.identifyLanguage(b.texto)) } catch (_: Throwable) { "und" }
            lingua != "pt"
        }
        if (estrangeiros.isEmpty()) return estrangeiros
        medir(bmp, estrangeiros)
        val t = tradutor(idioma, aviso)
        val dens = ctx.resources.displayMetrics.density
        for (b in estrangeiros) {
            val entrada = if (b.maiusculas) frase(b.texto) else b.texto
            var saida = try { Tasks.await(t.translate(entrada)) } catch (_: Throwable) { b.texto }
            if (b.maiusculas || cjk) saida = saida.uppercase(java.util.Locale("pt", "BR"))
            b.traducao = saida
            b.layout = encaixar(saida, b, max(10f * dens, b.linhaH * (if (b.maiusculas) 1.3f else 1.1f)))
        }
        return estrangeiros
    }

    private fun agrupar(blocos: List<Balao>, cjk: Boolean): List<Balao> {
        val lista = blocos.filter { it.linhas.isNotEmpty() }.toMutableList()
        val alturas = lista.flatMap { b -> b.linhas.map { (_, r) -> (if (cjk && r.height() > r.width() * 1.6f) r.width() else r.height()).toFloat() } }.sorted()
        val linhaTipica = if (alturas.isEmpty()) 20f else alturas[alturas.size / 2]
        var juntou = true
        while (juntou) {
            juntou = false
            loop@ for (i in lista.indices) for (j in i + 1 until lista.size) {
                val a = lista[i].caixa; val b = lista[j].caixa
                val sobreX = min(a.right, b.right) - max(a.left, b.left)
                val sobreY = min(a.bottom, b.bottom) - max(a.top, b.top)
                val vaoY = max(a.top, b.top) - min(a.bottom, b.bottom)
                val vaoX = max(a.left, b.left) - min(a.right, b.right)
                val empilhados = sobreX > min(a.width(), b.width()) * 0.3f && vaoY < linhaTipica * 0.8f
                val ladoALado = cjk && sobreY > min(a.height(), b.height()) * 0.5f && vaoX < linhaTipica * 0.8f
                if (empilhados || ladoALado) {
                    lista[i].caixa = RectF(min(a.left, b.left), min(a.top, b.top), max(a.right, b.right), max(a.bottom, b.bottom))
                    lista[i].linhas.addAll(lista[j].linhas)
                    lista.removeAt(j)
                    juntou = true
                    break@loop
                }
            }
        }
        val saida = mutableListOf<Balao>()
        for (b in lista) {
            val vertical = cjk && b.linhas.all { (_, r) -> r.height() > r.width() * 1.4f }
            val ord = if (vertical) b.linhas.sortedByDescending { it.second.left } else b.linhas.sortedWith(compareBy({ it.second.top }, { it.second.left }))
            val sb = StringBuilder()
            for ((t0, _) in ord) {
                val t = t0.trim()
                when {
                    cjk -> sb.append(t)
                    sb.endsWith("-") && !sb.endsWith(" -") -> { sb.setLength(sb.length - 1); sb.append(t) }
                    else -> { if (sb.isNotEmpty()) sb.append(' '); sb.append(t) }
                }
            }
            val texto = sb.toString().replace(Regex("\\s+"), " ").trim()
            val letras = texto.count { it.isLetter() }
            if (!cjk && (letras < 2 || letras.toFloat() / max(1, texto.length) < 0.45f)) continue
            if (cjk && letras < 1) continue
            b.texto = texto
            b.maiusculas = !cjk && letras >= 2 && texto.count { it.isLetter() && it.isUpperCase() }.toFloat() / letras > 0.7f
            b.linhaH = linhaTipica
            saida.add(b)
        }
        return saida
    }

    private fun frase(texto: String): String {
        var t = texto.lowercase()
        t = Regex("(^|[.!?…]\\s+|[\"“(]\\s*)(\\p{L})").replace(t) { it.groupValues[1] + it.groupValues[2].uppercase() }
        t = Regex("\\bi\\b").replace(t, "I")
        t = Regex("\\bi'(m|ll|ve|d)\\b").replace(t) { "I'" + it.groupValues[1] }
        return t
    }

    private fun lum(c: Int) = Color.red(c) * 0.3f + Color.green(c) * 0.59f + Color.blue(c) * 0.11f

    /** Fundo atrás do texto, contorno do balão e a área onde a tradução cabe (numa cópia reduzida). */
    private fun medir(bmp: Bitmap, baloes: List<Balao>) {
        val k = min(1f, 540f / bmp.width)
        val W = max(1, (bmp.width * k).toInt())
        val H = max(1, (bmp.height * k).toInt())
        val p = Bitmap.createScaledBitmap(bmp, W, H, true)
        val px = IntArray(W * H)
        p.getPixels(px, 0, W, 0, 0, W, H)
        if (p != bmp) p.recycle()
        val L = FloatArray(W * H) { lum(px[it]) }
        for (b in baloes) {
            val c = b.caixa
            val x0 = max(0, (c.left * k).toInt() - 3); val y0 = max(0, (c.top * k).toInt() - 3)
            val x1 = min(W - 1, (c.right * k).toInt() + 3); val y1 = min(H - 1, (c.bottom * k).toInt() + 3)
            val anel = ArrayList<Int>()
            for (x in x0..x1) { anel.add(y0 * W + x); anel.add(y1 * W + x) }
            for (y in y0..y1) { anel.add(y * W + x0); anel.add(y * W + x1) }
            val ls = anel.map { L[it] }.sorted()
            val lFundo = ls[(ls.size * 0.6).toInt().coerceAtMost(ls.size - 1)]
            val perto = anel.filter { abs(L[it] - lFundo) < 40 }
            val uniforme = perto.size.toFloat() / anel.size
            var r = 0L; var g = 0L; var bl = 0L
            perto.forEach { r += Color.red(px[it]); g += Color.green(px[it]); bl += Color.blue(px[it]) }
            val n = max(1, perto.size)
            b.fundo = Color.rgb((r / n).toInt(), (g / n).toInt(), (bl / n).toInt())
            val claro = lFundo > 140

            var balao: RectF? = null
            if (uniforme > 0.55f) {
                val tam = max(x1 - x0, y1 - y0)
                val lx0 = max(0, x0 - (tam * 1.2f).toInt()); val ly0 = max(0, y0 - (tam * 1.2f).toInt())
                val lx1 = min(W - 1, x1 + (tam * 1.2f).toInt()); val ly1 = min(H - 1, y1 + (tam * 1.2f).toInt())
                val visto = BooleanArray(W * H)
                for (y in y0..y1) for (x in x0..x1) visto[y * W + x] = true
                val pilha = ArrayDeque<Int>()
                perto.forEach { visto[it] = true; pilha.addLast(it) }
                var mx0 = x0; var my0 = y0; var mx1 = x1; var my1 = y1
                var tE = false; var tD = false; var tC = false; var tB = false
                var passos = 0
                while (pilha.isNotEmpty() && passos < 300000) {
                    passos++
                    val i = pilha.removeLast()
                    val x = i % W; val y = i / W
                    if (x < mx0) mx0 = x; if (x > mx1) mx1 = x; if (y < my0) my0 = y; if (y > my1) my1 = y
                    if (x <= lx0) tE = true; if (x >= lx1) tD = true; if (y <= ly0) tC = true; if (y >= ly1) tB = true
                    for (v in intArrayOf(i - 1, i + 1, i - W, i + W)) {
                        if (v < 0 || v >= W * H || visto[v]) continue
                        val vx = v % W; val vy = v / W
                        if (vx < lx0 || vx > lx1 || vy < ly0 || vy > ly1) continue
                        visto[v] = true
                        if (abs(L[v] - lFundo) < 45) pilha.addLast(v)
                    }
                }
                val lados = listOf(tE, tD, tC, tB).count { it }
                var soma = 0.0; var soma2 = 0.0; var cont = 0
                var y = my0
                while (y <= my1) {
                    var x = mx0
                    while (x <= mx1) {
                        val i = y * W + x
                        if (visto[i] && !(x in x0..x1 && y in y0..y1) && abs(L[i] - lFundo) < 45) { soma += L[i]; soma2 += L[i] * L[i]; cont++ }
                        x += 2
                    }
                    y += 2
                }
                val desvio = if (cont > 0) sqrt(max(0.0, soma2 / cont - (soma / cont) * (soma / cont))) else 99.0
                val grande = (mx1 - mx0 + 1).toLong() * (my1 - my0 + 1) > (x1 - x0 + 1).toLong() * (y1 - y0 + 1) * 40
                if (lados <= 1 && desvio < 7 && !grande) balao = RectF(mx0 / k, my0 / k, (mx1 + 1) / k, (my1 + 1) / k)
            }
            val pad = max(3f, b.linhaH * 0.15f)
            b.apagar = b.linhas.map { (_, r) -> RectF(r.left - pad, r.top - pad, r.right + pad, r.bottom + pad) }
            if (balao != null) {
                val cx = balao.centerX(); val cy = balao.centerY()
                val a = RectF(cx - balao.width() * 0.39f, cy - balao.height() * 0.31f, cx + balao.width() * 0.39f, cy + balao.height() * 0.31f)
                a.union(c)
                a.intersect(RectF(balao.left + 2, balao.top + 2, balao.right - 2, balao.bottom - 2))
                b.area = a
                b.caixaPropria = false
            } else {
                b.area = RectF(c.left - pad, c.top - pad, c.right + pad, c.bottom + pad)
                b.caixaPropria = uniforme < 0.55f
            }
            b.cor = if (claro || b.caixaPropria) 0xFF111111.toInt() else 0xFFFAFAFA.toInt()
        }
    }

    /** Maior fonte que cabe na área do balão. */
    private fun encaixar(texto: String, b: Balao, maxPx: Float): StaticLayout {
        val tp = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create("sans-serif-condensed", Typeface.BOLD)
            color = b.cor
        }
        val larg = max(10, b.area.width().toInt())
        fun montar(px: Float): StaticLayout {
            tp.textSize = px
            return StaticLayout.Builder.obtain(texto, 0, texto.length, tp, larg)
                .setAlignment(Layout.Alignment.ALIGN_CENTER)
                .setLineSpacing(0f, 0.95f)
                .setIncludePad(false)
                .build()
        }
        var lo = 7f
        var hi = max(8f, min(maxPx, b.area.height()))
        var melhor = montar(lo)
        while (hi - lo > 0.5f) {
            val meio = (lo + hi) / 2
            val l = montar(meio)
            var cabe = l.height <= b.area.height()
            if (cabe) for (i in 0 until l.lineCount) {
                // palavra maior que a linha (quebrada no meio): não cabe
                if (l.getLineWidth(i) > larg * 1.02f) { cabe = false; break }
                val ini = l.getLineStart(i); val fim = l.getLineEnd(i)
                if (fim < texto.length && fim > ini && texto[fim - 1].isLetter() && texto[fim].isLetter()) { cabe = false; break }
            }
            if (cabe) { melhor = l; lo = meio } else hi = meio
        }
        return melhor
    }
}
