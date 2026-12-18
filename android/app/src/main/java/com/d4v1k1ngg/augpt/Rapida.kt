package com.d4v1k1ngg.augpt

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.service.quicksettings.TileService
import android.speech.RecognizerIntent
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.RemoteViews
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

/**
 * Janelinha rápida: flutua sobre o app que estava aberto. Perguntar (abre o AuGPT já respondendo),
 * falar (reconhecimento de voz do Android) ou anotar (guarda sem abrir o app; o AuGPT importa ao abrir).
 * Aberta pelo widget, pelos atalhos do ícone, pelo bloco das configurações rápidas e pelo "AuGPT Rápido"
 * (que dá para pôr no clique duplo do botão lateral do Samsung).
 */
class RapidaActivity : AppCompatActivity() {

    private lateinit var caixa: EditText
    private var modoNota = false

    private val ouvir = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val t = r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
        if (!t.isNullOrBlank()) {
            caixa.setText(t)
            caixa.setSelection(t.length)
            // falou uma pergunta: já manda (nota fica para o usuário conferir)
            if (!modoNota) enviar()
        }
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        modoNota = intent.action == ACAO_NOTA
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)

        val raiz = FrameLayout(this).apply {
            setOnClickListener { finish() } // tocar fora fecha
        }
        val cartao = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(16))
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(Color.parseColor("#FF241E15"), Color.parseColor("#FF14110C"))).apply {
                cornerRadii = floatArrayOf(dp(24).toFloat(), dp(24).toFloat(), dp(24).toFloat(), dp(24).toFloat(), 0f, 0f, 0f, 0f)
                setStroke(dp(1), Color.parseColor("#40E2AB47"))
            }
            isClickable = true // não fecha ao tocar no cartão
        }
        val titulo = TextView(this).apply {
            text = if (modoNota) "Nova nota" else "Pergunte ao AuGPT"
            setTextColor(Color.parseColor("#F5D48A"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            paint.isFakeBoldText = true
            setPadding(dp(4), 0, 0, dp(10))
        }
        caixa = EditText(this).apply {
            hint = if (modoNota) "O que você quer anotar?" else "Pergunte ou pesquise…"
            setHintTextColor(Color.parseColor("#80F3E7D3"))
            setTextColor(Color.parseColor("#F3E7D3"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            minLines = if (modoNota) 3 else 1
            maxLines = 6
            imeOptions = EditorInfo.IME_ACTION_SEND
            setPadding(dp(16), dp(12), dp(16), dp(12))
            background = GradientDrawable().apply {
                cornerRadius = dp(20).toFloat()
                setColor(Color.parseColor("#FF282117"))
                setStroke(dp(1), Color.parseColor("#66E2AB47"))
            }
            setOnEditorActionListener { _, a, _ -> if (a == EditorInfo.IME_ACTION_SEND) { enviar(); true } else false }
        }
        val linha = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(10), 0, 0)
        }
        fun botao(icone: Int, desc: String, cheio: Boolean = false, acao: () -> Unit) = ImageButton(this).apply {
            setImageResource(icone)
            contentDescription = desc
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                if (cheio) colors = intArrayOf(Color.parseColor("#F5D48A"), Color.parseColor("#C8861E"))
                else setColor(Color.parseColor("#1FFFE6BE"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(46), dp(46)).apply { marginStart = dp(8) }
            setOnClickListener { acao() }
        }
        val espaco = View(this).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) }
        val abrirApp = TextView(this).apply {
            text = "Abrir o app"
            setTextColor(Color.parseColor("#B3F3E7D3"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(4), dp(8), dp(8), dp(8))
            setOnClickListener { abrirMain(null, null); finish() }
        }
        linha.addView(abrirApp)
        linha.addView(espaco)
        if (!modoNota) linha.addView(botao(R.drawable.w_ic_nota, "Salvar como nota") { salvarNota() })
        linha.addView(botao(R.drawable.w_ic_mic, "Falar") { falar() })
        linha.addView(botao(R.drawable.w_ic_enviar, if (modoNota) "Salvar nota" else "Enviar", cheio = true) { if (modoNota) salvarNota() else enviar() })

        cartao.addView(titulo)
        cartao.addView(caixa, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        cartao.addView(linha, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        raiz.addView(cartao, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
        setContentView(raiz)
        // respeita a barra de navegação embaixo
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(cartao) { v, ins ->
            val b = ins.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars() or androidx.core.view.WindowInsetsCompat.Type.ime())
            v.setPadding(dp(16), dp(14), dp(16), dp(16) + b.bottom)
            ins
        }

        intent.getStringExtra("texto")?.let { caixa.setText(it) }
        if (intent.action == ACAO_DITAR) falar()
        else caixa.post {
            caixa.requestFocus()
            (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(caixa, InputMethodManager.SHOW_IMPLICIT)
        }
    }

    private fun falar() {
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
            .putExtra(RecognizerIntent.EXTRA_PROMPT, if (modoNota) "Fale a nota" else "Fale sua pergunta")
        try {
            ouvir.launch(i)
        } catch (_: Throwable) {
            // sem reconhecedor do Android: o ditado do próprio AuGPT (Gemma)
            abrirMain("ditar", null)
            finish()
        }
    }

    private fun enviar() {
        val t = caixa.text.toString().trim()
        if (t.isEmpty()) return falar()
        abrirMain("perguntar", t)
        finish()
    }

    private fun salvarNota() {
        val t = caixa.text.toString().trim()
        if (t.isEmpty()) { Toast.makeText(this, "Escreva ou fale a nota", Toast.LENGTH_SHORT).show(); return }
        guardarNotaRapida(this, t)
        Toast.makeText(this, "Nota salva no AuGPT", Toast.LENGTH_SHORT).show()
        finish()
    }

    private fun abrirMain(tela: String?, texto: String?) {
        val i = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        tela?.let { i.putExtra("augptAbrir", it) }
        texto?.let { i.putExtra("augptTexto", it) }
        startActivity(i)
    }

    companion object {
        const val ACAO_DITAR = "com.d4v1k1ngg.augpt.DITAR"
        const val ACAO_NOTA = "com.d4v1k1ngg.augpt.NOTA"
        const val ACAO_FOTO = "com.d4v1k1ngg.augpt.FOTO"

        private fun prefs(ctx: Context) = ctx.getSharedPreferences("rapida", Context.MODE_PRIVATE)

        /** Nota feita sem abrir o app: fica na fila; o AuGPT importa ao abrir (notas.sincronizar). */
        fun guardarNotaRapida(ctx: Context, texto: String) {
            val a = try { JSONArray(prefs(ctx).getString("notas", "[]")) } catch (_: Throwable) { JSONArray() }
            a.put(JSONObject().put("texto", texto).put("em", System.currentTimeMillis()))
            prefs(ctx).edit().putString("notas", a.toString()).apply()
        }

        fun tirarNotasRapidas(ctx: Context): JSONArray {
            val s = prefs(ctx).getString("notas", "[]") ?: "[]"
            prefs(ctx).edit().putString("notas", "[]").apply()
            return try { JSONArray(s) } catch (_: Throwable) { JSONArray() }
        }

        fun intent(ctx: Context, acao: String? = null) = Intent(ctx, RapidaActivity::class.java).apply {
            acao?.let { action = it }
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        }
    }
}

/** Widget da tela inicial: perguntar, falar, nota, foto, nova conversa e os próximos lembretes. */
class WidgetAuGPT : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, gerenciador: AppWidgetManager, ids: IntArray) {
        desenhar(ctx, gerenciador, ids)
    }

    companion object {
        private fun pi(ctx: Context, req: Int, i: Intent) = PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        private fun main(ctx: Context, tela: String) = Intent(ctx, MainActivity::class.java).putExtra("augptAbrir", tela)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)

        fun atualizar(ctx: Context) {
            val g = AppWidgetManager.getInstance(ctx)
            val ids = g.getAppWidgetIds(ComponentName(ctx, WidgetAuGPT::class.java))
            if (ids.isNotEmpty()) desenhar(ctx, g, ids)
        }

        private fun textoLembretes(ctx: Context): String {
            val agora = System.currentTimeMillis()
            val prox = Lembretes.lista(ctx).filter { it.optString("tipo") == "lembrete" && it.optLong("quando") >= agora - 60_000 }
                .sortedBy { it.optLong("quando") }.take(3)
            if (prox.isEmpty()) return "Sem lembretes próximos"
            val hoje = Calendar.getInstance()
            val hora = SimpleDateFormat("HH:mm", Locale("pt", "BR"))
            val dia = SimpleDateFormat("EEE d/MM", Locale("pt", "BR"))
            return prox.joinToString("\n") {
                val q = it.optLong("quando")
                val c = Calendar.getInstance().apply { timeInMillis = q }
                val quando = when {
                    c.get(Calendar.YEAR) == hoje.get(Calendar.YEAR) && c.get(Calendar.DAY_OF_YEAR) == hoje.get(Calendar.DAY_OF_YEAR) -> hora.format(q)
                    c.get(Calendar.YEAR) == hoje.get(Calendar.YEAR) && c.get(Calendar.DAY_OF_YEAR) == hoje.get(Calendar.DAY_OF_YEAR) + 1 -> "amanhã ${hora.format(q)}"
                    else -> "${dia.format(q)} ${hora.format(q)}"
                }
                "⏰ $quando  ${it.optString("titulo")}"
            }
        }

        fun desenhar(ctx: Context, g: AppWidgetManager, ids: IntArray) {
            val v = RemoteViews(ctx.packageName, R.layout.widget_augpt)
            v.setOnClickPendingIntent(R.id.w_perguntar, pi(ctx, 101, RapidaActivity.intent(ctx)))
            v.setOnClickPendingIntent(R.id.w_ditar, pi(ctx, 102, RapidaActivity.intent(ctx, RapidaActivity.ACAO_DITAR)))
            v.setOnClickPendingIntent(R.id.w_nota, pi(ctx, 103, RapidaActivity.intent(ctx, RapidaActivity.ACAO_NOTA)))
            v.setOnClickPendingIntent(R.id.w_foto, pi(ctx, 104, main(ctx, "foto")))
            v.setOnClickPendingIntent(R.id.w_nova, pi(ctx, 105, main(ctx, "nova")))
            v.setOnClickPendingIntent(R.id.w_lembretes, pi(ctx, 106, main(ctx, "notas")))
            v.setTextViewText(R.id.w_lembretes, textoLembretes(ctx))
            g.updateAppWidget(ids, v)
        }
    }
}

/** Bloco "AuGPT" nas configurações rápidas (puxar a barra de notificações): abre a janelinha. */
class BlocoAuGPT : TileService() {
    override fun onClick() {
        super.onClick()
        val i = RapidaActivity.intent(this)
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 107, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        } else {
            @Suppress("DEPRECATION", "StartActivityAndCollapseDeprecated")
            startActivityAndCollapse(i)
        }
    }
}
