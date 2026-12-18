package com.seapirates.game;

import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.ConsumeParams;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.util.Collections;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private BillingClient billingClient;
    private volatile boolean billingReady = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        initPlayBilling();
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
                                if (imm != null) {
                                    imm.hideSoftInputFromWindow(webView.getWindowToken(), 0);
                                    webView.clearFocus();
                                }
                            } catch (Exception ignored) {}
                        });
                    }
                }, "AndroidNative");

                webView.addJavascriptInterface(new PlayBillingBridge(), "SeaPiratesBilling");
            }
        } catch (Exception ignored) {}
    }

    private void initPlayBilling() {
        try {
            billingClient = BillingClient.newBuilder(this)
                .setListener((billingResult, purchases) -> {
                    int code = billingResult.getResponseCode();
                    if (code == BillingClient.BillingResponseCode.OK && purchases != null) {
                        for (Purchase purchase : purchases) {
                            dispatchPurchaseToWeb(purchase);
                        }
                    } else if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
                        sendBillingEvent(false, "USER_CANCELED", "", "", "", "Satın alma iptal edildi.");
                    } else {
                        sendBillingEvent(false, "BILLING_ERROR_" + code, "", "", "", billingResult.getDebugMessage());
                    }
                })
                .enablePendingPurchases(
                    PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()
                )
                .enableAutoServiceReconnection()
                .build();

            connectBilling(null);
        } catch (Exception ignored) {}
    }

    private void connectBilling(Runnable onReady) {
        if (billingClient == null) return;
        if (billingClient.isReady()) {
            billingReady = true;
            if (onReady != null) onReady.run();
            return;
        }
        billingClient.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(BillingResult billingResult) {
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    billingReady = true;
                    if (onReady != null) onReady.run();
                } else {
                    billingReady = false;
                    if (onReady != null) {
                        sendBillingEvent(false, "SETUP_FAILED", "", "", "", billingResult.getDebugMessage());
                    }
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                billingReady = false;
            }
        });
    }

    private void dispatchPurchaseToWeb(Purchase purchase) {
        if (purchase == null) return;
        if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
            List<String> products = purchase.getProducts();
            String pid = (products != null && !products.isEmpty()) ? products.get(0) : "";
            String token = purchase.getPurchaseToken() != null ? purchase.getPurchaseToken() : "";
            String orderId = purchase.getOrderId() != null ? purchase.getOrderId() : "";
            sendBillingEvent(true, "OK", pid, token, orderId, "");
        } else if (purchase.getPurchaseState() == Purchase.PurchaseState.PENDING) {
            sendBillingEvent(false, "PENDING", "", "", "", "Ödeme Google Play onayını bekliyor.");
        }
    }

    private void sendBillingEvent(boolean ok, String code, String productId, String purchaseToken, String orderId, String message) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("ok", ok);
            obj.put("code", code != null ? code : "");
            obj.put("productId", productId != null ? productId : "");
            obj.put("purchaseToken", purchaseToken != null ? purchaseToken : "");
            obj.put("orderId", orderId != null ? orderId : "");
            obj.put("message", message != null ? message : "");
            final String js = "if(window.__onPlayPurchaseResult){window.__onPlayPurchaseResult(" + obj.toString() + ");}";
            runOnUiThread(() -> {
                try {
                    WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                    if (wv != null) wv.evaluateJavascript(js, null);
                } catch (Exception ignored) {}
            });
        } catch (Exception ignored) {}
    }

    private class PlayBillingBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return billingClient != null;
        }

        @JavascriptInterface
        public void purchaseProduct(String productId, String obfuscatedAccountId) {
            if (productId == null || productId.trim().isEmpty()) {
                sendBillingEvent(false, "INVALID_PRODUCT", "", "", "", "Geçersiz ürün kimliği.");
                return;
            }
            final String cleanId = productId.trim();
            connectBilling(() -> {
                try {
                    QueryProductDetailsParams.Product prod = QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(cleanId)
                        .setProductType(BillingClient.ProductType.INAPP)
                        .build();
                    QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                        .setProductList(Collections.singletonList(prod))
                        .build();

                    billingClient.queryProductDetailsAsync(params, (billingResult, queryResult) -> {
                        if (billingResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                            sendBillingEvent(false, "QUERY_FAILED", cleanId, "", "", billingResult.getDebugMessage());
                            return;
                        }
                        List<ProductDetails> list = queryResult != null ? queryResult.getProductDetailsList() : null;
                        if (list == null || list.isEmpty()) {
                            sendBillingEvent(false, "PRODUCT_NOT_FOUND", cleanId, "", "", "Ürün Google Play üzerinde bulunamadı: " + cleanId);
                            return;
                        }
                        ProductDetails pd = list.get(0);
                        BillingFlowParams.ProductDetailsParams flowProd = BillingFlowParams.ProductDetailsParams.newBuilder()
                            .setProductDetails(pd)
                            .build();
                        BillingFlowParams.Builder flowBuilder = BillingFlowParams.newBuilder()
                            .setProductDetailsParamsList(Collections.singletonList(flowProd));
                        if (obfuscatedAccountId != null && !obfuscatedAccountId.isEmpty()) {
                            flowBuilder.setObfuscatedAccountId(obfuscatedAccountId);
                        }
                        runOnUiThread(() -> {
                            try {
                                BillingResult r = billingClient.launchBillingFlow(MainActivity.this, flowBuilder.build());
                                if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                                    sendBillingEvent(false, "LAUNCH_FAILED", cleanId, "", "", r.getDebugMessage());
                                }
                            } catch (Exception ex) {
                                sendBillingEvent(false, "LAUNCH_EXCEPTION", cleanId, "", "", ex.getMessage());
                            }
                        });
                    });
                } catch (Exception ex) {
                    sendBillingEvent(false, "PURCHASE_EXCEPTION", cleanId, "", "", ex.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void consumePurchase(String purchaseToken) {
            if (billingClient == null || purchaseToken == null || purchaseToken.trim().isEmpty()) return;
            connectBilling(() -> {
                try {
                    ConsumeParams params = ConsumeParams.newBuilder()
                        .setPurchaseToken(purchaseToken.trim())
                        .build();
                    billingClient.consumeAsync(params, (billingResult, outToken) -> {});
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void queryPendingPurchases() {
            if (billingClient == null) return;
            connectBilling(() -> {
                try {
                    QueryPurchasesParams params = QueryPurchasesParams.newBuilder()
                        .setProductType(BillingClient.ProductType.INAPP)
                        .build();
                    billingClient.queryPurchasesAsync(params, (billingResult, purchases) -> {
                        if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK && purchases != null) {
                            for (Purchase p : purchases) {
                                dispatchPurchaseToWeb(p);
                            }
                        }
                    });
                } catch (Exception ignored) {}
            });
        }
    }

    @Override
    public void onDestroy() {
        try {
            if (billingClient != null) billingClient.endConnection();
        } catch (Exception ignored) {}
        super.onDestroy();
    }
}
