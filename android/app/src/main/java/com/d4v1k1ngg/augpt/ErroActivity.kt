package com.d4v1k1ngg.augpt

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/** Tela de erro (roda no processo ":erro", então sobrevive mesmo se o app principal morrer). */
class ErroActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val texto = intent.getStringExtra("erro") ?: "Erro desconhecido"
        val d = resources.displayMetrics.density
        val pad = (16 * d).toInt()

        val raiz = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(13, 11, 8))
            setPadding(pad, pad * 3, pad, pad)
        }
        raiz.addView(TextView(this).apply {
            text = "O AuGPT fechou com um erro"
            textSize = 20f
            setTextColor(Color.rgb(245, 212, 138))
        })
        raiz.addView(TextView(this).apply {
            text = "Toque em Copiar e mande o texto para o Claude."
            textSize = 14f
            setTextColor(Color.rgb(154, 138, 112))
            setPadding(0, pad / 2, 0, pad)
        })
        raiz.addView(Button(this).apply {
            text = "Copiar erro"
            setOnClickListener {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Erro do AuGPT", texto))
                Toast.makeText(this@ErroActivity, "Copiado", Toast.LENGTH_SHORT).show()
            }
        })
        raiz.addView(ScrollView(this).apply {
            addView(TextView(this@ErroActivity).apply {
                text = texto
                textSize = 11f
                typeface = Typeface.MONOSPACE
                setTextColor(Color.rgb(241, 230, 211))
                setTextIsSelectable(true)
                setPadding(0, pad, 0, pad)
            })
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(raiz)
    }
}
