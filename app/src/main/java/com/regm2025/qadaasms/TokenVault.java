package com.regm2025.qadaasms;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.ByteBuffer;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class TokenVault {
    private static final String STORE="AndroidKeyStore";
    private static final String ALIAS="qadaa_sms_device_token";
    private static final String PREFS="qadaa_secure";
    private static SecretKey key() throws Exception {
        KeyStore ks=KeyStore.getInstance(STORE); ks.load(null);
        if(ks.containsAlias(ALIAS)) return (SecretKey)ks.getKey(ALIAS,null);
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,STORE);
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true).build());
        return gen.generateKey();
    }
    static void save(Context c,String token) throws Exception {
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE,key());
        byte[] encrypted=cipher.doFinal(token.getBytes("UTF-8"));
        ByteBuffer data=ByteBuffer.allocate(4+cipher.getIV().length+encrypted.length).putInt(cipher.getIV().length).put(cipher.getIV()).put(encrypted);
        c.getSharedPreferences(PREFS,0).edit().putString("token",Base64.encodeToString(data.array(),Base64.NO_WRAP)).apply();
    }
    static String get(Context c) throws Exception {
        String raw=c.getSharedPreferences(PREFS,0).getString("token","");
        if(raw.isEmpty()) return "";
        ByteBuffer data=ByteBuffer.wrap(Base64.decode(raw,Base64.NO_WRAP)); int n=data.getInt(); byte[] iv=new byte[n];data.get(iv);byte[] encrypted=new byte[data.remaining()];data.get(encrypted);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,iv));
        return new String(cipher.doFinal(encrypted),"UTF-8");
    }
    static void clear(Context c) { c.getSharedPreferences(PREFS,0).edit().remove("token").apply(); }
}
