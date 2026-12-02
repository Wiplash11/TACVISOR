package ch.tacvisor.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/** Speichert Fotos, Videos und Dateien in der Galerie bzw. im Download-Ordner. */
final class MediaSaver {

    static final int PHOTO = 0, VIDEO = 1, DOWNLOAD = 2;

    static final class Handle {
        OutputStream os;
        Uri uri;
        File file;
        String name;
        String mime;
    }

    static Handle open(Context c, int kind, String name, String mime) throws Exception {
        Handle h = new Handle();
        h.name = name;
        h.mime = mime;
        if (Build.VERSION.SDK_INT >= 29) {
            ContentResolver cr = c.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            Uri coll;
            String dir;
            if (kind == PHOTO) {
                coll = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                dir = Environment.DIRECTORY_PICTURES + "/TacVisor";
            } else if (kind == VIDEO) {
                coll = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                dir = Environment.DIRECTORY_MOVIES + "/TacVisor";
            } else {
                coll = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                dir = Environment.DIRECTORY_DOWNLOADS + "/TacVisor";
            }
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, dir);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            h.uri = cr.insert(coll, v);
            if (h.uri == null) throw new IllegalStateException("MediaStore insert fehlgeschlagen");
            h.os = cr.openOutputStream(h.uri);
        } else {
            String base = kind == PHOTO ? Environment.DIRECTORY_PICTURES
                    : kind == VIDEO ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_DOWNLOADS;
            File d = new File(Environment.getExternalStoragePublicDirectory(base), "TacVisor");
            //noinspection ResultOfMethodCallIgnored
            d.mkdirs();
            h.file = new File(d, name);
            h.os = new FileOutputStream(h.file);
        }
        return h;
    }

    static void close(Context c, Handle h) {
        try { if (h.os != null) h.os.close(); } catch (Exception ignored) { }
        if (Build.VERSION.SDK_INT >= 29 && h.uri != null) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            try { c.getContentResolver().update(h.uri, v, null, null); } catch (Exception ignored) { }
        } else if (h.file != null) {
            MediaScannerConnection.scanFile(c, new String[]{h.file.getAbsolutePath()}, new String[]{h.mime}, null);
        }
    }

    static String write(Context c, int kind, String name, String mime, byte[] data) throws Exception {
        Handle h = open(c, kind, name, mime);
        h.os.write(data);
        close(c, h);
        return name;
    }
}
