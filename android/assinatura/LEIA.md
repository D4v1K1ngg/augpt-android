# Assinatura do APK

- `augpt-release.jks` — chave oficial do AuGPT Android (RSA 4096). O arquivo é protegido pela senha,
  que **não** fica no repositório: ela vai no secret `ANDROID_KEYSTORE_SENHA` do GitHub
  (Settings → Secrets and variables → Actions). Guarde uma cópia da chave e da senha fora do GitHub:
  sem elas, uma versão nova não instala por cima da antiga.
- `augpt-teste.jks` — chave de teste (senha `augpt-teste`, pública). O CI usa esta quando o secret
  não existe, para que os APKs de teste também instalem um por cima do outro.

Trocar de uma chave para a outra exige desinstalar o app uma vez (o Android não aceita outra assinatura).
