package in.algoveda.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.system.Os;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * A small Linux inside the app, so that the computer's own scripts run on the phone unchanged. PRoot (GPL-2, from
 * Termux) lets an ordinary app use it without root; it and its two libraries are the app's native libraries. The
 * system is downloaded once from the app's releases. The user's own files are kept beside it, so that a new system
 * never touches them.
 */
final class Engine {
    static final int PORT = 4177;
    private static final String FROM = "https://github.com/push04/algoveda-terminal/releases/download/engine/";
    private static final String[] KEPT = {"state", "signals", "reports", "logs", "data", "data500", "data_bhav", "data_global", "data_history", "bhav", ".kaggle"};

    /** What is being done just now, for the settings screen; empty when nothing is. */
    static volatile String work = "";
    static volatile String trouble = "";

    static File root(Context c) {
        return new File(c.getFilesDir(), "linux");
    }

    static File data(Context c) {
        return new File(c.getFilesDir(), "computer");
    }

    static SharedPreferences store(Context c) {
        return c.getSharedPreferences("engine", Context.MODE_PRIVATE);
    }

    static boolean supported(Context c) {
        return Build.SUPPORTED_64_BIT_ABIS.length > 0 && new File(c.getApplicationInfo().nativeLibraryDir, "libproot.so").exists();
    }

    static boolean installed(Context c) {
        return new File(root(c), "ready").exists();
    }

    static boolean hasData(Context c) {
        return new File(data(c), ".env").length() > 0;
    }

    /** The secret that lets this app's own web view, and no other app, use the dashboard. */
    static synchronized String token(Context c) {
        String kept = store(c).getString("token", null);
        if (kept != null) return kept;
        byte[] random = new byte[24];
        new SecureRandom().nextBytes(random);
        StringBuilder made = new StringBuilder();
        for (byte b : random) made.append(String.format("%02x", b & 0xff));
        store(c).edit().putString("token", made.toString()).commit();
        return made.toString();
    }

