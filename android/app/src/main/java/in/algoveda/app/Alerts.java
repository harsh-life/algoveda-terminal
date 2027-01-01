package in.algoveda.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.DecimalFormat;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Scanner;
import java.util.TimeZone;

/**
 * Looks at the online account while the app is closed and tells the phone what changed. The phone only reads and
 * reports here: orders are filled by the database whether or not anything is checking.
 */
final class Alerts {
    private static final String NEWS = "news", TRADES = "trades", PRICES = "prices";
    static final String QUIET = "watching";

    static SharedPreferences store(Context c) {
        return c.getSharedPreferences("alerts", Context.MODE_PRIVATE);
    }

    static JSONObject settings(Context c) {
        try {
            return new JSONObject(store(c).getString("settings", "{}"));
        } catch (Exception broken) {
            return new JSONObject();
        }
    }

    static boolean signedIn(Context c) {
        return store(c).getString("refresh", null) != null;
    }

    static boolean hindi(Context c) {
        return "hi".equals(settings(c).optString("lang"));
    }

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager m = c.getSystemService(NotificationManager.class);
        boolean hi = hindi(c);
        m.createNotificationChannel(new NotificationChannel(TRADES, hi ? "ऑर्डर" : "Orders", NotificationManager.IMPORTANCE_HIGH));
        m.createNotificationChannel(new NotificationChannel(PRICES, hi ? "भाव" : "Prices", NotificationManager.IMPORTANCE_HIGH));
        m.createNotificationChannel(new NotificationChannel(NEWS, hi ? "ख़बरें और सार" : "News and summaries", NotificationManager.IMPORTANCE_DEFAULT));
        m.createNotificationChannel(new NotificationChannel(QUIET, hi ? "तुरंत सूचना" : "Instant alerts", NotificationManager.IMPORTANCE_LOW));
    }

    static Notification.Builder builder(Context c, String channel) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, channel) : new Notification.Builder(c);
        return b.setSmallIcon(R.drawable.ic_stat).setColor(0xffe2a23a);
    }

    static PendingIntent openApp(Context c, String symbol) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (symbol != null) i.putExtra("symbol", symbol);
        return PendingIntent.getActivity(c, symbol == null ? 0 : symbol.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void tell(Context c, String channel, String key, String title, String text, String symbol) {
        channels(c);
        NotificationManager m = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        m.notify(key.hashCode(), builder(c, channel).setContentTitle(title).setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text)).setContentIntent(openApp(c, symbol)).setAutoCancel(true).build());
    }

    /** Starts or stops the checking to match the settings. */
    static void apply(Context c) {
        JSONObject s = settings(c);
        boolean on = signedIn(c) && s.optBoolean("on", true);
        Widget.draw(c);
        JobScheduler jobs = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        // the home screen card needs the check too, even with notifications off
        if (on || (signedIn(c) && Widget.placed(c))) {
            try {
                if (jobs.getPendingJob(1) == null) {
                    jobs.schedule(new JobInfo.Builder(1, new ComponentName(c, AlertJob.class))
                            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15 * 60 * 1000L).setPersisted(true).build());
                }
            } catch (Exception refused) {
                // the app must still open when a phone will not schedule the check
                Log.w("Algoveda", "background check not scheduled", refused);
            }
        } else {
            jobs.cancel(1);
        }
        Intent service = new Intent(c, LiveService.class);
        try {
            if (on && s.optBoolean("instant")) {
                if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(service);
                else c.startService(service);
            } else {
                c.stopService(service);
            }
        } catch (Exception notNow) {
            // Android refuses to start it from the background at some moments; opening the app starts it
        }
    }

    static boolean marketHours(Context c) {
        Calendar now = Calendar.getInstance(TimeZone.getTimeZone("Asia/Kolkata"));
        int day = now.get(Calendar.DAY_OF_WEEK), minute = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        boolean shut = store(c).getString("shut", "").contains(format("yyyy-MM-dd", now.getTimeZone()));
        return !shut && day != Calendar.SATURDAY && day != Calendar.SUNDAY && minute >= 540 && minute <= 945;
    }

    private static String format(String pattern, TimeZone zone) {
        SimpleDateFormat f = new SimpleDateFormat(pattern, Locale.US);
        f.setTimeZone(zone);
        return f.format(new Date());
    }

    static String rupees(double v, int places) {
        DecimalFormat f = new DecimalFormat(places == 0 ? "#,##0" : "#,##0.00");
        return (v < 0 ? "−₹" : "₹") + f.format(Math.abs(v));
    }

    /* ---------- the database ---------- */

    private static String send(String address, String key, String token, String body) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(address).openConnection();
        h.setConnectTimeout(20000);
        h.setReadTimeout(30000);
        h.setRequestProperty("apikey", key);
        h.setRequestProperty("Content-Type", "application/json");
        if (token != null) h.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            h.setRequestMethod("POST");
            h.setDoOutput(true);
            try (OutputStream out = h.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
        }
        int status = h.getResponseCode();
        if (status >= 300) throw new Refused(status);
        try (InputStream in = h.getInputStream(); Scanner all = new Scanner(in, "UTF-8").useDelimiter("\\A")) {
            return all.hasNext() ? all.next() : "";
        } finally {
            h.disconnect();
        }
    }

    private static final class Refused extends Exception {
        final int status;

        Refused(int status) {
            super("HTTP " + status);
            this.status = status;
        }
    }

    private static final class Db {
        final String url, key, token;

        Db(Context c) throws Exception {
            SharedPreferences p = store(c);
            long who = p.getLong("who", 0);
            url = p.getString("url", "");
            key = p.getString("key", "");
            String kept = p.getString("access", null);
            if (kept != null && p.getLong("until", 0) > System.currentTimeMillis()) {
                token = kept;
                return;
            }
            JSONObject a = new JSONObject(send(url + "/auth/v1/token?grant_type=refresh_token", key, null,
                    new JSONObject().put("refresh_token", p.getString("refresh", "")).toString()));
            token = a.getString("access_token");
            // the refresh token works once: the new one is written down before anything else
            p.edit().putString("refresh", a.getString("refresh_token")).putString("access", token)
                    .putLong("until", System.currentTimeMillis() + (a.optLong("expires_in", 3600) - 120) * 1000).commit();
            // signed out while the answer was on its way: nothing of it is kept
            if (p.getLong("who", 0) != who) {
                p.edit().remove("refresh").remove("access").commit();
                throw new Exception("signed out");
            }
        }

        JSONArray rows(String path) throws Exception {
            return new JSONArray(send(url + "/rest/v1/" + path, key, token, null));
        }

        String call(String function, JSONObject args) throws Exception {
            return send(url + "/rest/v1/rpc/" + function, key, token, args.toString());
        }
    }

    /** The newest filing or headline of the last day, on its own line under a big move; empty when there is none. */
    private static String latest(Db db, String symbol) {
        try {
            JSONArray items = new JSONArray(db.call("stock_why", new JSONObject().put("s", symbol)));
            SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            iso.setTimeZone(TimeZone.getTimeZone("UTC"));
            String since = iso.format(new Date(System.currentTimeMillis() - 24 * 3600000L));
            for (int i = 0; i < items.length(); i++) {
                // filings come first in the list
                if (items.getJSONObject(i).getString("at").compareTo(since) > 0) return "\n" + items.getJSONObject(i).getString("title");
            }
        } catch (Exception none) {
            // the move is still announced
        }
        return "";
    }

    /* ---------- the check ---------- */

    static synchronized void check(Context c) {
        JSONObject s = settings(c);
        if (!signedIn(c) || (!s.optBoolean("on", true) && !Widget.placed(c))) return;
        try {
            if (!s.optBoolean("on", true)) {
                // only the home screen card wants figures: nothing is announced
                String lang = s.optString("lang");
                s = new JSONObject("{\"picks\":false,\"fills\":false,\"moves\":false,\"news\":false,\"daily\":false,\"lists\":false,\"events\":false}").put("lang", lang);
            }
            look(c, s, new Db(c));
        } catch (Refused r) {
            if (r.status == 400 || r.status == 401) {
                // the saved sign-in has ended: say so once and stop
                store(c).edit().remove("refresh").remove("access").commit();
                tell(c, NEWS, "signin", "Algoveda", hindi(c) ? "सूचनाएँ चालू रखने के लिए दोबारा साइन इन करें।" : "Sign in again to keep getting alerts.", null);
                apply(c);
            }
        } catch (Exception offline) {
            // no connection or a slow answer: the next check tries again
        }
    }

    private static void look(Context c, JSONObject s, Db db) throws Exception {
        SharedPreferences p = store(c);
        SharedPreferences.Editor save = p.edit();
        long who = p.getLong("who", 0);
        try {
            announce(c, s, db, p, save);
        } finally {
            // what has been announced is written down even when a later question fails, so that it is not said again;
            // not after a sign-out, which would put one account's notes into the next one's
            if (p.getLong("who", 0) == who && signedIn(c)) save.apply();
        }
    }

    private static void announce(Context c, JSONObject s, Db db, SharedPreferences p, SharedPreferences.Editor save) throws Exception {
        boolean hi = hindi(c);
        TimeZone ist = TimeZone.getTimeZone("Asia/Kolkata");
        String today = format("yyyy-MM-dd", ist);

        if (!today.equals(p.getString("holidaysRead", ""))) {
            try {
                JSONArray shut = db.rows("market_holidays?select=day&day=gte." + today);
                save.putString("shut", shut.toString()).putString("holidaysRead", today);
            } catch (Exception later) {
                // tried again at the next check
            }
        }
        if (marketHours(c)) {
            try {
                db.call("paper_refresh", new JSONObject());
            } catch (Exception slow) {
                // the database refreshes by itself every minute as well
            }
        }

        JSONArray orders = db.rows("paper_orders?select=id,symbol,side,qty,price,status,note&order=id.desc&limit=1000");
        String seenText = p.getString("seen", null);
        JSONObject seen = seenText == null ? new JSONObject() : new JSONObject(seenText);
        Map<String, Integer> held = new HashMap<>();
        for (int i = 0; i < orders.length(); i++) {
            JSONObject o = orders.getJSONObject(i);
            String symbol = o.getString("symbol"), status = o.getString("status"), id = String.valueOf(o.getLong("id"));
            if (symbol.startsWith("US:")) continue;
            boolean filled = status.equals("filled"), buy = o.getString("side").equals("buy");
            int qty = o.getInt("qty");
            if (filled) held.put(symbol, (held.containsKey(symbol) ? held.get(symbol) : 0) + (buy ? qty : -qty));
            if ((filled || status.equals("rejected")) && !seen.has(id)) {
                seen.put(id, 1);
                if (seenText != null && s.optBoolean("fills", true) && filled && o.optDouble("price", -1) == 0) {
                    // shares added by a split or bonus, not a purchase
                    tell(c, TRADES, "order" + id, symbol + (hi ? ": " + qty + " शेयर जुड़े" : ": " + qty + " shares added"),
                            hi ? "स्प्लिट या बोनस के हिसाब से आपका खाता बदला गया। स्टॉप-लॉस और लक्ष्य भी।" : "Adjusted for a split or bonus issue, stop-loss and target included.", symbol);
                } else if (seenText != null && s.optBoolean("fills", true)) {
                    String price = rupees(o.optDouble("price", 0), 2);
                    String title = filled ? (hi ? symbol + (buy ? " ख़रीदा गया" : " बेचा गया") : (buy ? "Bought " : "Sold ") + symbol)
                            : (hi ? symbol + " का ऑर्डर नहीं हुआ" : symbol + " order not filled");
                    String text = filled ? (hi ? qty + " शेयर " + price + " पर" : qty + " at " + price) : o.optString("note");
                    tell(c, TRADES, "order" + id, title, text, symbol);
                }
            }
        }
        save.putString("seen", seen.toString());
        for (Iterator<Map.Entry<String, Integer>> it = held.entrySet().iterator(); it.hasNext(); ) {
            if (it.next().getValue() <= 0) it.remove();
        }

        Map<String, JSONObject> quotes = new HashMap<>();
        JSONArray q = db.rows("paper_quotes?select=symbol,price,prev,market_at");
        for (int i = 0; i < q.length(); i++) quotes.put(q.getJSONObject(i).getString("symbol"), q.getJSONObject(i));

        // price alerts the user set; each is sent once
        JSONArray alerts = s.optJSONArray("alerts");
        JSONArray fired = new JSONArray(p.getString("fired", "[]"));
        for (int i = 0; alerts != null && i < alerts.length() && i < 25; i++) {
            JSONObject a = alerts.getJSONObject(i);
            long id = a.getLong("id");
            boolean done = false;
            for (int k = 0; k < fired.length(); k++) done |= fired.getLong(k) == id;
            if (done) continue;
            String symbol = a.getString("s");
            double price;
            try {
                price = new JSONObject(db.call("paper_quote", new JSONObject().put("s", symbol))).getDouble("price");
            } catch (Exception noPrice) {
                continue;
            }
            boolean above = a.has("above") && price >= a.getDouble("above"), below = a.has("below") && price <= a.getDouble("below");
            if (above || below) {
                fired.put(id);
                String at = rupees(a.getDouble(above ? "above" : "below"), 2);
                tell(c, PRICES, "alert" + id, symbol + " " + rupees(price, 2),
                        hi ? at + (above ? " तक बढ़ गया" : " तक गिर गया") : (above ? "Rose to " : "Fell to ") + at, symbol);
            }
        }
        save.putString("fired", fired.toString());

        // big moves and the day's result, from today's prices only
        JSONObject moved = new JSONObject(p.getString("moved", "{}"));
        double change = 0, value = 0;
        boolean traded = false;
        for (Map.Entry<String, Integer> h : held.entrySet()) {
            JSONObject quote = quotes.get(h.getKey());
            if (quote == null) continue;
            double price = quote.optDouble("price", 0), prev = quote.optDouble("prev", 0);
            value += price * h.getValue();
            if (prev <= 0 || !quote.optString("market_at").startsWith(today)) continue;
            traded = true;
            double move = (price / prev - 1) * 100;
            String mark = today + (move > 0 ? "+" : "-");
            if (s.optBoolean("moves", true) && Math.abs(move) >= s.optDouble("movePct", 3) && !mark.equals(moved.optString(h.getKey()))) {
                moved.put(h.getKey(), mark);
                String pc = String.format(Locale.US, "%.1f%%", Math.abs(move));
                tell(c, PRICES, "move" + h.getKey(), h.getKey() + " " + (move > 0 ? "▲ " : "▼ ") + pc,
                        (hi ? "अभी " : "Now ") + rupees(price, 2) + " · " + h.getValue() + (hi ? " शेयर आपके पास" : " held") + latest(db, h.getKey()), h.getKey());
            }
        }
        save.putString("moved", moved.toString());

        // today is the whole account since the last close, so that sales and charges count
        JSONArray account = db.rows("paper_account?select=cash,start&id=eq.1");
        if (account.length() > 0) {
            double worth = value + account.getJSONObject(0).optDouble("cash", 0);
            JSONArray before = db.rows("paper_history?select=equity&market=eq.in&day=lt." + today + "&order=day.desc&limit=1");
            change = worth - (before.length() > 0 ? before.getJSONObject(0).getDouble("equity") : account.getJSONObject(0).optDouble("start", worth));
            Widget.set(c, worth, traded ? change : Double.NaN);
            value = worth;
        }

        List<String> mine = new ArrayList<>(held.keySet());
        JSONArray watch = db.rows("paper_watch?select=symbol");
        for (int i = 0; i < watch.length(); i++) mine.add(watch.getJSONObject(i).getString("symbol"));
        StringBuilder names = new StringBuilder();
        for (String symbol : mine) {
            if (symbol.startsWith("US:")) continue;
            if (names.length() > 0) names.append(',');
            names.append(URLEncoder.encode("\"" + symbol + "\"", "UTF-8"));
        }

        int hour = Calendar.getInstance(ist).get(Calendar.HOUR_OF_DAY);
        if (s.optBoolean("events", true) && names.length() > 0 && hour >= 8 && hour < 21) {
            SimpleDateFormat date = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            date.setTimeZone(ist);
            String tomorrow = date.format(new Date(System.currentTimeMillis() + 86400000L)), week = date.format(new Date(System.currentTimeMillis() + 7 * 86400000L));
            JSONArray events = db.rows("stock_events?symbol=in.(" + names + ")&day=gte." + today + "&day=lte." + week + "&order=day");
            JSONObject told = new JSONObject(p.getString("told", "{}"));
            for (int i = 0; i < events.length(); i++) {
                JSONObject e = events.getJSONObject(i);
                String kind = e.getString("kind"), symbol = e.getString("symbol"), day = e.getString("day"), key = symbol + day + kind;
                if (kind.equals("meeting") || kind.equals("other")) continue;
                // once when it comes within the week, and again the day before
                boolean soon = day.compareTo(tomorrow) <= 0;
                String stage = soon ? "soon" : "ahead";
                if (stage.equals(told.optString(key))) continue;
                told.put(key, stage);
                String when = day.equals(today) ? (hi ? "आज" : "today") : day.equals(tomorrow) ? (hi ? "कल" : "tomorrow") : new SimpleDateFormat("d MMM", Locale.US).format(date.parse(day));
                String what = kind.equals("results") ? (hi ? "नतीजे" : "results") : kind.equals("dividend") ? (hi ? "डिविडेंड" : "dividend")
                        : kind.equals("split") ? (hi ? "शेयर स्प्लिट" : "share split") : kind.equals("bonus") ? (hi ? "बोनस शेयर" : "bonus issue") : (hi ? "राइट्स" : "rights issue");
                String text = e.getString("detail");
                if (held.containsKey(symbol) && (kind.equals("split") || kind.equals("bonus"))) {
                    text += hi ? "\nउस दिन आपके शेयर, स्टॉप-लॉस और लक्ष्य अपने आप बदल दिए जाएँगे।" : "\nYour shares, stop-loss and target are adjusted by themselves on that day.";
                }
                tell(c, NEWS, "event" + key, symbol + ": " + what + " " + when, text, symbol);
            }
            save.putString("told", told.toString());
        }

        Calendar now = Calendar.getInstance(ist);
        if (s.optBoolean("daily", true) && traded && now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE) >= 940 && !today.equals(p.getString("daily", ""))) {
            save.putString("daily", today);
            tell(c, NEWS, "daily", (hi ? "आज: " : "Today: ") + (change >= 0 ? "+" : "") + rupees(change, 0),
                    (hi ? "खाते की कीमत " : "Your account is worth ") + rupees(value, 0), null);
        }

        // once each trading morning, when the computer has sent a list within the last day or two
        int minute = Calendar.getInstance(ist).get(Calendar.HOUR_OF_DAY) * 60 + Calendar.getInstance(ist).get(Calendar.MINUTE);
        int weekday = Calendar.getInstance(ist).get(Calendar.DAY_OF_WEEK);
        if (s.optBoolean("picks", true) && weekday != Calendar.SATURDAY && weekday != Calendar.SUNDAY && !p.getString("shut", "").contains(today)
                && minute >= 525 && minute < 780 && !today.equals(p.getString("picksDay", ""))) {
            SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            utc.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONArray sent = db.rows("site_snapshot?select=updated_at&id=eq.1");
            if (sent.length() > 0 && sent.getJSONObject(0).getString("updated_at").compareTo(utc.format(new Date(System.currentTimeMillis() - 40 * 3600000L))) > 0) {
                save.putString("picksDay", today);
                tell(c, NEWS, "picks", hi ? "आज के सुझाव तैयार हैं" : "Today's suggestions are ready", hi ? "ख़रीदने के लिए सुझाए शेयर देखने को खोलें।" : "Open to see the shares suggested to buy.", null);
            }
        }

        if (s.optBoolean("news", true)) {
            try {
                db.call("live_fresh", new JSONObject());
            } catch (Exception slow) {
                // read every quarter hour by the database anyway
            }
            SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
            iso.setTimeZone(TimeZone.getTimeZone("UTC"));
            String since = p.getString("newsSince", null);
            if (since == null) {
                save.putString("newsSince", iso.format(new Date()));
            } else if (names.length() > 0) {
                JSONArray news = db.rows("stock_news?symbol=in.(" + names + ")&at=gt." + URLEncoder.encode(since, "UTF-8") + "&select=symbol,at,title&order=at.desc&limit=4");
                for (int i = news.length() - 1; i >= 0; i--) {
                    JSONObject n = news.getJSONObject(i);
                    tell(c, NEWS, "news" + n.getString("title"), n.getString("symbol") + (hi ? " पर ख़बर" : " in the news"), n.getString("title"), n.getString("symbol"));
                }
                if (news.length() > 0) save.putString("newsSince", news.getJSONObject(0).getString("at"));
            }
        }

        if (s.optBoolean("lists", true)) {
            JSONArray snap = db.rows("site_snapshot?select=updated_at&id=eq.1");
            if (snap.length() > 0) {
                String at = snap.getJSONObject(0).getString("updated_at");
                String day = at.substring(0, 10), before = p.getString("listsDay", null);
                // the computer sends many times a day while it is on: once a day is enough to say
                if (before != null && !day.equals(before)) {
                    tell(c, NEWS, "lists", "Algoveda", hi ? "कंप्यूटर से नई सूचियाँ आ गई हैं।" : "New lists have arrived from your computer.", null);
                }
                save.putString("listsDay", day);
            }
        }
    }
}
