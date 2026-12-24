package io.github.kuohankp.p15label;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.content.Intent;
import android.location.LocationManager;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Answers the messages of assets/web-bluetooth.js. Every message with an id gets exactly one reply. */
class PrinterBridge {
    interface Host {
        void toPage(String message);
        /** Asks for the permissions if needed. */
        void withPermissions(String[] permissions, java.util.function.Consumer<Boolean> then);
        void startForResult(Intent intent, Runnable then);
    }

    private final Activity activity;
    private final Host host;
    private final BluetoothAdapter adapter;
    private PrinterChooser chooser;
    private BluetoothDevice device;
    private GattLink link;

    PrinterBridge(Activity activity, Host host) {
        this.activity = activity;
        this.host = host;
        BluetoothManager m = activity.getSystemService(BluetoothManager.class);
        adapter = m == null ? null : m.getAdapter();
    }

    /** The page is gone (reload, app closed): nobody is left to use the connection. */
    void reset() {
        if (chooser != null) chooser.cancel();
        closeLink();
    }

    private void closeLink() {
        GattLink old = link;
        link = null;
        if (old != null) old.close();
    }

    void onMessage(String message) {
        try {
            JSONObject m = new JSONObject(message);
            int id = m.getInt("id");
            switch (m.getString("op")) {
                case "available" -> reply(id, adapter != null);
                case "choose" -> choose(id, m.getJSONArray("prefixes"));
                case "connect" -> connect(id, m.getString("address"));
                case "disconnect" -> {
                    closeLink();
                    reply(id, true);
                }
                case "service" -> service(id, UUID.fromString(m.getString("uuid")));
                case "notify" -> {
                    if (linked(id)) link.startNotifications(m.getString("key"), done(id));
                }
                case "write" -> {
                    if (linked(id)) {
                        link.write(m.getString("key"), Base64.decode(m.getString("value"), Base64.DEFAULT),
                                m.getBoolean("response"), done(id));
                    }
                }
                default -> fail(id, "NotSupportedError", "請更新 App");
            }
        } catch (JSONException | IllegalArgumentException e) {
            throw new IllegalStateException("Bad message from web-bluetooth.js: " + message, e);
        }
    }

    // ---- Choosing a printer ----

    private void choose(int id, JSONArray list) throws JSONException {
        List<String> prefixes = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) prefixes.add(list.getString(i));
        if (adapter == null) {
            fail(id, "NotSupportedError", "這台裝置沒有藍牙");
            return;
        }
        if (chooser != null) {
            fail(id, "NotFoundError", "已經在搜尋標籤機");
            return;
        }
        String[] needed = Build.VERSION.SDK_INT >= 31
                ? new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}
                : new String[]{Manifest.permission.ACCESS_FINE_LOCATION};
        host.withPermissions(needed, granted -> {
            if (!granted) {
                fail(id, "NotAllowedError", Build.VERSION.SDK_INT >= 31
                        ? "請到手機設定允許這個 App 使用「附近的裝置」"
                        : "請到手機設定允許這個 App 使用「位置」，藍牙搜尋需要它");
            } else if (!adapter.isEnabled()) {
                host.startForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), () -> {
                    if (adapter.isEnabled()) search(id, prefixes);
                    else fail(id, "NotAllowedError", "請先開啟藍牙");
                });
            } else {
                search(id, prefixes);
            }
        });
    }

    private void search(int id, List<String> prefixes) {
        // Android 11 and earlier find nothing at all while the location switch is off
        if (Build.VERSION.SDK_INT < 31 && !locationOn()) {
            fail(id, "NotAllowedError", "請先開啟手機的「定位」，藍牙搜尋需要它");
            activity.startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
            return;
        }
        if (chooser != null) {
            fail(id, "NotFoundError", "已經在搜尋標籤機");
            return;
        }
        // A connected printer stops announcing itself and would be missing from the list
        closeLink();
        chooser = new PrinterChooser(activity, adapter, prefixes, (picked, name, error) -> {
            chooser = null;
            if (error != null) {
                fail(id, "NetworkError", error);
            } else if (picked == null) {
                fail(id, "NotFoundError", "沒有選擇標籤機"); // the page stays silent on NotFoundError
            } else {
                device = picked;
                reply(id, json("address", picked.getAddress(), "name", name));
            }
        });
        chooser.show();
    }

    private boolean locationOn() {
        LocationManager m = activity.getSystemService(LocationManager.class);
        if (m == null) return true;
        if (Build.VERSION.SDK_INT >= 28) return m.isLocationEnabled();
        return m.isProviderEnabled(LocationManager.GPS_PROVIDER) || m.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    // ---- Connection ----

    private void connect(int id, String address) {
        if (device == null || !device.getAddress().equals(address)) {
            fail(id, "NetworkError", "請重新選擇標籤機");
            return;
        }
        closeLink();
        GattLink[] mine = new GattLink[1];
        mine[0] = link = new GattLink(activity.getApplicationContext(), device, new GattLink.Listener() {
            @Override
            public void onValue(String key, byte[] value) {
                if (link == mine[0]) {
                    host.toPage(json("event", "value", "address", address, "key", key,
                            "value", Base64.encodeToString(value, Base64.NO_WRAP)).toString());
                }
            }

            @Override
            public void onLost() {
                if (link != mine[0]) return;
                link = null;
                host.toPage(json("event", "disconnected", "address", address).toString());
            }
        });
        link.connect(error -> {
            if (error != null && link == mine[0]) link = null;
            done(id).done(error);
        });
    }

    private boolean linked(int id) {
        if (link == null) fail(id, "NetworkError", "藍牙連線已中斷");
        return link != null;
    }

    private void service(int id, UUID uuid) {
        if (!linked(id)) return;
        BluetoothGattService s = link.service(uuid);
        if (s == null) {
            fail(id, "NotFoundError", "找不到印表機的列印服務");
            return;
        }
        JSONArray list = new JSONArray();
        for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
            int p = c.getProperties();
            list.put(json("uuid", c.getUuid().toString(), "key", GattLink.key(c), "properties", json(
                    "read", (p & BluetoothGattCharacteristic.PROPERTY_READ) != 0,
                    "write", (p & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0,
                    "writeWithoutResponse", (p & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0,
                    "notify", (p & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0,
                    "indicate", (p & BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0)));
        }
        reply(id, json("uuid", uuid.toString(), "characteristics", list));
    }

    // ---- Replies ----

    private GattLink.Result done(int id) {
        return error -> {
            if (error == null) reply(id, true);
            else fail(id, "NetworkError", error);
        };
    }

    private void reply(int id, Object result) {
        host.toPage(json("id", id, "result", result).toString());
    }

    private void fail(int id, String name, String error) {
        host.toPage(json("id", id, "name", name, "error", error).toString());
    }

    private static JSONObject json(Object... pairs) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return o;
    }
}
