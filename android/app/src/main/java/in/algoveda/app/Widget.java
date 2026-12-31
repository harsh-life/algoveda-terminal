package in.algoveda.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** The home screen card: account value and what today has made. */
public class Widget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        draw(c);
        Alerts.apply(c);
    }

    @Override
    public void onDisabled(Context c) {
        Alerts.apply(c);
    }

    static boolean placed(Context c) {
        return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, Widget.class)).length > 0;
    }

    /** Keeps the newest figures; today is NaN while there is no price from today. */
    static void set(Context c, double value, double today) {
        Alerts.store(c).edit().putString("wValue", String.valueOf(value)).putString("wToday", String.valueOf(today))
                .putString("wAt", new SimpleDateFormat("d MMM, HH:mm", Locale.US).format(new Date())).apply();
        draw(c);
    }

    static void draw(Context c) {
        AppWidgetManager manager = AppWidgetManager.getInstance(c);
        int[] ids = manager.getAppWidgetIds(new ComponentName(c, Widget.class));
        if (ids.length == 0) return;
        SharedPreferences p = Alerts.store(c);
        boolean hi = Alerts.hindi(c), hide = Alerts.settings(c).optBoolean("hide");
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        v.setTextViewText(R.id.w_label, hi ? "खाते की कीमत" : "Account value");
        String value = p.getString("wValue", null);
        if (value == null) {
            v.setTextViewText(R.id.w_value, "Algoveda");
            v.setTextViewText(R.id.w_today, hi ? "साइन इन करने के लिए खोलें" : "Open to sign in");
            v.setTextColor(R.id.w_today, 0xff8b8d91);
            v.setTextViewText(R.id.w_at, "");
        } else {
            double today = Double.parseDouble(p.getString("wToday", "NaN"));
            v.setTextViewText(R.id.w_value, hide ? "₹ ••••" : Alerts.rupees(Double.parseDouble(value), 0));
            String line = Double.isNaN(today) ? (hi ? "आज के भाव नहीं" : "No prices today")
                    : (hi ? "आज " : "Today ") + (hide ? "₹ ••••" : (today >= 0 ? "+" : "") + Alerts.rupees(today, 0));
            v.setTextViewText(R.id.w_today, line);
            v.setTextColor(R.id.w_today, Double.isNaN(today) ? 0xff8b8d91 : today >= 0 ? 0xff3fb97f : 0xffe8605a);
            v.setTextViewText(R.id.w_at, p.getString("wAt", ""));
        }
        v.setOnClickPendingIntent(R.id.w_root, Alerts.openApp(c, null));
        manager.updateAppWidget(ids, v);
    }
}
