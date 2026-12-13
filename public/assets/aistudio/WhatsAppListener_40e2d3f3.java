package com.xcorp.ai;

import android.app.Notification;
import android.app.RemoteInput;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.content.Intent;
import android.content.SharedPreferences;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class WhatsAppListener extends NotificationListenerService {
    private static final String WHATSAPP = "com.whatsapp";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override public void onNotificationPosted(StatusBarNotification sbn) {
        if (!WHATSAPP.equals(sbn.getPackageName())) return;
        SharedPreferences p = getSharedPreferences("xcorp", MODE_PRIVATE);
        if (!p.getBoolean("enabled", false)) return;

        Bundle extras = sbn.getNotification().extras;
        if (extras == null) return;
        String sender = extras.getString(Notification.EXTRA_TITLE, "");
        CharSequence bodyCs = extras.getCharSequence(Notification.EXTRA_TEXT);
        if (sender == null || bodyCs == null) return;
        String body = bodyCs.toString().trim();
        if (body.isEmpty()) return;

        Set<String> approved = p.getStringSet("contacts", java.util.Collections.emptySet());
        if (approved == null || !approved.contains(sender)) return;
        String endpoint = p.getString("endpoint", "").trim();
        if (endpoint.isEmpty()) return;

        Notification.Action replyAction = findReplyAction(sbn.getNotification());
        if (replyAction == null || replyAction.getRemoteInputs() == null) return;

        worker.execute(() -> {
            try {
                String reply = requestReply(endpoint, sender, body);
                if (reply == null || reply.trim().isEmpty()) return;
                sendReply(sbn, replyAction, reply.trim());
            } catch (Exception ignored) {
                // Fail closed: no reply is sent if the AI service fails.
            }
        });
    }

    private Notification.Action findReplyAction(Notification n) {
        if (n.actions == null) return null;
        for (Notification.Action a : n.actions) {
            if (a.getRemoteInputs() != null && a.getRemoteInputs().length > 0) return a;
        }
        return null;
    }

    private String requestReply(String endpoint, String sender, String message) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(endpoint).openConnection();
        c.setRequestMethod("POST"); c.setConnectTimeout(10000); c.setReadTimeout(15000);
        c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        JSONObject payload = new JSONObject();
        payload.put("contact", sender); payload.put("message", message);
        try (OutputStream os = c.getOutputStream()) {
            os.write(payload.toString().getBytes(StandardCharsets.UTF_8));
        }
        int code = c.getResponseCode();
        InputStream in = code >= 200 && code < 300 ? c.getInputStream() : c.getErrorStream();
        if (in == null) return null;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[2048]; int len;
        while ((len = in.read(buf)) > 0) out.write(buf, 0, len);
        c.disconnect();
        if (code < 200 || code >= 300) return null;
        return new JSONObject(out.toString("UTF-8")).optString("reply", null);
    }

    private void sendReply(StatusBarNotification sbn, Notification.Action action, String message) throws Exception {
        RemoteInput[] inputs = action.getRemoteInputs();
        if (inputs == null || inputs.length == 0) return;
        Intent fillIn = new Intent();
        Bundle results = new Bundle();
        results.putCharSequence(inputs[0].getResultKey(), message);
        RemoteInput.addResultsToIntent(inputs, fillIn, results);
        action.actionIntent.send(this, 0, fillIn);
    }
}
