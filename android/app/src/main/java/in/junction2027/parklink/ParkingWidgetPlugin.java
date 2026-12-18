package in.junction2027.parklink;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Custom Capacitor plugin synchronizing non-sensitive parking presentation state
 * to all installed ParkLink Android home-screen widgets.
 */
@CapacitorPlugin(name = "ParkingWidget")
public class ParkingWidgetPlugin extends Plugin {

    @PluginMethod
    public void syncState(PluginCall call) {
        String status = call.getString("status", ParkingWidgetState.STATUS_UNAUTHENTICATED);
        String zoneName = call.getString("zoneName", "");
        String zoneCode = call.getString("zoneCode", "");
        String startedAtLabel = call.getString("startedAtLabel", "");
        String updatedAtLabel = call.getString("updatedAtLabel", "");
        long updatedAtMs = readTimestampMs(call, "updatedAtMs", System.currentTimeMillis());
        String subtitle = call.getString("subtitle", "");
        Integer pendingCount = call.getInt("pendingCount", 0);

        ParkingWidgetState state = new ParkingWidgetState(
                status,
                zoneName,
                zoneCode,
                startedAtLabel,
                updatedAtLabel,
                updatedAtMs,
                subtitle,
                pendingCount != null ? pendingCount : 0
        );

        android.content.Context appContext = getContext().getApplicationContext();
        ParkingWidgetState.save(appContext, state);
        ParkingWidgetProvider.updateAllWidgets(appContext);

        JSObject ret = new JSObject();
        ret.put("updated", true);
        ret.put("widgetCount", ParkingWidgetProvider.getWidgetCount(appContext));
        call.resolve(ret);
    }

    private static long readTimestampMs(PluginCall call, String key, long fallback) {
        Object raw = call.getData().opt(key);
        if (raw instanceof Number) {
            return ((Number) raw).longValue();
        }
        return fallback;
    }

    @PluginMethod
    public void clearState(PluginCall call) {
        android.content.Context appContext = getContext().getApplicationContext();
        ParkingWidgetState.clear(appContext);
        ParkingWidgetProvider.updateAllWidgets(appContext);

        JSObject ret = new JSObject();
        ret.put("updated", true);
        ret.put("widgetCount", ParkingWidgetProvider.getWidgetCount(appContext));
        call.resolve(ret);
    }

    @PluginMethod
    public void getState(PluginCall call) {
        ParkingWidgetState state = ParkingWidgetState.load(getContext());
        JSObject ret = new JSObject();
        ret.put("status", state.status);
        ret.put("zoneName", state.zoneName);
        ret.put("zoneCode", state.zoneCode);
        ret.put("startedAtLabel", state.startedAtLabel);
        ret.put("updatedAtLabel", state.updatedAtLabel);
        ret.put("updatedAtMs", state.updatedAtMs);
        ret.put("subtitle", state.subtitle);
        ret.put("pendingCount", state.pendingCount);
        ret.put("widgetCount", ParkingWidgetProvider.getWidgetCount(getContext()));
        call.resolve(ret);
    }
}
