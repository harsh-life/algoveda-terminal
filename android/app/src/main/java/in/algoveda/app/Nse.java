package in.algoveda.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Scanner;

/**
 * NSE's official MCP servers, asked from the phone itself. NSE gives the data for information only, so it goes
 * straight to this screen and is not stored or passed on. Only the tools listed here, all of which only read.
 */
final class Nse {
    private static final List<String> TOOLS = Arrays.asList("cm_get_stock_quote", "get_market_mood", "get_corporate_actions");

    /** The tool's answer as the server wrote it (JSON text). */
    static String call(String server, String tool, String args) throws Exception {
        if (!TOOLS.contains(tool)) throw new IllegalArgumentException(tool);
        String path = "eod".equals(server) ? "bhavcopy/cm" : "cmmkt";
        String body = new JSONObject().put("jsonrpc", "2.0").put("id", 1).put("method", "tools/call")
                .put("params", new JSONObject().put("name", tool).put("arguments", new JSONObject(args))).toString();
        HttpURLConnection h = (HttpURLConnection) new URL("https://mcp.nseindia.in/" + path + "/mcp").openConnection();
        try {
            h.setConnectTimeout(12000);
            h.setReadTimeout(20000);
            h.setRequestMethod("POST");
            h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/json");
            h.setRequestProperty("Accept", "application/json, text/event-stream");
            try (OutputStream out = h.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            String text;
            try (InputStream in = h.getInputStream(); Scanner all = new Scanner(in, "UTF-8").useDelimiter("\\A")) {
                text = all.hasNext() ? all.next().trim() : "";
            }
            // the answer comes as plain JSON or as an event stream
            if (!text.startsWith("{")) {
                for (String line : text.split("\n")) {
                    if (line.startsWith("data:") && line.contains("\"result\"")) text = line.substring(5).trim();
                }
            }
            JSONObject result = new JSONObject(text).getJSONObject("result");
            JSONArray content = result.getJSONArray("content");
            if (result.optBoolean("isError")) throw new Exception("NSE: " + content.getJSONObject(0).optString("text"));
            return content.getJSONObject(0).getString("text");
        } finally {
            h.disconnect();
        }
    }
}
