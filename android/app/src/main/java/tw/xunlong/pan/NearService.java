package tw.xunlong.pan;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.speech.tts.TextToSpeech;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** 鎖螢幕時的接近提醒：前景服務持續收 GPS，進入距離就發通知、震動、語音。 */
public class NearService extends Service implements LocationListener {
    static final String CH_RUN = "near_run", CH_HIT = "near_hit";
    LocationManager lm;
    TextToSpeech tts;
    boolean ttsOk = false;
    JSONArray sites = new JSONArray();
    int radius = 2000;
    boolean voice = true;
    Location prev;
    float course = -1;
    int nid = 100;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CH_RUN, "接近提醒執行中", NotificationManager.IMPORTANCE_LOW));
            NotificationChannel hit = new NotificationChannel(CH_HIT, "接近穴場", NotificationManager.IMPORTANCE_HIGH);
            hit.enableVibration(true);
            hit.setVibrationPattern(new long[]{0, 400, 200, 400, 200, 400});
            nm.createNotificationChannel(hit);
        }
        Notification n = builder(CH_RUN).setContentTitle("尋龍盤：接近提醒執行中").setContentText("鎖螢幕也會提醒。要關閉請到 app 的「穴位」取消勾選。").setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, 8 /* FOREGROUND_SERVICE_TYPE_LOCATION */); else startForeground(1, n);
        load();
        if (lm == null) {
            lm = (LocationManager) getSystemService(LOCATION_SERVICE);
            try { lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 4000, 15, this); } catch (SecurityException e) { stopSelf(); }
            try { lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 10000, 50, this); } catch (Exception e) { }
        }
        if (tts == null) tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            public void onInit(int st) { if (st == TextToSpeech.SUCCESS) { tts.setLanguage(Locale.TAIWAN); ttsOk = true; } }
        });
        return START_STICKY;
    }

    Notification.Builder builder(String ch) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, ch) : new Notification.Builder(this);
        Intent open = new Intent(this, Main.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        return b.setSmallIcon(android.R.drawable.ic_dialog_map).setContentIntent(pi);
    }

    void load() {
        try {
            InputStream is = openFileInput("near_sites.json");
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[65536]; int r;
            while ((r = is.read(buf)) > 0) bo.write(buf, 0, r);
            is.close();
            sites = new JSONArray(bo.toString("UTF-8"));
        } catch (Exception e) { sites = new JSONArray(); }
        SharedPreferences p = getSharedPreferences("near", MODE_PRIVATE);
        radius = p.getInt("radius", 2000);
        voice = p.getBoolean("voice", true);
    }

    static synchronized boolean mark(Context c, String key) {
        SharedPreferences p = c.getSharedPreferences("near", MODE_PRIVATE);
        try {
            JSONObject seen = new JSONObject(p.getString("seen", "{}"));
            long now = System.currentTimeMillis();
            if (now - seen.optLong(key, 0) < 12L * 3600 * 1000) return false;
            seen.put(key, now);
            p.edit().putString("seen", seen.toString()).apply();
            return true;
        } catch (Exception e) { return false; }
    }

    static final String[] DIR8 = {"北", "東北", "東", "東南", "南", "西南", "西", "西北"};
    static final String[] HUM8 = {"前方", "右前方", "右手邊", "剛經過，在你的右後方", "剛經過，在你的後方", "剛經過，在你的左後方", "左手邊", "左前方"};
    long lastSay = 0;
    static final String[] REL8 = {"前方", "右前方", "右方", "右後方", "後方", "左後方", "左方", "左前方"};
    static String fmt(float d) { return d >= 1000 ? String.format(Locale.US, "%.1f 公里", d / 1000) : (Math.round(d / 10) * 10) + " 公尺"; }

    @Override
    public void onLocationChanged(Location me) {
        if (me.hasBearing() && me.hasSpeed() && me.getSpeed() > 1.5f) course = me.getBearing();
        else if (prev != null && prev.distanceTo(me) > 25) course = prev.bearingTo(me);
        if (prev == null || prev.distanceTo(me) > 25) prev = me;
        if (Main.visible) return; // app 在畫面上時由網頁負責提醒
        float[] res = new float[2];
        int bestI = -1; float bestD = Float.MAX_VALUE;
        for (int i = 0; i < sites.length(); i++) {
            JSONObject s = sites.optJSONObject(i); if (s == null) continue;
            Location.distanceBetween(me.getLatitude(), me.getLongitude(), s.optDouble("lat"), s.optDouble("lon"), res);
            if (res[0] <= radius && res[0] < bestD) {
                SharedPreferences p = getSharedPreferences("near", MODE_PRIVATE);
                try { if (System.currentTimeMillis() - new JSONObject(p.getString("seen", "{}")).optLong(s.optString("k"), 0) < 12L * 3600 * 1000) continue; } catch (Exception e) { }
                bestD = res[0]; bestI = i;
            }
        }
        if (bestI < 0) return;
        JSONObject s = sites.optJSONObject(bestI);
        if (!mark(this, s.optString("k"))) return;
        Location.distanceBetween(me.getLatitude(), me.getLongitude(), s.optDouble("lat"), s.optDouble("lon"), res);
        float az = (res[1] + 360) % 360;
        String dir = course >= 0 ? REL8[Math.round(((az - course) % 360 + 360) % 360 / 45) % 8] : DIR8[Math.round(az / 45) % 8] + "方";
        String typ = s.optString("t", "候選穴場");
        String title = typ + " " + s.optString("n");
        String text = dir + " " + fmt(res[0]) + "（" + DIR8[Math.round(az / 45) % 8] + " " + Math.round(az) + "°）" + (s.optString("x").length() > 0 ? "｜" + s.optString("x") : "");
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        Notification.Builder b = builder(CH_HIT).setContentTitle("尋龍盤：" + title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true).setPriority(Notification.PRIORITY_HIGH).setVibrate(new long[]{0, 400, 200, 400, 200, 400});
        nm.notify(nid++, b.build());
        // 口語句子由網頁組好（{dir}、{dist} 現場代入）；舊資料沒有就用簡短版
        String human = course >= 0 ? HUM8[Math.round(((az - course) % 360 + 360) % 360 / 45) % 8] : "在你的" + DIR8[Math.round(az / 45) % 8] + "方";
        String v = s.optString("v");
        String line = v.length() > 0 ? v.replace("{dir}", human).replace("{dist}", fmt(res[0])) : human + "，大約 " + fmt(res[0]) + "，有" + typ + "，" + s.optString("n");
        long now = System.currentTimeMillis();
        if (voice && ttsOk && now - lastSay > 180000) { lastSay = now; tts.speak(line, TextToSpeech.QUEUE_FLUSH, null, "near"); }
    }

    @Override public void onStatusChanged(String p, int s, Bundle b) { }
    @Override public void onProviderEnabled(String p) { }
    @Override public void onProviderDisabled(String p) { }

    @Override
    public void onDestroy() {
        if (lm != null) lm.removeUpdates(this);
        if (tts != null) tts.shutdown();
        super.onDestroy();
    }
}
