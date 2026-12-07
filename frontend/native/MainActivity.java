package com.seapirates.game;

import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            WebView webView = getBridge().getWebView();
            if (webView != null) {
                webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
                webView.addJavascriptInterface(new Object() {
                    @JavascriptInterface
                    public void hideKeyboard() {
                        runOnUiThread(() -> {
                            try {
                                InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                                if (imm != null && webView != null) {
                                    imm.hideSoftInputFromWindow(webView.getWindowToken(), 0);
                                    webView.clearFocus();
                                }
                            } catch (Exception ignored) {}
                        });
                    }
                }, "AndroidNative");
            }
        } catch (Exception ignored) {}
    }
}
