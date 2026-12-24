package io.github.kuohankp.p15label;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.widget.ArrayAdapter;

import java.util.ArrayList;
import java.util.List;

/** Searches for printers and lets the clerk pick one. */
@SuppressLint("MissingPermission") // PrinterBridge asks for the permission first
class PrinterChooser {
    interface Result {
        /** device is null when the clerk cancelled or the search failed (then error says why). */
        void done(BluetoothDevice device, String name, String error);
    }

    private final BluetoothLeScanner scanner;
    private final List<String> prefixes;
    private final Result result;
    private final List<BluetoothDevice> devices = new ArrayList<>();
    private final ArrayAdapter<String> names;
    private final AlertDialog dialog;
    private boolean over;

    PrinterChooser(Activity activity, BluetoothAdapter adapter, List<String> prefixes, Result result) {
        this.scanner = adapter.getBluetoothLeScanner();
        this.prefixes = prefixes;
        this.result = result;
        names = new ArrayAdapter<>(activity, android.R.layout.simple_list_item_1);
        // A dialog cannot show a message and a list together, so the hint is in the title
        dialog = new AlertDialog.Builder(activity)
                .setTitle("搜尋標籤機中…請確認已開機，且沒有連到其他手機")
                .setAdapter(names, (d, i) -> finish(devices.get(i), names.getItem(i), null))
                .setNegativeButton("取消", (d, i) -> finish(null, null, null))
                .setOnCancelListener(d -> finish(null, null, null))
                .create();
    }

    void show() {
        if (scanner == null) {
            finish(null, null, "請先開啟藍牙");
            return;
        }
        scanner.startScan(null, new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scan);
        dialog.show();
    }

    void cancel() {
        finish(null, null, null);
    }

    private void finish(BluetoothDevice device, String name, String error) {
        if (over) return;
        over = true;
        try {
            if (scanner != null) scanner.stopScan(scan);
        } catch (IllegalStateException e) {
            // Bluetooth was switched off meanwhile; the search has ended by itself
        }
        dialog.dismiss();
        result.done(device, name, error);
    }

    private final ScanCallback scan = new ScanCallback() {
        @Override
        public void onScanResult(int type, ScanResult r) {
            String name = r.getScanRecord() == null ? null : r.getScanRecord().getDeviceName();
            if (name == null) name = r.getDevice().getName();
            if (over || name == null || devices.contains(r.getDevice())) return;
            for (String p : prefixes) {
                if (name.startsWith(p)) {
                    devices.add(r.getDevice());
                    names.add(name);
                    return;
                }
            }
        }

        @Override
        public void onScanFailed(int code) {
            finish(null, null, "藍牙搜尋失敗（" + code + "），請關閉再開啟藍牙後重試");
        }
    };
}
