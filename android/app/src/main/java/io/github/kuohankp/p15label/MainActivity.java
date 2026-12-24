package io.github.kuohankp.p15label;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.SparseArray;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.function.Consumer;

/** Shows the web app full screen and lends it Bluetooth and the camera. */
public class MainActivity extends Activity implements PrinterBridge.Host {
    private static final Uri START = Uri.parse(BuildConfig.START_URL);
    /** Only this site may use the printer and the camera. */
    private static final String ORIGIN = START.getScheme() + "://" + START.getAuthority();

    private final SparseArray<Consumer<Boolean>> permissionCalls = new SparseArray<>();
    private final SparseArray<Runnable> activityCalls = new SparseArray<>();
    private int nextCode = 1;

    private FrameLayout root;
    private WebView web;
    private View problem;
    private PrinterBridge printer;
    private JavaScriptReplyProxy page;
    private long lastCrash;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        root = new FrameLayout(this);
        // From Android 15 the app draws behind the system bars; keep the page clear of them and the keyboard
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT < 30) return v.onApplyWindowInsets(insets);
            Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        });
        if (Build.VERSION.SDK_INT < 30) root.setFitsSystemWindows(true);
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        printer = new PrinterBridge(this, this);
        openPage();
    }

    @Override
    protected void onDestroy() {
        printer.reset();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    private void openPage() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            showProblem("這台裝置的系統元件太舊。請到 Play 商店更新「Android System WebView」和「Chrome」，再打開一次。");
            return;
        }
        web = new WebView(this);
        root.addView(web, 0);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false); // the camera picture starts after the permission prompt
        web.setWebViewClient(new PageClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                allowCamera(request);
            }
        });
        WebViewCompat.addWebMessageListener(web, "P15Native", Set.of(ORIGIN), (view, message, origin, isMainFrame, reply) -> {
            if (!isMainFrame) return;
            page = reply;
            printer.onMessage(message.getData());
        });
        WebViewCompat.addDocumentStartJavaScript(web, readAsset("web-bluetooth.js"), Set.of(ORIGIN));
        web.loadUrl(BuildConfig.START_URL);
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            byte[] b = new byte[in.available()];
            new java.io.DataInputStream(in).readFully(b);
            return new String(b, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private void allowCamera(PermissionRequest request) {
        boolean ours = ORIGIN.equals(request.getOrigin().toString().replaceAll("/$", ""));
        boolean cameraOnly = request.getResources().length == 1
                && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(request.getResources()[0]);
        if (!ours || !cameraOnly) {
            request.deny();
            return;
        }
        withPermissions(new String[]{Manifest.permission.CAMERA}, granted -> {
            if (granted) request.grant(request.getResources());
            else request.deny();
        });
    }

    private final class PageClient extends WebViewClient {
        private final WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(MainActivity.this)).build();

        /** Only the test version has its web files in the APK, on a domain that exists nowhere else. */
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return assets.shouldInterceptRequest(request.getUrl());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (ORIGIN.equals(u.getScheme() + "://" + u.getAuthority())) return false;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, u));
            } catch (ActivityNotFoundException e) {
                // Nothing on this device opens such a link
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
            page = null;
            printer.reset();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) showProblem("連不上網路，畫面無法載入。請檢查 Wi-Fi 後再試。");
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Android stopped the page to free memory; open it again instead of closing the app
            printer.reset();
            root.removeView(view);
            view.destroy();
            web = null;
            page = null;
            long now = SystemClock.elapsedRealtime();
            boolean again = lastCrash != 0 && now - lastCrash < 60000;
            lastCrash = now;
            if (again) showProblem("畫面無法顯示。請到 Play 商店更新「Android System WebView」和「Chrome」，再按重試。");
            else openPage();
            return true;
        }
    }

    private void showProblem(String text) {
        if (problem != null) root.removeView(problem);
        int pad = Math.round(24 * getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(pad, pad, pad, pad);
        box.setBackgroundColor(getColor(R.color.page));
        box.setClickable(true);
        TextView message = new TextView(this);
        message.setText(text);
        message.setTextSize(18);
        message.setTextColor(0xFF0F172A);
        message.setGravity(Gravity.CENTER);
        message.setPadding(0, 0, 0, pad);
        Button retry = new Button(this);
        retry.setText("重試");
        retry.setOnClickListener(v -> {
            root.removeView(problem);
            problem = null;
            if (web == null) openPage();
            else web.loadUrl(BuildConfig.START_URL);
        });
        box.addView(message);
        box.addView(retry, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        problem = box;
        root.addView(box);
    }

    /** Android 12 and earlier; later versions use the callback registered in onCreate. */
    @Override
    @SuppressWarnings("deprecation")
    @SuppressLint("GestureBackNavigation")
    public void onBackPressed() {
        back();
    }

    /** Leaving with Back keeps the page and the printer connection. */
    private void back() {
        if (web != null && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    // ---- PrinterBridge.Host ----

    @Override
    public void toPage(String message) {
        if (page != null) page.postMessage(message);
    }

    @Override
    public void withPermissions(String[] permissions, Consumer<Boolean> then) {
        boolean all = true;
        for (String p : permissions) all &= checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED;
        if (all) {
            then.accept(true);
            return;
        }
        int code = nextCode++;
        permissionCalls.put(code, then);
        requestPermissions(permissions, code);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        Consumer<Boolean> then = permissionCalls.get(code);
        permissionCalls.remove(code);
        if (then == null) return;
        boolean all = results.length > 0;
        for (int r : results) all &= r == PackageManager.PERMISSION_GRANTED;
        then.accept(all);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void startForResult(Intent intent, Runnable then) {
        int code = nextCode++;
        activityCalls.put(code, then);
        startActivityForResult(intent, code);
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        Runnable then = activityCalls.get(code);
        activityCalls.remove(code);
        if (then != null) then.run();
    }
}
