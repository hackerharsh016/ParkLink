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
        Long updatedAtMs = call.getLong("updatedAtMs", System.currentTimeMillis());
        String subtitle = call.getString("subtitle", "");
        Integer pendingCount = call.getInt("pendingCount", 0);

        ParkingWidgetState state = new ParkingWidgetState(
                status,
                zoneName,
                zoneCode,
                startedAtLabel,
                updatedAtLabel,
                updatedAtMs != null ? updatedAtMs : System.currentTimeMillis(),
                subtitle,
                pendingCount != null ? pendingCount : 0
        );

        ParkingWidgetState.save(getContext(), state);
        ParkingWidgetProvider.updateAllWidgets(getContext());

        JSObject ret = new JSObject();
        ret.put("updated", true);
        ret.put("widgetCount", ParkingWidgetProvider.getWidgetCount(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void clearState(PluginCall call) {
        ParkingWidgetState.clear(getContext());
        ParkingWidgetProvider.updateAllWidgets(getContext());

        JSObject ret = new JSObject();
        ret.put("updated", true);
        ret.put("widgetCount", ParkingWidgetProvider.getWidgetCount(getContext()));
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
