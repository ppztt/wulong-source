package com.bookkeeping.app;

import android.Manifest;
import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.hardware.HardwareBuffer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityManager;

import androidx.annotation.RequiresApi;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.List;
import java.util.Locale;

/**
 * 「屏幕记账」的原生执行端。
 *
 * 为什么用无障碍服务而不是 MediaProjection：后者每次截屏都要弹一次「开始录制或投射屏幕」
 * 的系统确认框，当快捷键就废了。无障碍服务从 Android 11 起自带 takeScreenshot 能力，
 * 用户只需在系统设置里一次性开启本服务。
 *
 * 本服务只借用截屏这一项能力，不读取任何窗口内容（配置里 canRetrieveWindowContent=false）。
 */
public class CaptureAccessibilityService extends AccessibilityService {

    // 与 ScreenCapturePlugin、src/utils/screenCapture.js 保持一致
    public static final String CAPTURE_FILE = "screen-capture.jpg";

    // 系统截屏自动识别：开关与待处理信息存在 SharedPreferences，与 ScreenCapturePlugin 共用
    public static final String PREFS_NAME = "wulong_capture";
    public static final String KEY_AUTO_ENABLED = "auto_enabled";
    public static final String KEY_DELETE_AFTER_SAVE = "delete_after_save";
    public static final String KEY_SOURCE_URI = "pending_source_uri";

    // 和前端 imageInput.js 对齐：长边 1600、质量 0.82。
    // 服务端还会再缩到等效 1300，本地留原图没有 token 收益，只是白等上传
    private static final int MAX_SIDE = 1600;
    private static final int QUALITY = 82;

    private static CaptureAccessibilityService instance;

    public static boolean isReady() {
        return instance != null;
    }

