package io.github.kuohankp.p15label;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;

import androidx.test.core.app.ApplicationProvider;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowBluetoothGatt;
import org.robolectric.shadows.ShadowLooper;

import java.util.ArrayList;
import java.util.List;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {28, 34})
public class GattLinkTest {
    private final BluetoothDevice device = BluetoothAdapter.getDefaultAdapter().getRemoteDevice("AA:BB:CC:DD:EE:FF");
    private final List<String> log = new ArrayList<>();
    private final GattLink link = new GattLink(ApplicationProvider.getApplicationContext(), device, new GattLink.Listener() {
        @Override public void onValue(String key, byte[] value) { log.add("value"); }
        @Override public void onLost() { log.add("lost"); }
    });

    private ShadowBluetoothGatt gatt(int i) {
        return Shadows.shadowOf(Shadows.shadowOf(device).getBluetoothGatts().get(i));
    }

    @Test
    public void triesThreeTimesThenReportsOnce() {
        link.connect(error -> log.add(error == null ? "ok" : "failed"));
        for (int i = 0; i < 3; i++) {
            gatt(i).getGattCallback().onConnectionStateChange(Shadows.shadowOf(device).getBluetoothGatts().get(i), 133, 0);
            ShadowLooper.runUiThreadTasksIncludingDelayedTasks();
        }
        assertEquals(List.of("failed"), log);
        assertEquals(3, Shadows.shadowOf(device).getBluetoothGatts().size());
    }

    @Test
    public void closingWhileConnectingAnswersAndStaysClosed() {
        link.connect(error -> log.add(error == null ? "ok" : "failed"));
        link.close();
        ShadowLooper.runUiThreadTasksIncludingDelayedTasks();
        assertEquals(List.of("failed"), log);
        assertEquals(1, Shadows.shadowOf(device).getBluetoothGatts().size());
        assertNull(link.service(new java.util.UUID(0, 0)));
    }
}
