package com.d4v1k1ngg.augpt;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // plugin próprio do AuGPT (Termux + LiteRT-LM); precisa ser registrado antes do super.onCreate
        registerPlugin(AuGPTNativo.class);
        registerPlugin(AuGPTSistema.class);
        registerPlugin(AuGPTCelular.class);
        registerPlugin(AuGPTFerramentas.class);
        registerPlugin(AuGPTJarvis.class);
        prepararVoz(getIntent());
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        prepararVoz(intent);
        super.onNewIntent(intent);
    }

    /** Botão do fone / comando de voz → modo voz; por cima da tela de bloqueio quando veio do assistente. */
    private void prepararVoz(Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_VOICE_COMMAND.equals(intent.getAction())) {
            intent.setAction(null);
            intent.putExtra("augptAbrir", "voz");
            intent.putExtra("augptTexto", "fone");
            intent.putExtra("augptSobreBloqueio", Assistente.INSTANCE.bloqueado(this));
        }
        Assistente.aplicarBloqueio(this, intent);
    }
}