    public static boolean isAutoEnabled(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_AUTO_ENABLED, false);
    }

    public static boolean isDeleteAfterSaveEnabled(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_DELETE_AFTER_SAVE, false);
    }

    /** 监听系统截屏需要能读取相册里的截图（Android 13+ 为 READ_MEDIA_IMAGES） */
    public static boolean hasMediaPermission(Context context) {
        String perm = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? Manifest.permission.READ_MEDIA_IMAGES
            : Manifest.permission.READ_EXTERNAL_STORAGE;
        return context.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
    }

    /** 开关或权限变化后由插件调用，让无障碍服务里注册的相册监听跟着更新 */
    public static void syncAutoObserver() {
        CaptureAccessibilityService svc = instance;
        if (svc == null) return;
        if (Looper.myLooper() == Looper.getMainLooper()) {
            svc.updateAutoObserver();
        } else {
            svc.mainHandler.post(svc::updateAutoObserver);
        }
    }

    /**
     * 系统设置里是否已启用本服务。
     *
     * 与 isReady() 的区别：已启用但进程刚被系统回收时，服务重连有几秒延迟，
     * 这时 isReady() 是 false。界面状态必须看这个，否则会把「已开启」误报成未开启。
     */
    public static boolean isEnabled(Context context) {
        if (instance != null) return true;

        try {
            AccessibilityManager am = (AccessibilityManager) context
                .getSystemService(Context.ACCESSIBILITY_SERVICE);
            if (am == null) return false;

            String prefix = context.getPackageName() + "/" + CaptureAccessibilityService.class.getName();
            List<AccessibilityServiceInfo> list =
                am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK);
            for (AccessibilityServiceInfo info : list) {
                String id = info.getId();
                if (id != null && id.startsWith(prefix)) return true;
            }
        } catch (Exception ignored) {
            // 系统服务异常时按未开启处理，用户重新进一次设置即可
        }
        return false;
    }

    // 通知栏收起动画的等待时长：截早了会把正在收起的通知栏截进去
    private static final long SHADE_COLLAPSE_WAIT_MS = 500;

    /**
     * 供磁贴调用。返回 false 表示服务还没连上（用户没开无障碍，或进程刚被系统回收）。
     *
     * 点磁贴时通知栏还盖在屏幕上，直接截屏截到的是通知栏自己。
     * 所以先收起通知栏、等收起动画结束，再截背后的页面；截屏本身仍是异步的。
     */
    public static boolean requestCapture() {
        CaptureAccessibilityService svc = instance;
        if (svc == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false;
        svc.dismissShadeThenTake();
        return true;
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private void dismissShadeThenTake() {
        boolean dismissed = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12+ 有专门收通知栏的全局动作，不会误伤底下的 App
            dismissed = performGlobalAction(GLOBAL_ACTION_DISMISS_NOTIFICATION_SHADE);
        }
        if (!dismissed) {
            // Android 11 没有专用动作（或个别 ROM 拒绝执行）：通知栏展开时焦点在它上面，
            // BACK 的效果就是收起通知栏，不会传给底下的页面
            performGlobalAction(GLOBAL_ACTION_BACK);
        }
        new Handler(Looper.getMainLooper()).postDelayed(this::take, SHADE_COLLAPSE_WAIT_MS);
    }

    // ========== 系统截屏自动识别：监听相册新增截图 ==========
    // 系统截屏一般存到 Pictures/Screenshots 或 DCIM/Screenshots，并写入 MediaStore；
    // 注册 ContentObserver 等新增后取出新图，压成与磁贴一致的 JPEG 再走同一套拉起小乌的流程。
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable autoCheckRunnable = this::checkLatestScreenshot;
    private ContentObserver mediaObserver;
    private volatile long lastAutoImageId = -1;

    @Override
    public void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        updateAutoObserver();
    }

    @Override
    public boolean onUnbind(Intent intent) {
        unregisterMediaObserver();
        instance = null;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        unregisterMediaObserver();
        instance = null;
        super.onDestroy();
    }

    private void updateAutoObserver() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        boolean shouldListen = isAutoEnabled(this) && hasMediaPermission(this);
        if (!shouldListen) {
            unregisterMediaObserver();
            return;
        }
        if (mediaObserver != null) return;
        mediaObserver = new ContentObserver(mainHandler) {
            @Override
            public void onChange(boolean selfChange) {
                scheduleAutoCheck();
            }

            @Override
            public void onChange(boolean selfChange, Uri uri) {
                scheduleAutoCheck();
            }
        };
        try {
            getContentResolver().registerContentObserver(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, mediaObserver);
            // 记下注册时相册里最新一张图的 id：只处理之后新增的，不把老截图当成刚截的
            lastAutoImageId = queryLatestImageId();
        } catch (Exception e) {
            mediaObserver = null;
        }
    }

    private void unregisterMediaObserver() {
        mainHandler.removeCallbacks(autoCheckRunnable);
        if (mediaObserver == null) return;
        try {
            getContentResolver().unregisterContentObserver(mediaObserver);
        } catch (Exception ignored) {
        }
        mediaObserver = null;
    }

    private void scheduleAutoCheck() {
        mainHandler.removeCallbacks(autoCheckRunnable);
        mainHandler.postDelayed(autoCheckRunnable, 400);
    }

    private long queryLatestImageId() {
        if (!hasMediaPermission(this)) return -1;
        try (Cursor cursor = getContentResolver().query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                new String[] { MediaStore.Images.Media._ID },
                null, null,
                MediaStore.Images.Media.DATE_ADDED + " DESC, " + MediaStore.Images.Media._ID + " DESC")) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getLong(0);
        } catch (Exception ignored) {
        }
        return -1;
    }

    private void checkLatestScreenshot() {
        if (!isAutoEnabled(this) || !hasMediaPermission(this)) return;
        Thread worker = new Thread(() -> {
            long id;
            String name = "";
            String relativePath = "";
            try (Cursor cursor = getContentResolver().query(
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                    new String[] {
                        MediaStore.Images.Media._ID,
                        MediaStore.Images.Media.DISPLAY_NAME,
                        MediaStore.Images.Media.RELATIVE_PATH
                    },
                    null, null,
                    MediaStore.Images.Media.DATE_ADDED + " DESC, " + MediaStore.Images.Media._ID + " DESC")) {
                if (cursor == null || !cursor.moveToFirst()) return;
                id = cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID));
                int nameIdx = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME);
                if (nameIdx >= 0) name = String.valueOf(cursor.getString(nameIdx));
                int pathIdx = cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH);
                if (pathIdx >= 0) relativePath = String.valueOf(cursor.getString(pathIdx));
            } catch (Exception e) {
                return;
            }
            if (id <= 0 || id == lastAutoImageId) return;
            lastAutoImageId = id;
            if (!looksLikeScreenshot(name, relativePath)) return;

            Uri contentUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id);
            Bitmap shot = null;
            try (InputStream in = getContentResolver().openInputStream(contentUri)) {
                if (in != null) shot = BitmapFactory.decodeStream(in);
            } catch (Exception ignored) {
            }
            if (shot == null) return;
            boolean saved = save(shot);
            if (!shot.isRecycled()) shot.recycle();
            if (!saved) return;

            // 记下这张截图的相册 Uri，用户在确认卡保存账单后可按开关删除它
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putString(KEY_SOURCE_URI, contentUri.toString()).apply();
            mainHandler.post(() -> launchApp(true));
        }, "wulong-auto-capture");
        worker.start();
    }

    private boolean looksLikeScreenshot(String name, String relativePath) {
        String text = (String.valueOf(name) + " " + String.valueOf(relativePath)).toLowerCase(Locale.ROOT);
        return text.contains("screenshot") || text.contains("截屏") || text.contains("截图");
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // 不借助无障碍事件触发：磁贴走 requestCapture，系统截屏自动识别走相册监听
    }

    @Override
    public void onInterrupt() {
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private boolean take() {
        try {
            takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(), new TakeScreenshotCallback() {
                @Override
                public void onSuccess(ScreenshotResult result) {
                    Bitmap shot = null;
                    HardwareBuffer buffer = result.getHardwareBuffer();
                    try {
                        Bitmap raw = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                        // wrap 出来的是 HARDWARE 位图，直接 compress 会抛异常，必须先 copy 成软件位图
                        if (raw != null) shot = raw.copy(Bitmap.Config.ARGB_8888, false);
                    } finally {
                        buffer.close();
                    }

                    boolean saved = shot != null && save(shot);
                    if (shot != null && !shot.isRecycled()) shot.recycle();
                    if (saved) {
                        // 磁贴截的是 App 自己缓存的图，没有相册源图，清除可能残留的自动截屏地址
                        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                            .remove(KEY_SOURCE_URI).apply();
                    }
                    launchApp(saved);
                }

                @Override
                public void onFailure(int errorCode) {
                    // 对方页面禁止截屏（FLAG_SECURE）时也会走到这里。
                    // 照样把 App 拉起来，让用户在小乌里手选图片，而不是点完磁贴毫无反应
                    launchApp(false);
                }
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean save(Bitmap shot) {
        Bitmap scaled = shot;
        int longest = Math.max(shot.getWidth(), shot.getHeight());
        if (longest > MAX_SIDE) {
            float scale = MAX_SIDE / (float) longest;
            scaled = Bitmap.createScaledBitmap(
                shot,
                Math.max(1, Math.round(shot.getWidth() * scale)),
                Math.max(1, Math.round(shot.getHeight() * scale)),
                true
            );
        }

        File target = new File(getCacheDir(), CAPTURE_FILE);
        try (FileOutputStream out = new FileOutputStream(target)) {
            // 个别页面截图带透明通道，转 JPEG 后透明区会变黑，先铺白底
            Bitmap flat = scaled;
            if (scaled.hasAlpha()) {
                flat = Bitmap.createBitmap(scaled.getWidth(), scaled.getHeight(), Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(flat);
                canvas.drawColor(Color.WHITE);
                canvas.drawBitmap(scaled, 0, 0, null);
            }

            boolean ok = flat.compress(Bitmap.CompressFormat.JPEG, QUALITY, out);
            if (flat != scaled) flat.recycle();
            if (scaled != shot) scaled.recycle();
            return ok;
        } catch (Exception e) {
            return false;
        }
    }

    private void launchApp(boolean captured) {
        try {
            Intent intent = new Intent(this, MainActivity.class);
            // App 已在后台时走 onNewIntent，不重建页面
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            intent.putExtra(MainActivity.EXTRA_CAPTURE, captured);
            startActivity(intent);
        } catch (Exception ignored) {
            // 后台启动被系统拦下时不再兜底：截图已落盘，用户下次打开 App 仍会被读走
        }
    }
}
