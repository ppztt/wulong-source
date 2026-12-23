package com.bookkeeping.app;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.Collections;

/**
 * 屏幕记账的原生桥：
 * - status：告诉前端这台设备支不支持、无障碍开没开
 * - openAccessibilitySettings：一键跳到系统无障碍设置，省得用户自己翻
 * - takePending：取走截下的那张图（取完即删，同一次截图不能识别两遍），
 *   若来自「系统截屏自动识别」还会带上相册 Uri，保存账单后可按开关删除原截图
 * - takeSharedImage：取走系统截屏后从分享面板分享进来的图片
 * - autoStatus / requestAutoPermission / setAutoEnabled / setDeleteAfterSave / deleteCapturedSource：
 *   系统截屏自动识别的开关、相册读取权限与删除原截图
 */
@CapacitorPlugin(
    name = "ScreenCapture",
    permissions = {
        @Permission(alias = "images", strings = { Manifest.permission.READ_MEDIA_IMAGES }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class ScreenCapturePlugin extends Plugin {

    private static final int REQ_DELETE_SCREENSHOT = 42071;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(CaptureAccessibilityService.PREFS_NAME, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R);
        ret.put("enabled", CaptureAccessibilityService.isEnabled(getContext()));
        ret.put("connected", CaptureAccessibilityService.isReady());
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            // 部分深度定制 ROM 会裁掉这个入口，提示用户手动去设置里找
            call.reject("打不开系统无障碍设置，请手动到「设置 → 无障碍」开启乌龙记账");
        }
    }

    @PluginMethod
    public void takePending(PluginCall call) {
        File file = new File(getContext().getCacheDir(), CaptureAccessibilityService.CAPTURE_FILE);
        JSObject ret = new JSObject();
        SharedPreferences sp = prefs();
        String sourceUri = sp.getString(CaptureAccessibilityService.KEY_SOURCE_URI, "");
        if (!sourceUri.isEmpty()) sp.edit().remove(CaptureAccessibilityService.KEY_SOURCE_URI).apply();

        if (!file.exists()) {
            call.resolve(ret);
            return;
        }

        try {
            byte[] data = readAll(file);
            if (data.length > 0) {
                ret.put("image", "data:image/jpeg;base64," + Base64.encodeToString(data, Base64.NO_WRAP));
                if (!sourceUri.isEmpty()) ret.put("sourceUri", sourceUri);
            }
        } catch (Exception ignored) {
            // 读取失败按「没有截图」处理，不能让一张坏图卡住整个页面
        } finally {
            file.delete();
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void takeSharedImage(PluginCall call) {
        File file = new File(getContext().getCacheDir(), MainActivity.PENDING_SHARE_IMAGE);
        JSObject ret = new JSObject();
        if (!file.exists()) {
            call.resolve(ret);
            return;
        }
        try {
            byte[] data = readAll(file);
            if (data.length > 0) {
                ret.put("image", "data:image/jpeg;base64," + Base64.encodeToString(data, Base64.NO_WRAP));
            }
        } catch (Exception ignored) {
        } finally {
            file.delete();
        }
        call.resolve(ret);
    }

    private String mediaPermissionAlias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "images" : "storage";
    }

    private String mediaPermissionText() {
        PermissionState state = getPermissionState(mediaPermissionAlias());
        return state != null ? state.toString() : "prompt";
    }

    @PluginMethod
    public void autoStatus(PluginCall call) {
        // 用户可能刚在系统设置里授过相册权限，查状态时顺便把监听同步上
        CaptureAccessibilityService.syncAutoObserver();
        JSObject ret = new JSObject();
        ret.put("enabled", CaptureAccessibilityService.isAutoEnabled(getContext()));
        ret.put("permission", mediaPermissionText());
        ret.put("deleteAfterSave", CaptureAccessibilityService.isDeleteAfterSaveEnabled(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestAutoPermission(PluginCall call) {
        if (getPermissionState(mediaPermissionAlias()) == PermissionState.GRANTED) {
            CaptureAccessibilityService.syncAutoObserver();
            resolveAutoPermission(call);
            return;
        }
        requestPermissionForAlias(mediaPermissionAlias(), call, "autoPermissionCallback");
    }

    @PermissionCallback
    private void autoPermissionCallback(PluginCall call) {
        CaptureAccessibilityService.syncAutoObserver();
        resolveAutoPermission(call);
    }

    private void resolveAutoPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("permission", mediaPermissionText());
        call.resolve(ret);
    }

    @PluginMethod
    public void setAutoEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        prefs().edit().putBoolean(CaptureAccessibilityService.KEY_AUTO_ENABLED, enabled).apply();
        CaptureAccessibilityService.syncAutoObserver();
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void setDeleteAfterSave(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        prefs().edit().putBoolean(CaptureAccessibilityService.KEY_DELETE_AFTER_SAVE, enabled).apply();
        JSObject ret = new JSObject();
        ret.put("deleteAfterSave", enabled);
        call.resolve(ret);
    }

    /**
     * 保存账单后删除自动识别到的系统截屏。
     * Android 11+ 删除其他应用创建的相册图片不能静默完成，
     * 会由 MediaStore.createDeleteRequest 弹一次系统确认框，用户同意才真正删除。
     */
    @PluginMethod
    public void deleteCapturedSource(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("requested", false);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R
                || !CaptureAccessibilityService.isDeleteAfterSaveEnabled(getContext())) {
            call.resolve(ret);
            return;
        }
        String uriStr = call.getString("uri", "");
        if (uriStr == null || uriStr.isEmpty()) {
            call.resolve(ret);
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            PendingIntent pending = MediaStore.createDeleteRequest(
                getContext().getContentResolver(), Collections.singletonList(uri));
            getActivity().startIntentSenderForResult(
                pending.getIntentSender(), REQ_DELETE_SCREENSHOT, null, 0, 0, 0);
            ret.put("requested", true);
        } catch (Exception ignored) {
            // 用户拒绝授权或系统不支持时保持原截图不动
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开应用设置");
        }
    }

    private byte[] readAll(File file) throws Exception {
        try (FileInputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            int read;
            while ((read = in.read(chunk)) != -1) {
                out.write(chunk, 0, read);
            }
            return out.toByteArray();
        }
    }
}
