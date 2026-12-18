package in.junction2027.parklink;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Non-sensitive presentation state for the ParkLink home-screen widget.
 * SECURITY: Never store auth tokens, Supabase keys, service-role keys,
 * user/session UUIDs, or raw GPS coordinates in these preferences.
 */
public final class ParkingWidgetState {
    public static final String PREFS_NAME = "parklink_widget_state";
    public static final String KEY_STATUS = "status";
    public static final String KEY_ZONE_NAME = "zone_name";
    public static final String KEY_ZONE_CODE = "zone_code";
    public static final String KEY_STARTED_AT_LABEL = "started_at_label";
    public static final String KEY_UPDATED_AT_LABEL = "updated_at_label";
    public static final String KEY_UPDATED_AT_MS = "updated_at_ms";
    public static final String KEY_SUBTITLE = "subtitle";
    public static final String KEY_PENDING_COUNT = "pending_count";

    public static final String STATUS_UNAUTHENTICATED = "unauthenticated";
    public static final String STATUS_IDLE = "idle";
    public static final String STATUS_PARKED = "parked";
    public static final String STATUS_PENDING = "pending";
    public static final String STATUS_STALE = "stale";

    // Treat cached state older than 15 minutes as stale for display only (matches SRS freshness window)
    public static final long STALE_THRESHOLD_MS = 15L * 60L * 1000L;

    public final String status;
    public final String zoneName;
    public final String zoneCode;
    public final String startedAtLabel;
    public final String updatedAtLabel;
    public final long updatedAtMs;
    public final String subtitle;
    public final int pendingCount;

    public ParkingWidgetState(
            String status,
            String zoneName,
            String zoneCode,
            String startedAtLabel,
            String updatedAtLabel,
            long updatedAtMs,
            String subtitle,
            int pendingCount
    ) {
        this.status = sanitizeStatus(status);
        this.zoneName = clamp(zoneName, 80);
        this.zoneCode = clamp(zoneCode, 24);
        this.startedAtLabel = clamp(startedAtLabel, 32);
        this.updatedAtLabel = clamp(updatedAtLabel, 32);
        this.updatedAtMs = Math.max(0L, updatedAtMs);
        this.subtitle = clamp(subtitle, 100);
        this.pendingCount = Math.max(0, pendingCount);
    }

    private static String sanitizeStatus(String raw) {
        if (STATUS_PARKED.equals(raw)) return STATUS_PARKED;
        if (STATUS_IDLE.equals(raw)) return STATUS_IDLE;
        if (STATUS_PENDING.equals(raw)) return STATUS_PENDING;
        if (STATUS_STALE.equals(raw)) return STATUS_STALE;
        return STATUS_UNAUTHENTICATED;
    }

    private static String clamp(String value, int maxLen) {
        if (value == null) return "";
        String trimmed = value.trim();
        return trimmed.length() > maxLen ? trimmed.substring(0, maxLen) : trimmed;
    }

    public boolean isEffectivelyStale(long nowMs) {
        if (STATUS_STALE.equals(status)) return true;
        if (STATUS_PARKED.equals(status) && updatedAtMs > 0L) {
            return (nowMs - updatedAtMs) > STALE_THRESHOLD_MS;
        }
        return false;
    }

    public static ParkingWidgetState unauthenticated() {
        return new ParkingWidgetState(
                STATUS_UNAUTHENTICATED,
                "",
                "",
                "",
                "",
                0L,
                "Sign in to sync parking status",
                0
        );
    }

    public static void save(Context context, ParkingWidgetState state) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
                .putString(KEY_STATUS, state.status)
                .putString(KEY_ZONE_NAME, state.zoneName)
                .putString(KEY_ZONE_CODE, state.zoneCode)
                .putString(KEY_STARTED_AT_LABEL, state.startedAtLabel)
                .putString(KEY_UPDATED_AT_LABEL, state.updatedAtLabel)
                .putLong(KEY_UPDATED_AT_MS, state.updatedAtMs)
                .putString(KEY_SUBTITLE, state.subtitle)
                .putInt(KEY_PENDING_COUNT, state.pendingCount)
                .apply();
    }

    public static void clear(Context context) {
        save(context, unauthenticated());
    }

    public static ParkingWidgetState load(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return new ParkingWidgetState(
                prefs.getString(KEY_STATUS, STATUS_UNAUTHENTICATED),
                prefs.getString(KEY_ZONE_NAME, ""),
                prefs.getString(KEY_ZONE_CODE, ""),
                prefs.getString(KEY_STARTED_AT_LABEL, ""),
                prefs.getString(KEY_UPDATED_AT_LABEL, ""),
                prefs.getLong(KEY_UPDATED_AT_MS, 0L),
                prefs.getString(KEY_SUBTITLE, "Sign in to sync parking status"),
                prefs.getInt(KEY_PENDING_COUNT, 0)
        );
    }
}
