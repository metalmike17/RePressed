package io.github.metalmike17.scratch;

import android.annotation.SuppressLint;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import com.journeyapps.barcodescanner.*;
import java.util.concurrent.*;

/** Two screens: one that finds the computer, and the turntable page that the computer serves. */
public class MainActivity extends ComponentActivity {
    private static final int ORANGE = 0xffff6a1f, INK = 0xfff4eee7, DIM = 0xffc4b9ad;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private SharedPreferences saved; private FrameLayout root; private LinearLayout start; private TextView title, text; private Button scan; private ImageView vinyl;
    private WebView web; private String host; private boolean shown; private int round; // round: an older search must not answer a newer one
    private final ActivityResultLauncher<ScanOptions> scanner = registerForActivityResult(new ScanContract(), r -> { if (r.getContents() != null) pair(r.getContents()); });

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state); saved = getSharedPreferences("link", MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) { WindowManager.LayoutParams p = getWindow().getAttributes(); p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES; getWindow().setAttributes(p); }
        root = new FrameLayout(this); root.setBackgroundColor(0xff0d0c0b); setContentView(root); buildStart(); showStart();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) { @Override public void handleOnBackPressed() { if (web != null) { showStart(); scan.setVisibility(View.VISIBLE); } else moveTaskToBack(true); } });
        // Lets the automatic test pair without a camera. Ignored in the app people install.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 && getIntent().hasExtra("pair")) pair(getIntent().getStringExtra("pair"));
    }

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void buildStart() {
        start = new LinearLayout(this); start.setGravity(Gravity.CENTER); start.setPadding(dp(40), dp(16), dp(40), dp(16));
        vinyl = new ImageView(this); vinyl.setImageResource(R.mipmap.vinyl); vinyl.setContentDescription(null); start.addView(vinyl, new LinearLayout.LayoutParams(dp(270), dp(270)));
        LinearLayout side = new LinearLayout(this); side.setOrientation(LinearLayout.VERTICAL);
        title = new TextView(this); title.setTextColor(INK); title.setTextSize(28); title.setTypeface(null, android.graphics.Typeface.BOLD); side.addView(title);
        text = new TextView(this); text.setTextColor(DIM); text.setTextSize(17); text.setLineSpacing(0, 1.15f); text.setPadding(0, dp(8), 0, dp(20)); side.addView(text);
        scan = new Button(this); scan.setAllCaps(false); scan.setTextSize(17); scan.setTextColor(0xff1c0b02); scan.setTypeface(null, android.graphics.Typeface.BOLD); scan.setPadding(dp(24), dp(12), dp(24), dp(12)); scan.setStateListAnimator(null);
        GradientDrawable g = new GradientDrawable(); g.setColor(ORANGE); g.setCornerRadius(dp(12)); scan.setBackground(g);
        scan.setOnClickListener(v -> scanner.launch(new ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Point at the code in RePressed on your computer").setBeepEnabled(false).setOrientationLocked(true)));
        side.addView(scan, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        start.addView(side, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1)); root.addView(start, -1, -1);
    }

    private void pair(String link) {
        String[] l = Finder.read(link);
        if (l == null) { Toast.makeText(this, "That is not a RePressed code.", Toast.LENGTH_LONG).show(); return; }
        saved.edit().putString("host", l[0]).putString("code", l[1]).apply(); open(l[0]);
    }

    private void showStart() {
        if (web != null) { root.removeView(web); web.destroy(); web = null; } host = null; start.setVisibility(View.VISIBLE);
        boolean known = saved.contains("code"); scan.setText(known ? "Scan a new code" : "Scan the code");
        title.setText(known ? "Looking for your turntables" : "Your phone is the record");
        text.setText(known ? "On your computer, open the turntables in RePressed and press “Use your phone”. This connects by itself." : "On your computer, open the turntables in RePressed and press “Use your phone”. Then scan the code it shows.");
        if (shown && known) look();
    }

    /** Asks the last address often, and searches the network now and then, for as long as the app is on screen. */
    private void look() {
        int me = ++round; String code = saved.getString("code", ""), last = saved.getString("host", "");
        work.execute(() -> {
            for (int i = 0; me == round; i++) {
                String at = Finder.isOurs(last, code, 700) ? last : i % 5 == 1 ? Finder.search(code) : null;
                if (at != null) { ui.post(() -> { if (me == round && shown) { saved.edit().putString("host", at).apply(); open(at); } }); return; }
                SystemClock.sleep(1500);
            }
        });
    }

    @SuppressLint("SetJavaScriptEnabled") private void open(String at) {
        round++; host = at; start.setVisibility(View.GONE); if (web != null) { root.removeView(web); web.destroy(); }
        web = new WebView(this); web.setBackgroundColor(0xff0d0c0b); web.setOverScrollMode(View.OVER_SCROLL_NEVER); web.setHapticFeedbackEnabled(false); web.setLongClickable(true); web.setOnLongClickListener(v -> true);
        WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setTextZoom(100); s.setUserAgentString(s.getUserAgentString() + " RePressedScratch/1");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl(); if ("repressed".equals(u.getScheme())) ui.post(() -> showStart()); // the page gave up; look for the computer again
                return !("http".equals(u.getScheme()) && at.equals(u.getHost()) && u.getPort() == Finder.PORT);
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) ui.post(() -> { if (web == v) showStart(); }); }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { ui.post(() -> { if (web == v) showStart(); }); return true; }
        });
        root.addView(web, -1, -1); web.loadUrl("http://" + at + ":" + Finder.PORT + "/#" + saved.getString("code", ""));
    }

    @Override protected void onStart() { super.onStart(); shown = true; if (web != null) { web.onResume(); } else if (saved.contains("code")) look(); }
    @Override protected void onStop() { super.onStop(); shown = false; round++; if (web != null) web.onPause(); }
    @Override protected void onDestroy() { round++; work.shutdownNow(); if (web != null) web.destroy(); super.onDestroy(); }

    @Override public void onWindowFocusChanged(boolean on) { // full screen: a swipe from the edge brings the bars back for a moment
        super.onWindowFocusChanged(on); if (!on) return;
        if (Build.VERSION.SDK_INT >= 30) { getWindow().setDecorFitsSystemWindows(false); WindowInsetsController c = getWindow().getInsetsController(); if (c != null) { c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); c.hide(WindowInsets.Type.systemBars()); } }
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
}
