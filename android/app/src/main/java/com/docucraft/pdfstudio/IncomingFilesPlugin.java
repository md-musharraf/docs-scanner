package com.docucraft.pdfstudio;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Receives PDFs and images sent to the app from other apps
 * ("Open with DocuCraft" = ACTION_VIEW, "Share to DocuCraft" = ACTION_SEND / SEND_MULTIPLE).
 * Files are read on a background thread and handed to JS as base64.
 */
@CapacitorPlugin(name = "IncomingFiles")
public class IncomingFilesPlugin extends Plugin {

    private static final long MAX_BYTES = 100L * 1024 * 1024;
    private final List<JSObject> pending = new ArrayList<>();

    @Override
    public void load() {
        handleIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    /** Returns (and clears) files received before JS was ready */
    @PluginMethod
    public void getPending(PluginCall call) {
        JSArray files = new JSArray();
        synchronized (pending) {
            for (JSObject f : pending) files.put(f);
            pending.clear();
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        call.resolve(ret);
    }

    private void handleIntent(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        List<Uri> uris = new ArrayList<>();

        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri uri = getStreamExtra(intent);
            if (uri != null) uris.add(uri);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = getStreamListExtra(intent);
            if (list != null) uris.addAll(list);
        }
        if (uris.isEmpty()) return;

        // Consume the intent so an activity restart doesn't import the same files again
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);

        final String fallbackType = intent.getType();
        new Thread(() -> {
            JSArray files = new JSArray();
            for (Uri uri : uris) {
                JSObject f = readUri(uri, fallbackType);
                if (f != null) files.put(f);
            }
            if (files.length() == 0) return;
            if (hasListeners("filesReceived")) {
                JSObject data = new JSObject();
                data.put("files", files);
                notifyListeners("filesReceived", data);
            } else {
                synchronized (pending) {
                    for (int i = 0; i < files.length(); i++) {
                        try {
                            pending.add(JSObject.fromJSONObject(files.getJSONObject(i)));
                        } catch (Exception ignored) {
                        }
                    }
                }
            }
        }).start();
    }

    @SuppressWarnings("deprecation")
    private Uri getStreamExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    @SuppressWarnings("deprecation")
    private ArrayList<Uri> getStreamListExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
        return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
    }

    /**
     * Only read what another app really shared. A malicious app could otherwise point an intent
     * at this app's own private files (a file:// path into our data folder, or our FileProvider)
     * and get them imported, shown or re-shared.
     */
    private boolean isFromOutside(Uri uri) {
        String scheme = uri.getScheme();
        if ("content".equals(scheme)) {
            String authority = uri.getAuthority();
            return authority != null && !authority.startsWith(getContext().getPackageName());
        }
        if (!"file".equals(scheme) || uri.getPath() == null) return false;
        try {
            String path = new File(uri.getPath()).getCanonicalPath();
            String dataDir = new File(getContext().getApplicationInfo().dataDir).getCanonicalPath();
            return !path.startsWith(dataDir + File.separator);
        } catch (IOException e) {
            return false;
        }
    }

    private JSObject readUri(Uri uri, String fallbackType) {
        if (!isFromOutside(uri)) {
            Logger.warn("IncomingFiles", "Refused to read " + uri);
            return null;
        }
        ContentResolver resolver = getContext().getContentResolver();
        String name = "shared_file";
        String mime = resolver.getType(uri);
        if (mime == null) mime = fallbackType != null ? fallbackType : "application/octet-stream";

        try (Cursor c = resolver.query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0 && c.getString(idx) != null) name = c.getString(idx);
            }
        } catch (Exception e) {
            if (uri.getLastPathSegment() != null) name = uri.getLastPathSegment();
        }

        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            long total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > MAX_BYTES) {
                    Logger.warn("IncomingFiles", "File too large, skipped: " + name);
                    return null;
                }
                out.write(buf, 0, n);
            }
            JSObject f = new JSObject();
            f.put("name", name);
            f.put("mimeType", mime);
            f.put("data", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            return f;
        } catch (Exception e) {
            Logger.error("IncomingFiles", "Could not read " + uri, e);
            return null;
        }
    }
}