    private static String finish(Process p) throws Exception {
        StringBuilder said = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            for (String line; (line = r.readLine()) != null; ) if (said.length() < 600) said.append(line).append('\n');
        }
        if (p.waitFor() != 0) throw new Exception(said.toString());
        return said.toString();
    }

    /** Unpacks the system from a tar.gz, with the phone's own tar. */
    static void install(Context c, File archive) throws Exception {
        File root = root(c);
        finish(new ProcessBuilder("/system/bin/rm", "-rf", root.getPath()).redirectErrorStream(true).start());
        if (!root.mkdirs()) throw new Exception("no room for the system");
        finish(new ProcessBuilder("/system/bin/tar", "-xzf", archive.getPath(), "-C", root.getPath()).redirectErrorStream(true).start());
        new File(root, "ready").createNewFile();
    }

    private static HttpURLConnection get(String address) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(address).openConnection();
        h.setConnectTimeout(30000);
        h.setReadTimeout(60000);
        if (h.getResponseCode() != 200) throw new Exception("the download answered " + h.getResponseCode());
        return h;
    }

    /** Downloads the system for this phone, checks it arrived whole, and unpacks it. */
    static void download(Context c) throws Exception {
        String name = "rootfs-" + (Build.SUPPORTED_ABIS[0].startsWith("arm64") ? "aarch64" : "x86_64") + ".tar.gz";
        String expected;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(get(FROM + name + ".sha256").getInputStream(), StandardCharsets.UTF_8))) {
            expected = r.readLine().split(" ")[0].trim();
        }
        File file = new File(c.getCacheDir(), name);
        try {
            HttpURLConnection h = get(FROM + name);
            long whole = h.getContentLengthLong(), got = 0;
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            try (InputStream in = h.getInputStream(); OutputStream out = new FileOutputStream(file)) {
                byte[] piece = new byte[1 << 16];
                for (int n; (n = in.read(piece)) > 0; ) {
                    out.write(piece, 0, n);
                    hash.update(piece, 0, n);
                    got += n;
                    if (whole > 0) work = "Downloading " + got * 100 / whole + "%";
                }
            }
            StringBuilder actual = new StringBuilder();
            for (byte b : hash.digest()) actual.append(String.format("%02x", b & 0xff));
            if (!actual.toString().equals(expected)) throw new Exception("the download did not arrive whole; try again");
            work = "Unpacking";
            install(c, file);
        } finally {
            file.delete();
        }
    }

    /** Puts the files packed on the computer where the scripts will find them. */
    static void bring(Context c, Uri picked) throws Exception {
        File to = data(c);
        to.mkdirs();
        Process p = new ProcessBuilder("/system/bin/tar", "-xzf", "-", "-C", to.getPath()).redirectErrorStream(true).start();
        try (InputStream in = c.getContentResolver().openInputStream(picked); OutputStream out = p.getOutputStream()) {
            byte[] piece = new byte[1 << 16];
            long got = 0;
            for (int n; (n = in.read(piece)) > 0; ) {
                out.write(piece, 0, n);
                got += n;
                work = "Bringing your data " + got / 1000000 + " MB";
            }
        }
        finish(p);
    }

    /** One long job at a time, away from the screen. */
    static synchronized void inBackground(Context c, String first, Task task) {
        if (!work.isEmpty()) return;
        work = first;
        trouble = "";
        new Thread(() -> {
            try {
                task.run();
            } catch (Exception failed) {
                String why = String.valueOf(failed.getMessage());
                trouble = why.substring(0, Math.min(200, why.length()));
            }
            work = "";
        }).start();
    }

    interface Task {
        void run() throws Exception;
    }

    static String state(Context c) {
        try {
            String jobs = "{}";
            File record = new File(data(c), "state/phone_schedule.json");
            if (record.exists()) {
                try (InputStream in = new FileInputStream(record)) {
                    byte[] all = new byte[(int) record.length()];
                    int n = in.read(all);
                    jobs = new String(all, 0, Math.max(0, n), StandardCharsets.UTF_8);
                }
            }
            JSONObject o = new JSONObject().put("supported", supported(c)).put("installed", installed(c)).put("data", hasData(c))
                    .put("on", store(c).getBoolean("on", false)).put("work", work).put("trouble", trouble);
            try {
                o.put("jobs", new JSONObject(jobs));
            } catch (Exception halfWritten) {
                o.put("jobs", new JSONObject());
            }
            return o.toString();
        } catch (Exception never) {
            return "{}";
        }
    }

    /** Starts a command inside the system; what it says comes out of the returned process. */
    static Process start(Context c, String command) throws Exception {
        String libs = c.getApplicationInfo().nativeLibraryDir;
        // Android only unpacks libraries whose names end in .so, and PRoot looks for libtalloc.so.2
        File links = new File(c.getFilesDir(), "proot-libs");
        links.mkdirs();
        File talloc = new File(links, "libtalloc.so.2");
        talloc.delete();
        Os.symlink(libs + "/libtalloc.so", talloc.getPath());

        List<String> args = new ArrayList<>(Arrays.asList(libs + "/libproot.so", "--kill-on-exit", "--link2symlink", "-0",
                "-r", root(c).getPath(), "-b", "/dev", "-b", "/proc", "-b", "/sys"));
        File data = data(c);
        data.mkdirs();
        for (String name : KEPT) {
            File folder = new File(data, name);
            folder.mkdirs();
            args.add("-b");
            args.add(folder.getPath() + ":/opt/algoveda/" + name);
        }
        File env = new File(data, ".env");
        env.createNewFile();
        args.addAll(Arrays.asList("-b", env.getPath() + ":/opt/algoveda/.env", "-w", "/opt/algoveda",
                "/usr/bin/env", "-i", "HOME=/root", "PATH=/usr/local/bin:/usr/bin:/bin", "TMPDIR=/tmp", "TZ=Asia/Kolkata", "LANG=C.UTF-8",
                "KAGGLE_CONFIG_DIR=/opt/algoveda/.kaggle", "ALGOVEDA_TOKEN=" + token(c), "/bin/sh", "-c", command));
        ProcessBuilder b = new ProcessBuilder(args).redirectErrorStream(true);
        b.environment().put("PROOT_LOADER", libs + "/libproot-loader.so");
        b.environment().put("PROOT_TMP_DIR", c.getCacheDir().getPath());
        b.environment().put("LD_LIBRARY_PATH", links.getPath() + ":" + libs);
        return b.start();
    }
}
