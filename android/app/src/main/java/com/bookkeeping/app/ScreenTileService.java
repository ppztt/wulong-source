package com.bookkeeping.app;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import android.widget.Toast;

import androidx.annotation.RequiresApi;

/**
 * 通知栏快捷设置里的「屏幕记账」磁贴。
 *
 * 顺序很关键：必须先在后台截屏，再把 App 拉到前台。反过来的话我们的页面抢到焦点，
 * 截到的就是自己，用户想识别的那个页面已经不在屏幕上了。
 */
@RequiresApi(Build.VERSION_CODES.N)
public class ScreenTileService extends TileService {

    @Override
    public void onStartListening() {
        super.onStartListening();
        updateTile();
    }

    private void updateTile() {
        Tile tile = getQsTile();
        if (tile == null) return;

        // 看「已启用」而不是「已连接」：进程被回收后重连有几秒延迟，
        // 那时把磁贴显示成未开启会让用户以为设置没生效
        boolean ready = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            && CaptureAccessibilityService.isEnabled(this);
        tile.setLabel(getString(ready
            ? R.string.tile_capture_label
            : R.string.tile_capture_label_setup));
        // 未授权时也保持 ACTIVE：点一下能把用户带到开启引导，比置灰更明确
        tile.setState(Tile.STATE_ACTIVE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.setSubtitle(ready ? "" : getString(R.string.tile_capture_subtitle_setup));
        }
        tile.updateTile();
    }

    @Override
    public void onClick() {
        super.onClick();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && CaptureAccessibilityService.requestCapture()) {
            return;
        }

        // 已经开过无障碍、只是服务还没连上：系统重连需要几秒，
        // 这时把用户送去设置页反而会让他以为没开成功
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && CaptureAccessibilityService.isEnabled(this)) {
            Toast.makeText(this, R.string.tile_capture_connecting, Toast.LENGTH_SHORT).show();
            return;
        }

        // 无障碍没开，或者系统低于 Android 11（没有无障碍截屏能力）
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.putExtra(MainActivity.EXTRA_CAPTURE_SETUP, true);

        Toast.makeText(this, R.string.tile_capture_need_setup, Toast.LENGTH_SHORT).show();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // API 34 起 Intent 重载已废弃，只能传 PendingIntent
            PendingIntent pending = PendingIntent.getActivity(
                this, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            startActivityAndCollapse(pending);
        } else {
            startActivityAndCollapse(intent);
        }
    }
}
