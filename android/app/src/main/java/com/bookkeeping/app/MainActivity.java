package com.bookkeeping.app;

import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

public class MainActivity extends BridgeActivity {

  // 收到外部文件后原样落盘，前端读走即删。放 cache 目录，不需要任何存储权限。
  public static final String PENDING_FILE = "pending-import.bin";
  // 系统截屏后从分享面板选「乌龙记账」进来的图片，压成 JPEG 落盘给识图用
  public static final String PENDING_SHARE_IMAGE = "pending-share-image.jpg";
  private static final int SHARE_IMAGE_MAX_SIDE = 1600;
  private static final int SHARE_IMAGE_QUALITY = 82;

  // 磁贴截屏后带进来的标记：captured 表示截图成功，setup 表示无障碍还没开
  public static final String EXTRA_CAPTURE = "wulong_capture";
  public static final String EXTRA_CAPTURE_SETUP = "wulong_capture_setup";

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // 必须在 super.onCreate 之前注册：BridgeActivity 在 onCreate 里才会把插件装进 bridge
    registerPlugin(ScreenCapturePlugin.class);
    super.onCreate(savedInstanceState);
    handleIntent(getIntent());
  }

  // launchMode 为 singleTask：应用已在后台时走这里，不会重建 Activity
  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    handleIntent(intent);
  }

  private void handleIntent(Intent intent) {
    if (intent == null) return;

    if (intent.hasExtra(EXTRA_CAPTURE)) {
      dispatchEvent("wulong-screen-capture");
      return;
    }
    if (intent.hasExtra(EXTRA_CAPTURE_SETUP)) {
      dispatchEvent("wulong-capture-setup");
      return;
    }
    if (Intent.ACTION_SEND.equals(intent.getAction())) {
      handleIncomingImage(intent);
      return;
    }
    handleIncomingFile(intent);
  }

  /**
   * 系统截屏预览里点「分享」选乌龙记账（ACTION_SEND + content://）：
   * 直接读图 → 缩到长边 1600 → JPEG 落 cache → 通知前端跳小乌识别。
   * 只接受 image/*，其他分享类型（文本、文件）不处理。
   */
  private void handleIncomingImage(Intent intent) {
    String type = intent.getType();
    if (type == null || !type.startsWith("image/")) return;

    Uri uri = null;
    try {
      uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
    } catch (Exception ignored) {
      // 部分系统/应用传的 extra 类型异常，改走 ClipData
    }
    if (uri == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0) {
      uri = intent.getClipData().getItemAt(0).getUri();
    }
    if (uri == null) return;

    Bitmap shot = null;
    try (InputStream in = getContentResolver().openInputStream(uri)) {
      if (in != null) shot = BitmapFactory.decodeStream(in);
    } catch (Exception ignored) {
      // 读取失败按没收到处理，不打断启动
    }
    if (shot == null) return;

    Bitmap scaled = shot;
    int longest = Math.max(shot.getWidth(), shot.getHeight());
    if (longest > SHARE_IMAGE_MAX_SIDE) {
      float scale = SHARE_IMAGE_MAX_SIDE / (float) longest;
      scaled = Bitmap.createScaledBitmap(
          shot,
          Math.max(1, Math.round(shot.getWidth() * scale)),
          Math.max(1, Math.round(shot.getHeight() * scale)),
          true);
    }

    boolean saved = false;
    try (FileOutputStream out = new FileOutputStream(new File(getCacheDir(), PENDING_SHARE_IMAGE))) {
      Bitmap flat = scaled;
      if (scaled.hasAlpha()) {
        flat = Bitmap.createBitmap(scaled.getWidth(), scaled.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(flat);
        canvas.drawColor(Color.WHITE);
        canvas.drawBitmap(scaled, 0, 0, null);
      }
      saved = flat.compress(Bitmap.CompressFormat.JPEG, SHARE_IMAGE_QUALITY, out);
      if (flat != scaled) flat.recycle();
    } catch (Exception ignored) {
    } finally {
      if (scaled != shot) scaled.recycle();
      if (!shot.isRecycled()) shot.recycle();
    }
    if (saved) dispatchEvent("wulong-shared-image");
  }

  /**
   * 微信 / QQ / 文件管理器里「用其他应用打开」会发 ACTION_VIEW + content:// URI。
   * 内容不做任何解码，原样写盘，编码判断统一交给前端（CSV 可能是 UTF-16、GBK 或 UTF-8）。
   */
  private void handleIncomingFile(Intent intent) {
    if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
    Uri uri = intent.getData();
    if (uri == null) return;

    try (InputStream in = getContentResolver().openInputStream(uri)) {
      if (in == null) return;
      ByteArrayOutputStream buffer = new ByteArrayOutputStream();
      byte[] chunk = new byte[8192];
      int read;
      while ((read = in.read(chunk)) != -1) {
        buffer.write(chunk, 0, read);
      }
      byte[] data = buffer.toByteArray();
      if (data.length == 0) return;

      File target = new File(getCacheDir(), PENDING_FILE);
      try (FileOutputStream out = new FileOutputStream(target)) {
        out.write(data);
      }
      notifyWebView();
    } catch (Exception ignored) {
      // provider 未授权或文件已失效，当作没收到，不打断启动流程
    }
  }

  private void notifyWebView() {
    dispatchEvent("wulong-native-file");
  }

  /**
   * 冷启动时 WebView 可能还没加载完，这条事件会被丢掉；
   * 所以前端在 mounted 后还会主动查一次缓存文件，两条路并行才不会漏。
   */
  private void dispatchEvent(String name) {
    if (bridge == null || bridge.getWebView() == null) return;
    bridge.getWebView().post(() -> {
      if (bridge.getWebView() != null) {
        bridge.getWebView().evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('" + name + "'))", null);
      }
    });
  }
}
