package io.github.kuohankp.p15label;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import java.util.ArrayDeque;
import java.util.UUID;

/**
 * One Bluetooth connection. Android accepts only one GATT request at a time and drops the others
 * without an error, so requests wait in a queue. Everything here runs on the main thread.
 */
@SuppressLint("MissingPermission") // PrinterBridge asks for the permission before a link is made
class GattLink {
    interface Listener {
        void onValue(String key, byte[] value);
        /** The link was up and is now gone, for any reason except close(). */
        void onLost();
    }

    interface Result {
        /** error is null on success. */
        void done(String error);
    }

    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final int CONNECT_TRIES = 3;
    private static final long CONNECT_TIMEOUT_MS = 12000;
    private static final long REQUEST_TIMEOUT_MS = 6000;
    private static final long BUSY_RETRY_MS = 15;
    private static final int BUSY_RETRIES = 100;
    private static final int MTU = 517;

    private static final class Request {
        final java.util.function.BooleanSupplier start;
        final Result result;
        int retries;

        Request(java.util.function.BooleanSupplier start, Result result) {
            this.start = start;
            this.result = result;
        }
    }

    private final Context context;
    private final BluetoothDevice device;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<Request> queue = new ArrayDeque<>();
    private final Runnable requestTimeout = () -> finish("印表機沒有回應");
    private final Runnable connectTimeout = () -> connectFailed();

    private BluetoothGatt gatt;
    private Request running;
    private Result connecting;
    private int triesLeft;
    private boolean ready;

    GattLink(Context context, BluetoothDevice device, Listener listener) {
        this.context = context;
        this.device = device;
        this.listener = listener;
    }

    void connect(Result result) {
        connecting = result;
        triesLeft = CONNECT_TRIES;
        tryConnect();
    }

    private void tryConnect() {
        triesLeft--;
        main.postDelayed(connectTimeout, CONNECT_TIMEOUT_MS);
        gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE);
        if (gatt == null) connectFailed();
    }

    /** The first attempt often fails on Android (status 133), so try again before telling the clerk. */
    private void connectFailed() {
        main.removeCallbacks(connectTimeout);
        release();
        if (connecting == null) return;
        if (triesLeft > 0) {
            main.postDelayed(() -> { if (connecting != null) tryConnect(); }, 500);
            return;
        }
        Result r = connecting;
        connecting = null;
        r.done("連不上印表機，請確認電源已開，且沒有被其他手機連線");
    }

    private void release() {
        ready = false;
        if (gatt != null) {
            gatt.disconnect();
            gatt.close();
            gatt = null;
        }
    }

    void close() {
        main.removeCallbacks(connectTimeout);
        Result r = connecting;
        connecting = null;
        release();
        failAll("藍牙連線已中斷");
        if (r != null) r.done("已取消連線");
    }

    private void failAll(String error) {
        main.removeCallbacks(requestTimeout);
        ArrayDeque<Request> all = new ArrayDeque<>(queue);
        if (running != null) all.addFirst(running);
        running = null;
        queue.clear();
        for (Request r : all) r.result.done(error);
    }

    BluetoothGattService service(UUID uuid) {
        return ready ? gatt.getService(uuid) : null;
    }

    static String key(BluetoothGattCharacteristic c) {
        return c.getService().getInstanceId() + "/" + c.getInstanceId();
    }

    private BluetoothGattCharacteristic find(String key) {
        if (!ready) return null;
        for (BluetoothGattService s : gatt.getServices()) {
            for (BluetoothGattCharacteristic c : s.getCharacteristics()) if (key(c).equals(key)) return c;
        }
        return null;
    }

    void write(String key, byte[] value, boolean withResponse, Result result) {
        BluetoothGattCharacteristic c = find(key);
        if (c == null) {
            result.done("藍牙連線已中斷");
            return;
        }
        int type = withResponse ? BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
        enqueue(() -> writeNow(c, value, type), result);
    }

    @SuppressWarnings("deprecation")
    private boolean writeNow(BluetoothGattCharacteristic c, byte[] value, int type) {
        if (Build.VERSION.SDK_INT >= 33) return gatt.writeCharacteristic(c, value, type) == BluetoothStatusCodes.SUCCESS;
        c.setWriteType(type);
        c.setValue(value);
        return gatt.writeCharacteristic(c);
    }

    void startNotifications(String key, Result result) {
        BluetoothGattCharacteristic c = find(key);
        if (c == null || !gatt.setCharacteristicNotification(c, true)) {
            result.done("無法接收印表機狀態");
            return;
        }
        BluetoothGattDescriptor d = c.getDescriptor(CCCD);
        if (d == null) {
            result.done(null);
            return;
        }
        boolean notify = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0;
        byte[] value = notify ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
        enqueue(() -> writeNow(d, value), result);
    }

    @SuppressWarnings("deprecation")
    private boolean writeNow(BluetoothGattDescriptor d, byte[] value) {
        if (Build.VERSION.SDK_INT >= 33) return gatt.writeDescriptor(d, value) == BluetoothStatusCodes.SUCCESS;
        d.setValue(value);
        return gatt.writeDescriptor(d);
    }

    private void enqueue(java.util.function.BooleanSupplier start, Result result) {
        queue.add(new Request(start, result));
        next();
    }

    private void next() {
        if (running != null || queue.isEmpty()) return;
        running = queue.poll();
        start(running);
    }

    private void start(Request r) {
        if (running != r) return;
        if (r.start.getAsBoolean()) {
            main.postDelayed(requestTimeout, REQUEST_TIMEOUT_MS);
        } else if (r.retries++ < BUSY_RETRIES) {
            main.postDelayed(() -> start(r), BUSY_RETRY_MS); // the phone's Bluetooth is still busy
        } else {
            finish("藍牙忙線中，請重試");
        }
    }

    private void finish(String error) {
        main.removeCallbacks(requestTimeout);
        if (running == null) return;
        Request r = running;
        running = null;
        r.result.done(error);
        next();
    }

    /** Android calls back on its own threads, and may still deliver events of a link that was closed. */
    private void on(BluetoothGatt from, Runnable action) {
        main.post(() -> { if (from == gatt) action.run(); });
    }

    private static String error(int status) {
        return status == BluetoothGatt.GATT_SUCCESS ? null : "藍牙傳送失敗（" + status + "）";
    }

    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            on(g, () -> {
                if (state == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    // Stickers go out in 95-byte packets; the default limit is 20
                    if (!g.requestMtu(MTU)) g.discoverServices();
                } else if (connecting != null) {
                    connectFailed();
                } else {
                    release();
                    failAll("藍牙連線已中斷");
                    listener.onLost();
                }
            });
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int mtu, int status) {
            on(g, () -> { if (connecting != null) g.discoverServices(); });
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            on(g, () -> {
                if (connecting == null) return;
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    connectFailed();
                    return;
                }
                main.removeCallbacks(connectTimeout);
                ready = true;
                Result r = connecting;
                connecting = null;
                r.done(null);
            });
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
            on(g, () -> finish(error(status)));
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            on(g, () -> finish(error(status)));
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            // Android 12 and earlier. Copy now: the next notification overwrites the value
            if (Build.VERSION.SDK_INT < 33) changed(g, c, c.getValue().clone());
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
            changed(g, c, value);
        }

        private void changed(BluetoothGatt g, BluetoothGattCharacteristic c, byte[] value) {
            on(g, () -> listener.onValue(key(c), value));
        }
    };
}
