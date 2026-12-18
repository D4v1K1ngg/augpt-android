package com.d4v1k1ngg.augpt;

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
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
