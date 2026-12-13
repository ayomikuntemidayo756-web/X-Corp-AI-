package com.xcorp.ai;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Settings;
import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.widget.*;

import java.util.HashSet;
import java.util.Set;

public class MainActivity extends Activity {
    private static final String PREF = "xcorp";
    private EditText contactInput, endpointInput;
    private LinearLayout contactsBox;
    private TextView status;
    private Switch automationSwitch;

    @Override public void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().getDecorView().setSystemUiVisibility(0);
        buildUi();
        refreshContacts();
    }

    private TextView text(String s, int size, int color) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(size); t.setTextColor(color);
        return t;
    }

    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(28, 36, 28, 36);
        page.setBackgroundColor(Color.rgb(8,13,24));
        scroll.addView(page);

        TextView brand = text("✦  X-CORP AI", 27, Color.rgb(110,247,210));
        brand.setTypeface(null, 1); page.addView(brand);
        TextView subtitle = text("PERSONAL WHATSAPP INTELLIGENCE", 11, 0xFF8EA3BC);
        subtitle.setPadding(0, 5, 0, 22); page.addView(subtitle);

        TextView hero = text("Your conversations.\nYour control. AI assistance.", 24, Color.WHITE);
        hero.setTypeface(null, 1); page.addView(hero);
        TextView note = text("Works alongside your existing WhatsApp account using Android notification access.", 14, 0xFF9EADC0);
        note.setPadding(0, 10, 0, 22); page.addView(note);

        status = text("● Notification access status: check below", 13, 0xFF6EF7D2);
        page.addView(status);
        Button permission = button("ENABLE NOTIFICATION ACCESS");
        permission.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        page.addView(permission);

        TextView section = text("AUTOMATION CONTROL", 13, 0xFF6EF7D2);
        section.setPadding(0, 26, 0, 8); page.addView(section);
        automationSwitch = new Switch(this);
        automationSwitch.setText("Enable replies for approved contacts");
        automationSwitch.setTextColor(Color.WHITE);
        automationSwitch.setChecked(getSharedPreferences("xcorp", MODE_PRIVATE).getBoolean("enabled", false));
        automationSwitch.setOnCheckedChangeListener((v, checked) ->
            getSharedPreferences("xcorp", MODE_PRIVATE).edit().putBoolean("enabled", checked).apply());
        page.addView(automationSwitch);

        TextView contactsTitle = text("APPROVED CONTACTS", 13, 0xFF6EF7D2);
        contactsTitle.setPadding(0, 24, 0, 8); page.addView(contactsTitle);
        contactInput = new EditText(this);
        contactInput.setSingleLine(true); contactInput.setHint("Exact WhatsApp notification name");
        contactInput.setHintTextColor(0xFF718096); contactInput.setTextColor(Color.WHITE);
        contactInput.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xFF456078));
        page.addView(contactInput);
        Button add = button("ADD CONTACT");
        add.setOnClickListener(v -> addContact()); page.addView(add);
        contactsBox = new LinearLayout(this);
        contactsBox.setOrientation(LinearLayout.VERTICAL);
        contactsBox.setPadding(0, 8, 0, 0); page.addView(contactsBox);

        TextView backendTitle = text("AI REPLY SERVICE", 13, 0xFF6EF7D2);
        backendTitle.setPadding(0, 24, 0, 8); page.addView(backendTitle);
        endpointInput = new EditText(this);
        endpointInput.setSingleLine(true);
        endpointInput.setHint("HTTPS endpoint supplied by your AI backend");
        endpointInput.setHintTextColor(0xFF718096); endpointInput.setTextColor(Color.WHITE);
        endpointInput.setText(getSharedPreferences("xcorp", MODE_PRIVATE).getString("endpoint", ""));
        endpointInput.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xFF456078));
        page.addView(endpointInput);
        Button save = button("SAVE AI ENDPOINT");
        save.setOnClickListener(v -> {
            getSharedPreferences("xcorp", MODE_PRIVATE).edit().putString("endpoint", endpointInput.getText().toString().trim()).apply();
            Toast.makeText(this, "Endpoint saved", Toast.LENGTH_SHORT).show();
        });
        page.addView(save);

        TextView footer = text("Privacy-first prototype • No chat-history scraping • No hidden sending", 12, 0xFF718096);
        footer.setPadding(0, 28, 0, 8); page.addView(footer);
        setContentView(scroll);
    }

    private Button button(String label) {
        Button b = new Button(this); b.setText(label); b.setTextColor(0xFF07131C);
        b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xFF6EF7D2));
        return b;
    }

    private void addContact() {
        String n = contactInput.getText().toString().trim();
        if (n.isEmpty()) return;
        Set<String> s = getSharedPreferences("xcorp", MODE_PRIVATE).getStringSet("contacts", new HashSet<>());
        s = new HashSet<>(s); s.add(n);
        getSharedPreferences("xcorp", MODE_PRIVATE).edit().putStringSet("contacts", s).apply();
        contactInput.setText(""); refreshContacts();
    }

    private void refreshContacts() {
        if (contactsBox == null) return;
        contactsBox.removeAllViews();
        Set<String> s = getSharedPreferences("xcorp", MODE_PRIVATE).getStringSet("contacts", new HashSet<>());
        for (String name : s) {
            TextView row = text("• " + name, 15, Color.WHITE);
            row.setPadding(4, 8, 4, 8); contactsBox.addView(row);
        }
        if (s.isEmpty()) contactsBox.addView(text("No contacts approved yet.", 13, 0xFF718096));
    }

    @Override protected void onResume() {
        super.onResume();
        boolean granted = false;
        String enabled = android.provider.Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        if (enabled != null) granted = enabled.contains(getPackageName());
        if (status != null) status.setText(granted ? "● Notification access: ENABLED" : "● Notification access: NOT ENABLED");
    }
}
