package in.junction2027.parklink;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

/**
 * Lightweight Android home-screen widget for ParkLink (SRS v1.1 Amendment A1).
 * Interaction channel ONLY — never mutates occupancy, never reads GPS,
 * never assumes authentication or authorization from a deep link.
 */
public class ParkingWidgetProvider extends AppWidgetProvider {

    public static final String DEEP_LINK_OPEN = "parklink://widget/open";
    public static final String DEEP_LINK_PARK = "parklink://widget/park";
    public static final String DEEP_LINK_LEAVE = "parklink://widget/leave";

    private static final int REQ_OPEN = 9100;
    private static final int REQ_PARK = 9101;
    private static final int REQ_LEAVE = 9102;

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        ParkingWidgetState state = ParkingWidgetState.load(context);
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId, state);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, ParkingWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        if (ids == null || ids.length == 0) {
            return;
        }
        ParkingWidgetState state = ParkingWidgetState.load(context);
        for (int id : ids) {
            updateAppWidget(context, manager, id, state);
        }
    }

    public static int getWidgetCount(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName component = new ComponentName(context, ParkingWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(component);
        return ids == null ? 0 : ids.length;
    }

    static void updateAppWidget(
            Context context,
            AppWidgetManager appWidgetManager,
            int appWidgetId,
            ParkingWidgetState state
    ) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_parking);
        long nowMs = System.currentTimeMillis();
        boolean stale = state.isEffectivelyStale(nowMs);

        // Wire immutable deep-link PendingIntents (no business logic in widget!)
        views.setOnClickPendingIntent(R.id.widget_root, buildDeepLinkIntent(context, DEEP_LINK_OPEN, REQ_OPEN));
        views.setOnClickPendingIntent(R.id.widget_btn_park, buildDeepLinkIntent(context, DEEP_LINK_PARK, REQ_PARK));
        views.setOnClickPendingIntent(R.id.widget_btn_leave, buildDeepLinkIntent(context, DEEP_LINK_LEAVE, REQ_LEAVE));

        // Reset defaults
        String statusLabel;
        int statusColor;
        String zoneLine = "";
        String metaLine = "";

        if (ParkingWidgetState.STATUS_PENDING.equals(state.status)) {
            statusLabel = state.pendingCount > 0
                    ? "Pending sync (" + state.pendingCount + ")"
                    : "Pending sync";
            statusColor = Color.parseColor("#946200");
            zoneLine = state.zoneName.isEmpty() ? "Unconfirmed action saved" : state.zoneName;
            metaLine = state.subtitle.isEmpty()
                    ? "Open app to confirm sync"
                    : state.subtitle;
        } else if (ParkingWidgetState.STATUS_PARKED.equals(state.status)) {
            if (stale) {
                statusLabel = "Stale status — verify";
                statusColor = Color.parseColor("#946200");
            } else {
                statusLabel = "Parked";
                statusColor = Color.parseColor("#087F76");
            }
            zoneLine = !state.zoneName.isEmpty()
                    ? (!state.zoneCode.isEmpty() ? state.zoneName + " (" + state.zoneCode + ")" : state.zoneName)
                    : "Active parking session";
            if (!state.startedAtLabel.isEmpty()) {
                metaLine = "Since " + state.startedAtLabel;
            } else if (!state.updatedAtLabel.isEmpty()) {
                metaLine = "Updated " + state.updatedAtLabel;
            } else {
                metaLine = "Tap Leaving to confirm exit";
            }
        } else if (ParkingWidgetState.STATUS_STALE.equals(state.status)) {
            statusLabel = "Stale — open to refresh";
            statusColor = Color.parseColor("#946200");
            zoneLine = state.zoneName.isEmpty() ? "Status needs refresh" : state.zoneName;
            metaLine = !state.updatedAtLabel.isEmpty()
                    ? "Last updated " + state.updatedAtLabel
                    : "Tap app to check canonical state";
        } else if (ParkingWidgetState.STATUS_IDLE.equals(state.status)) {
            statusLabel = "Not parked";
            statusColor = Color.parseColor("#526662");
            zoneLine = "Ready to park";
            metaLine = !state.updatedAtLabel.isEmpty()
                    ? "Updated " + state.updatedAtLabel
                    : "Tap Mark Parked to find a zone";
        } else {
            // Unauthenticated
            statusLabel = "Sign in required";
            statusColor = Color.parseColor("#526662");
            zoneLine = "Not signed in";
            metaLine = "Tap to open ParkLink";
        }

        views.setTextViewText(R.id.widget_status, statusLabel);
        views.setTextColor(R.id.widget_status, statusColor);

        if (zoneLine.isEmpty()) {
            views.setViewVisibility(R.id.widget_zone, View.GONE);
        } else {
            views.setViewVisibility(R.id.widget_zone, View.VISIBLE);
            views.setTextViewText(R.id.widget_zone, zoneLine);
        }

        if (metaLine.isEmpty()) {
            views.setViewVisibility(R.id.widget_meta, View.GONE);
        } else {
            views.setViewVisibility(R.id.widget_meta, View.VISIBLE);
            views.setTextViewText(R.id.widget_meta, metaLine);
        }

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static PendingIntent buildDeepLinkIntent(Context context, String deepLinkUri, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(Uri.parse(deepLinkUri));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
